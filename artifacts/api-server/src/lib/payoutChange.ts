// Moving payouts away from a linked wallet.
//
// Before this existed, anyone holding a signed-in session could point a
// user's payouts at their own wallet in one request, and the next invoice
// would pay the thief. Now a change to a LINKED wallet needs one of:
//   - a signature from the wallet being replaced (applies at once), or
//   - 48 hours without a cancel (for a lost wallet, or one that can't sign).
// Linking a wallet when nothing is linked stays immediate: there is no
// earlier wallet to protect. Unlinking counts as a change, otherwise
// "unlink, then link mine" would walk around the wait.
//
// Invoices already anchored are not affected either way. Their payee is part
// of the commitment on Arc and never moves.
import { and, eq, isNull } from "drizzle-orm";
import {
  db,
  payoutChangesTable,
  usersTable,
  type PayoutChangeRow,
  type UserRow,
} from "@workspace/db";
import { recoverMessageAddress, type Hex } from "viem";
import { logger } from "./logger";

export const PAYOUT_CHANGE_WAIT_MS = 48 * 60 * 60 * 1000;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function sameAddress(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return a.toLowerCase() === b.toLowerCase();
}

/** The text the wallet being replaced signs. Everything that matters is in it. */
export function payoutChangeMessage(change: {
  id: string;
  fromAddress: string;
  toAddress: string | null;
}): string {
  return [
    change.toAddress
      ? "Envelo: change my payout wallet"
      : "Envelo: unlink my payout wallet",
    "",
    `From: ${change.fromAddress}`,
    `To: ${change.toAddress ?? "none"}`,
    `Request: ${change.id}`,
    "",
    "Only sign this if you asked for it yourself. Signing is free and moves no money.",
  ].join("\n");
}

/** Did `address` sign `message`? Plain wallet signatures only (65 bytes). */
export async function signedBy(
  address: string,
  message: string,
  signature: string,
): Promise<boolean> {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
  try {
    const signer = await recoverMessageAddress({ message, signature: signature as Hex });
    return sameAddress(signer, address);
  } catch {
    return false;
  }
}

const isOpen = (userId: string) =>
  and(
    eq(payoutChangesTable.userId, userId),
    isNull(payoutChangesTable.appliedAt),
    isNull(payoutChangesTable.cancelledAt),
  );

async function openChange(handle: typeof db | Tx, userId: string): Promise<PayoutChangeRow | null> {
  const [row] = await handle.select().from(payoutChangesTable).where(isOpen(userId));
  return row ?? null;
}

/** Every writer takes the user's row first, so changes to one account queue up. */
async function lockUser(tx: Tx, userId: string): Promise<UserRow | null> {
  const [user] = await tx
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .for("update");
  return user ?? null;
}

async function applyLocked(
  tx: Tx,
  user: UserRow,
  change: PayoutChangeRow,
  how: "old_wallet" | "waited",
  now: Date,
): Promise<UserRow> {
  await tx
    .update(payoutChangesTable)
    .set({ appliedAt: now, appliedBy: how })
    .where(eq(payoutChangesTable.id, change.id));
  const [updated] = await tx
    .update(usersTable)
    .set({ payoutAddress: change.toAddress })
    .where(eq(usersTable.id, user.id))
    .returning();
  return updated!;
}

/** Postgres "relation does not exist": the tables were not created here yet. */
function isMissingTable(err: unknown): boolean {
  for (let e = err; typeof e === "object" && e !== null; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "42P01") return true;
  }
  return false;
}

/**
 * Apply a change whose 48 hours are over. Called wherever the payout wallet
 * is about to be shown or used, so no background job is needed.
 */
export async function settlePayoutChange(userId: string, now: Date = new Date()): Promise<void> {
  let due: PayoutChangeRow | null;
  try {
    due = await openChange(db, userId);
  } catch (err) {
    // This sits in the path of loading an account. A database that is one
    // step behind the code must not lock everyone out.
    if (!isMissingTable(err)) throw err;
    logger.error("payout_changes table is missing; pending wallet changes are ignored");
    return;
  }
  if (!due || due.effectiveAt.getTime() > now.getTime()) return;
  await db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    const change = await openChange(tx, userId);
    if (!user || !change || change.effectiveAt.getTime() > now.getTime()) return;
    if (!sameAddress(user.payoutAddress, change.fromAddress)) {
      await cancelLocked(tx, userId, now);
      return;
    }
    await applyLocked(tx, user, change, "waited", now);
  });
}

async function cancelLocked(tx: Tx, userId: string, now: Date): Promise<void> {
  await tx.update(payoutChangesTable).set({ cancelledAt: now }).where(isOpen(userId));
}

/** The request waiting on this account, after anything overdue was applied. */
export async function pendingPayoutChange(userId: string): Promise<PayoutChangeRow | null> {
  await settlePayoutChange(userId);
  return openChange(db, userId);
}

export type LinkResult =
  | { ok: true; user: UserRow }
  | { ok: false; reason: "no_user" | "already_linked" };

/** Link a first wallet. Refuses when a different one is linked already. */
export async function linkFirstPayoutWallet(
  userId: string,
  address: string | null,
): Promise<LinkResult> {
  await settlePayoutChange(userId);
  return db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user) return { ok: false, reason: "no_user" as const };
    if (sameAddress(user.payoutAddress, address)) return { ok: true as const, user };
    if (user.payoutAddress !== null) return { ok: false, reason: "already_linked" as const };
    const [updated] = await tx
      .update(usersTable)
      .set({ payoutAddress: address })
      .where(eq(usersTable.id, userId))
      .returning();
    return { ok: true as const, user: updated! };
  });
}

export type RequestResult =
  | { ok: true; change: PayoutChangeRow }
  | { ok: false; reason: "no_user" | "nothing_linked" | "same_wallet" };

export async function requestPayoutChange(
  userId: string,
  toAddress: string | null,
  now: Date = new Date(),
): Promise<RequestResult> {
  await settlePayoutChange(userId, now);
  return db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user) return { ok: false, reason: "no_user" as const };
    if (user.payoutAddress === null) return { ok: false, reason: "nothing_linked" as const };
    if (sameAddress(user.payoutAddress, toAddress)) {
      return { ok: false, reason: "same_wallet" as const };
    }
    // A new request always starts its own 48 hours. Otherwise a thief could
    // edit the destination of a request that is nearly due.
    await cancelLocked(tx, userId, now);
    const [change] = await tx
      .insert(payoutChangesTable)
      .values({
        userId,
        fromAddress: user.payoutAddress,
        toAddress,
        createdAt: now,
        effectiveAt: new Date(now.getTime() + PAYOUT_CHANGE_WAIT_MS),
      })
      .returning();
    return { ok: true as const, change: change! };
  });
}

export type ApproveResult =
  | { ok: true; user: UserRow }
  | { ok: false; reason: "not_open" | "bad_signature" };

/** Apply the open request now, because the wallet being replaced signed it. */
export async function approvePayoutChange(
  userId: string,
  changeId: string,
  signature: string,
  now: Date = new Date(),
): Promise<ApproveResult> {
  await settlePayoutChange(userId, now);
  return db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    const change = await openChange(tx, userId);
    if (
      !user ||
      !change ||
      change.id !== changeId ||
      !sameAddress(user.payoutAddress, change.fromAddress)
    ) {
      return { ok: false, reason: "not_open" as const };
    }
    if (!(await signedBy(change.fromAddress, payoutChangeMessage(change), signature))) {
      return { ok: false, reason: "bad_signature" as const };
    }
    return { ok: true as const, user: await applyLocked(tx, user, change, "old_wallet", now) };
  });
}

export async function cancelPayoutChange(userId: string, now: Date = new Date()): Promise<void> {
  await settlePayoutChange(userId, now);
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    await cancelLocked(tx, userId, now);
  });
}
