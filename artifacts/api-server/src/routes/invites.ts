import { Router, type IRouter } from "express";
import { and, count, desc, eq, gt, isNull } from "drizzle-orm";
import { db, invitesTable, usersTable, type InviteRow } from "@workspace/db";
import {
  ClaimInviteBody,
  ClaimInviteResponse,
  CreateInviteBody,
  CreateInviteResponse,
  GetInviteClaimResponse,
  ListMyInvitesResponse,
  RelinkInviteBody,
  RelinkInviteResponse,
  RevokeInviteResponse,
} from "@workspace/api-zod";
import {
  anchorInvoiceOnChain,
  isArcNetworkKey,
  networkByKey,
  networkForChainId,
  newPaymentSalt,
  ARC_TESTNET,
} from "../chain/arc";
import { assessAnchor } from "./chain";
import { creationGate } from "../lib/creationGate";
import {
  decideClaim,
  emailHint,
  inviteStatus,
  isClaimCopyShaped,
  isEmailShaped,
  normalizeEmail,
  INVITE_DAILY_CAP,
  INVITE_TTL_MS,
} from "../lib/invites";
import { insertSealedInvoice } from "../lib/keyBoundInserts";
import { fmt2 } from "../lib/serializers";
import { verifiedEmailsOf } from "../lib/verifiedEmails";
import { userIdOf } from "../middlewares/requireAuth";

// Invoices for people who have no Envelo account yet. See
// lib/db/src/schema/invites.ts for the model: the invite holds the sealed
// invoice until the client claims it with the key from the link, and only
// then does a normal two-party invoice exist.

const router: IRouter = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_AVAILABLE =
  "This invite isn't available. It may have expired, been withdrawn by the sender, or already been opened.";
const MAX_CIPHERTEXT = 400_000;

function toInvite(row: InviteRow, now: Date) {
  return {
    id: row.id,
    email: row.email,
    invoiceNumber: row.invoiceNumber,
    amountUsdc: fmt2(row.amountUsdc),
    dueDate: row.dueDate,
    network: networkForChainId(row.chainId).key,
    status: inviteStatus(row, now),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    invoiceId: row.invoiceId,
    senderWrappedKey: row.senderWrappedKey,
  };
}

async function findInvite(inviteId: string): Promise<InviteRow | null> {
  if (!UUID.test(inviteId)) return null;
  const [row] = await db.select().from(invitesTable).where(eq(invitesTable.id, inviteId));
  return row ?? null;
}

async function displayNameOf(userId: string): Promise<string> {
  const [row] = await db
    .select({ name: usersTable.displayName })
    .from(usersTable)
    .where(eq(usersTable.id, userId));
  return row?.name ?? "The sender";
}

router.get("/invites", async (req, res) => {
  const userId = userIdOf(req);
  const rows = await db
    .select()
    .from(invitesTable)
    .where(eq(invitesTable.senderId, userId))
    .orderBy(desc(invitesTable.createdAt));
  const now = new Date();
  res.json(ListMyInvitesResponse.parse(rows.map((row) => toInvite(row, now))));
});

router.post("/invites", async (req, res) => {
  const userId = userIdOf(req);
  const parsed = CreateInviteBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Some invite details are missing. Refresh the page and try again." });
    return;
  }
  const body = parsed.data;
  const [sender] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  if (!sender) {
    res.status(409).json({ error: "Your account is still being set up - refresh the page and try again." });
    return;
  }
  if (sender.publicKeyJwk === null || sender.publicKeyJwk !== body.senderPublicKeyJwk) {
    res.status(409).json({
      error:
        "Your envelope key changed since this page loaded (rotated or reset in another tab?). Reload the page and seal the invoice again. Nothing was saved.",
    });
    return;
  }
  const email = normalizeEmail(body.email);
  if (!isEmailShaped(email)) {
    res.status(400).json({ error: "Enter the client's full email address, like name@example.com." });
    return;
  }
  if (sender.email && normalizeEmail(sender.email) === email) {
    res.status(400).json({ error: "That's your own email - an invoice needs someone else as the client." });
    return;
  }
  if (!/^[0-9a-f]{64}$/i.test(body.fingerprint)) {
    res.status(400).json({ error: "The fingerprint must be a SHA-256 hex string." });
    return;
  }
  if (!/^\d+(\.\d{1,2})?$/.test(body.amountUsdc) || !(Number(body.amountUsdc) > 0)) {
    res.status(400).json({
      error: "The amount must be a positive number with at most two decimals, like 1500.00.",
    });
    return;
  }
  const invoiceNumber = body.invoiceNumber.trim();
  if (!invoiceNumber || invoiceNumber.length > 64) {
    res.status(400).json({ error: "The invoice number must be 1 to 64 characters." });
    return;
  }
  if (
    !isClaimCopyShaped(body.claimWrappedKey) ||
    !body.senderWrappedKey ||
    body.senderWrappedKey.length > 2000 ||
    !body.ciphertext ||
    body.ciphertext.length > MAX_CIPHERTEXT
  ) {
    res.status(400).json({ error: "The sealed invoice looks damaged. Refresh the page and try again." });
    return;
  }

  // Same network rules as a normal invoice, checked now so the sender hears
  // about a missing payout wallet today, not when the client opens it.
  const network = isArcNetworkKey(body.network) ? networkByKey(body.network) : ARC_TESTNET;
  const anchor = await assessAnchor(sender.id, network);
  if (anchor.blocker) {
    res.status(409).json({ error: `${anchor.blocker} Nothing was saved.` });
    return;
  }

  const [recent] = await db
    .select({ n: count() })
    .from(invitesTable)
    .where(
      and(
        eq(invitesTable.senderId, sender.id),
        gt(invitesTable.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
      ),
    );
  if (Number(recent?.n ?? 0) >= INVITE_DAILY_CAP) {
    res.status(429).json({
      error: `You can send up to ${INVITE_DAILY_CAP} invites per 24 hours. Try again later. Nothing was saved.`,
    });
    return;
  }

  const [row] = await db
    .insert(invitesTable)
    .values({
      senderId: sender.id,
      email,
      invoiceNumber,
      amountUsdc: fmt2(body.amountUsdc),
      dueDate: body.dueDate ?? null,
      fingerprint: body.fingerprint.toLowerCase(),
      ciphertext: body.ciphertext,
      chainId: network.chainId,
      senderWrappedKey: body.senderWrappedKey,
      senderPublicKeyJwk: body.senderPublicKeyJwk,
      claimWrappedKey: body.claimWrappedKey,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })
    .returning();
  res.status(201).json(CreateInviteResponse.parse(toInvite(row!, new Date())));
});

router.post("/invites/:inviteId/revoke", async (req, res) => {
  const userId = userIdOf(req);
  const invite = await findInvite(req.params.inviteId);
  if (!invite || invite.senderId !== userId) {
    res.status(404).json({ error: "Invite not found." });
    return;
  }
  if (invite.claimedAt || invite.revokedAt) {
    res.status(409).json({
      error: invite.claimedAt
        ? "Your client already opened this invite, so it can't be withdrawn. The invoice is in your list."
        : "This invite was already withdrawn.",
    });
    return;
  }
  // Guarded: a claim committing between the check above and this write
  // must win, not be overwritten.
  const [row] = await db
    .update(invitesTable)
    .set({ revokedAt: new Date(), claimWrappedKey: null })
    .where(and(eq(invitesTable.id, invite.id), isNull(invitesTable.claimedAt), isNull(invitesTable.revokedAt)))
    .returning();
  if (!row) {
    res.status(409).json({ error: "Your client opened this invite just now, so it can't be withdrawn. Refresh the page." });
    return;
  }
  res.json(RevokeInviteResponse.parse(toInvite(row, new Date())));
});

router.post("/invites/:inviteId/relink", async (req, res) => {
  const userId = userIdOf(req);
  const invite = await findInvite(req.params.inviteId);
  if (!invite || invite.senderId !== userId) {
    res.status(404).json({ error: "Invite not found." });
    return;
  }
  const parsed = RelinkInviteBody.safeParse(req.body);
  if (!parsed.success || !isClaimCopyShaped(parsed.data.claimWrappedKey)) {
    res.status(400).json({ error: "The new link looks damaged. Refresh the page and try again." });
    return;
  }
  if (invite.claimedAt || invite.revokedAt) {
    res.status(409).json({
      error: invite.claimedAt
        ? "Your client already opened this invite, so it needs no new link."
        : "This invite was withdrawn. Send a new invoice instead.",
    });
    return;
  }
  const [row] = await db
    .update(invitesTable)
    .set({
      claimWrappedKey: parsed.data.claimWrappedKey,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })
    .where(and(eq(invitesTable.id, invite.id), isNull(invitesTable.claimedAt), isNull(invitesTable.revokedAt)))
    .returning();
  if (!row) {
    res.status(409).json({ error: "This invite was just opened or withdrawn, so it needs no new link. Refresh the page." });
    return;
  }
  res.json(RelinkInviteResponse.parse(toInvite(row, new Date())));
});

type ClaimGate =
  | { ok: true; invite: InviteRow; senderName: string }
  | { ok: false; status: number; body: Record<string, unknown> };

/** Shared by GET (fetch the claim copy) and POST (claim): who may proceed. */
async function claimGate(inviteId: string, claimantId: string): Promise<ClaimGate> {
  const invite = await findInvite(inviteId);
  let verifiedEmails: string[];
  try {
    verifiedEmails = invite ? await verifiedEmailsOf(claimantId) : [];
  } catch {
    return {
      ok: false,
      status: 503,
      body: { error: "Couldn't check your email address just now. Try again in a moment." },
    };
  }
  const decision = decideClaim({ invite, claimantId, verifiedEmails, now: new Date() });
  if (decision.ok) {
    return { ok: true, invite: invite!, senderName: await displayNameOf(invite!.senderId) };
  }
  switch (decision.reason) {
    case "claimed_by_you":
      return {
        ok: false,
        status: 200,
        body: { status: "claimed", senderName: await displayNameOf(invite!.senderId), invoiceId: decision.invoiceId, claimWrappedKey: null },
      };
    case "sender":
      return {
        ok: false,
        status: 403,
        body: { error: "You sent this invite. Share the link with your client - it opens for them, not for you." },
      };
    case "wrong_email":
      return {
        ok: false,
        status: 403,
        body: {
          error: `This invoice was sent to ${emailHint(invite!.email)}. Sign in with that email address (verified) to open it.`,
        },
      };
    default:
      return { ok: false, status: 404, body: { error: NOT_AVAILABLE } };
  }
}

router.get("/invites/:inviteId/claim", async (req, res) => {
  const gate = await claimGate(req.params.inviteId, userIdOf(req));
  res.set("Cache-Control", "no-store");
  if (!gate.ok) {
    if (gate.status === 200) {
      res.json(GetInviteClaimResponse.parse(gate.body));
      return;
    }
    res.status(gate.status).json(gate.body);
    return;
  }
  res.json(
    GetInviteClaimResponse.parse({
      status: "open",
      senderName: gate.senderName,
      invoiceId: null,
      claimWrappedKey: gate.invite.claimWrappedKey,
    }),
  );
});

router.post("/invites/:inviteId/claim", async (req, res) => {
  const claimantId = userIdOf(req);
  const parsed = ClaimInviteBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.clientWrappedKey || parsed.data.clientWrappedKey.length > 2000) {
    res.status(400).json({ error: "Your copy of the invoice key looks damaged. Reload the page and try again." });
    return;
  }
  const gate = await claimGate(req.params.inviteId, claimantId);
  if (!gate.ok) {
    if (gate.status === 200) {
      // Already claimed by this person: idempotent success.
      res.status(201).json(ClaimInviteResponse.parse({ invoiceId: gate.body.invoiceId }));
      return;
    }
    res.status(gate.status).json(gate.body);
    return;
  }
  const { invite, senderName } = gate;
  const network = networkForChainId(invite.chainId);

  // The sender's invoice is created now, so it passes the same checks a
  // normal invoice does (network on, payout wallet, live caps, sandbox gas).
  const check = await creationGate(invite.senderId, network);
  if (!check.ok) {
    res.status(check.status).json({
      error: `This invoice can't be opened yet because of a problem on ${senderName}'s side. Ask them to check Envelo. Their message: "${check.message}"`,
    });
    return;
  }

  const result = await insertSealedInvoice({
    creatorId: invite.senderId,
    clientId: claimantId,
    creatorPublicKeyJwk: invite.senderPublicKeyJwk,
    clientPublicKeyJwk: parsed.data.clientPublicKeyJwk,
    invoiceNumber: invite.invoiceNumber,
    amountUsdc: fmt2(invite.amountUsdc),
    dueDate: invite.dueDate,
    fingerprint: invite.fingerprint,
    ciphertext: invite.ciphertext,
    wrappedKeys: [
      { userId: invite.senderId, wrappedKey: invite.senderWrappedKey },
      { userId: claimantId, wrappedKey: parsed.data.clientWrappedKey },
    ],
    chainId: network.chainId,
    networkName: network.name,
    payeeAddress: check.payee.address,
    paymentSalt: newPaymentSalt(),
    claimInviteId: invite.id,
  });
  if (!result.ok) {
    if (result.reason === "invite_unavailable") {
      res.status(409).json({ error: NOT_AVAILABLE });
      return;
    }
    if (result.reason === "no_user") {
      res.status(409).json({ error: "Your account is still being set up - wait a moment and try again." });
      return;
    }
    res.status(409).json({
      error:
        result.whose === "creator"
          ? `${senderName} changed their envelope key after sending this invite, so it can no longer be opened. Ask them to send the invoice again.`
          : "Your envelope key changed while this invoice was opening. Reload the page and try again.",
    });
    return;
  }

  // Anchor within the request, like normal creation; a failure leaves the
  // anchor pending and the invoice page finishes it.
  try {
    await anchorInvoiceOnChain(result.invoice.id);
  } catch (err) {
    req.log.warn({ err, invoiceId: result.invoice.id, msg: "anchor at invite claim failed" });
  }
  res.status(201).json(ClaimInviteResponse.parse({ invoiceId: result.invoice.id }));
});

export default router;
