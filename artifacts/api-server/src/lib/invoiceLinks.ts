// Envelo Link: an invoice a client opens and pays without an account.
//
// The server holds the sealed invoice and a copy of its key that only the
// link's #fragment can open, so it can't read the invoice. It does decide who
// gets the sealed copy: the optional PIN is checked here, and a link that was
// turned off answers exactly like one that never existed.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import {
  db,
  invoiceEventsTable,
  invoiceLinksTable,
  invoicesTable,
  usersTable,
  wrappedKeysTable,
  type InvoiceLinkRow,
  type InvoiceRow,
} from "@workspace/db";
import { isUuid } from "./serializers";

/** Wrong PINs before the link locks. A new PIN from the sender unlocks it. */
export const PIN_TRIES = 5;

export const isPinShaped = (pin: string): boolean => /^[0-9]{6}$/.test(pin);

/** What the browser sends for a link: two small sealed copies and maybe a PIN. */
export interface LinkSecrets {
  linkWrappedKey: string;
  ownerLinkKey: string;
  pin: string | null;
}

function hashPin(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(pin, salt, 32, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

async function pinFields(pin: string | null) {
  if (pin === null) return { pinHash: null, pinSalt: null };
  const pinSalt = randomBytes(16).toString("hex");
  return { pinSalt, pinHash: (await hashPin(pin, pinSalt)).toString("hex") };
}

const newToken = () => randomBytes(32).toString("base64url");

function sameText(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

const isOn = isNull(invoiceLinksTable.turnedOffAt);

// ------------------------------------------------------- the sender's side

export interface LinkInvoiceInput {
  creatorId: string;
  /** The exact registered key the sender's copy was wrapped for. */
  creatorPublicKeyJwk: string;
  creatorWrappedKey: string;
  invoiceNumber: string;
  /** Already formatted to two decimals by the route. */
  amountUsdc: string;
  dueDate: string | null;
  /** Already lowercased by the route. */
  fingerprint: string;
  ciphertext: string;
  chainId: number;
  networkName: string;
  payeeAddress: string;
  paymentSalt: string;
  secrets: LinkSecrets;
}

export type LinkInvoiceInsertResult =
  | { ok: true; invoice: InvoiceRow; link: InvoiceLinkRow }
  | { ok: false; reason: "no_user" | "key_changed" };

/**
 * The invoice, the sender's copy of its key, the link and the "created" event,
 * all or nothing. The sender's row is locked and their registered key checked
 * against the one their browser used, for the reason in keyBoundInserts.ts.
 */
export async function insertLinkInvoice(input: LinkInvoiceInput): Promise<LinkInvoiceInsertResult> {
  const pin = await pinFields(input.secrets.pin);
  return db.transaction(async (tx) => {
    const [creator] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, input.creatorId))
      .for("update");
    if (!creator) return { ok: false, reason: "no_user" as const };
    if (creator.publicKeyJwk !== input.creatorPublicKeyJwk) {
      return { ok: false, reason: "key_changed" as const };
    }
    const [invoice] = await tx
      .insert(invoicesTable)
      .values({
        invoiceNumber: input.invoiceNumber,
        freelancerId: creator.id,
        clientId: null,
        amountUsdc: input.amountUsdc,
        dueDate: input.dueDate,
        fingerprint: input.fingerprint,
        ciphertext: input.ciphertext,
        chainId: input.chainId,
        payeeAddress: input.payeeAddress,
        paymentSalt: input.paymentSalt,
      })
      .returning();
    await tx.insert(wrappedKeysTable).values({
      invoiceId: invoice!.id,
      userId: creator.id,
      wrappedKey: input.creatorWrappedKey,
    });
    const [link] = await tx
      .insert(invoiceLinksTable)
      .values({
        invoiceId: invoice!.id,
        linkWrappedKey: input.secrets.linkWrappedKey,
        ownerLinkKey: input.secrets.ownerLinkKey,
        accessToken: newToken(),
        ...pin,
      })
      .returning();
    await tx.insert(invoiceEventsTable).values({
      invoiceId: invoice!.id,
      kind: "created",
      actorId: creator.id,
      detail: `${creator.displayName} sealed invoice ${input.invoiceNumber} behind a private link - ${input.amountUsdc} USDC on ${input.networkName}. The contents stay encrypted; only the fingerprint and a hash of the payment terms go onchain.`,
    });
    return { ok: true as const, invoice: invoice!, link: link! };
  });
}

/** The newest link of an invoice, on or off. */
export async function latestLinkOf(invoiceId: string): Promise<InvoiceLinkRow | null> {
  const [row] = await db
    .select()
    .from(invoiceLinksTable)
    .where(eq(invoiceLinksTable.invoiceId, invoiceId))
    .orderBy(desc(invoiceLinksTable.createdAt))
    .limit(1);
  return row ?? null;
}

/** Null when a link is still on. The partial unique index settles a tie. */
export async function addLink(invoiceId: string, secrets: LinkSecrets): Promise<InvoiceLinkRow | null> {
  const [row] = await db
    .insert(invoiceLinksTable)
    .values({
      invoiceId,
      linkWrappedKey: secrets.linkWrappedKey,
      ownerLinkKey: secrets.ownerLinkKey,
      accessToken: newToken(),
      ...(await pinFields(secrets.pin)),
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

/** Off for good: both copies of the key are deleted, and no token works. */
export async function turnOffLink(invoiceId: string): Promise<InvoiceLinkRow | null> {
  const [row] = await db
    .update(invoiceLinksTable)
    .set({ turnedOffAt: new Date(), linkWrappedKey: null, ownerLinkKey: null })
    .where(and(eq(invoiceLinksTable.invoiceId, invoiceId), isOn))
    .returning();
  return row ?? null;
}

/**
 * Set or remove the PIN, and unlock the link. Setting one also replaces the
 * access token, so whoever had it open needs the new PIN.
 */
export async function setLinkPin(invoiceId: string, pin: string | null): Promise<InvoiceLinkRow | null> {
  const [row] = await db
    .update(invoiceLinksTable)
    .set({
      ...(await pinFields(pin)),
      pinFails: 0,
      ...(pin === null ? {} : { accessToken: newToken() }),
    })
    .where(and(eq(invoiceLinksTable.invoiceId, invoiceId), isOn))
    .returning();
  return row ?? null;
}

// ------------------------------------------------------- the client's side

export interface OpenLink {
  link: InvoiceLinkRow;
  invoice: InvoiceRow;
}

export async function findOpenLink(linkId: string): Promise<OpenLink | null> {
  if (!isUuid(linkId)) return null;
  const [row] = await db
    .select({ link: invoiceLinksTable, invoice: invoicesTable })
    .from(invoiceLinksTable)
    .innerJoin(invoicesTable, eq(invoicesTable.id, invoiceLinksTable.invoiceId))
    .where(and(eq(invoiceLinksTable.id, linkId), isOn));
  return row ?? null;
}

export const holdsToken = (link: InvoiceLinkRow, token: string): boolean =>
  sameText(link.accessToken, token);

export type PinVerdict =
  | { state: "open" }
  | { state: "pin"; wrongPin: boolean; triesLeft: number }
  | { state: "locked" };

/**
 * Check a PIN. Each guess first takes one of the tries in a single update, so
 * many guesses sent at once can't get more than the limit between them.
 */
export async function checkPin(link: InvoiceLinkRow, pin: string | null): Promise<PinVerdict> {
  if (link.pinHash === null || link.pinSalt === null) return { state: "open" };
  if (pin === null || !isPinShaped(pin)) {
    return link.pinFails >= PIN_TRIES
      ? { state: "locked" }
      : { state: "pin", wrongPin: false, triesLeft: PIN_TRIES - link.pinFails };
  }
  // Matching the hash as well means a PIN changed a moment ago is never
  // judged, or reset, by a guess that was made against the old one.
  const samePin = and(eq(invoiceLinksTable.id, link.id), eq(invoiceLinksTable.pinHash, link.pinHash));
  const [taken] = await db
    .update(invoiceLinksTable)
    .set({ pinFails: sql`${invoiceLinksTable.pinFails} + 1` })
    .where(and(samePin, lt(invoiceLinksTable.pinFails, PIN_TRIES), isOn))
    .returning({ fails: invoiceLinksTable.pinFails });
  if (!taken) return { state: "locked" };
  const given = await hashPin(pin, link.pinSalt);
  if (!timingSafeEqual(given, Buffer.from(link.pinHash, "hex"))) {
    return taken.fails >= PIN_TRIES
      ? { state: "locked" }
      : { state: "pin", wrongPin: true, triesLeft: PIN_TRIES - taken.fails };
  }
  await db.update(invoiceLinksTable).set({ pinFails: 0 }).where(samePin);
  return { state: "open" };
}

/** Keep the first time only. True when this was it. */
export async function markOpened(link: InvoiceLinkRow): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [first] = await tx
      .update(invoiceLinksTable)
      .set({ openedAt: new Date() })
      .where(and(eq(invoiceLinksTable.id, link.id), isNull(invoiceLinksTable.openedAt), isOn))
      .returning({ id: invoiceLinksTable.id });
    if (!first) return false;
    await tx.insert(invoiceEventsTable).values({
      invoiceId: link.invoiceId,
      kind: "envelope_opened",
      actorId: null,
      detail:
        "Someone opened the private link and unlocked the invoice in their browser. Envelo saved the time and doesn't know who it was.",
    });
    return true;
  });
}
