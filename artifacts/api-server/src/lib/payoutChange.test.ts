import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, payoutChangesTable, usersTable } from "@workspace/db";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  PAYOUT_CHANGE_WAIT_MS,
  approvePayoutChange,
  cancelPayoutChange,
  linkFirstPayoutWallet,
  payoutChangeMessage,
  pendingPayoutChange,
  requestPayoutChange,
  settlePayoutChange,
} from "./payoutChange";
import { comparePayee } from "./payeeHistory";

// A stolen session must not be able to redirect payouts by itself. These
// tests play the thief as well as the owner.

const ME = "test_payout_change_owner";
const mine = privateKeyToAccount(generatePrivateKey());
const next = privateKeyToAccount(generatePrivateKey());
const thief = privateKeyToAccount(generatePrivateKey());
const HOUR = 60 * 60 * 1000;

async function linked(): Promise<string | null> {
  const [row] = await db.select().from(usersTable).where(eq(usersTable.id, ME));
  return row!.payoutAddress;
}

async function open(to: string | null, now?: Date) {
  const result = await requestPayoutChange(ME, to, now);
  if (!result.ok) throw new Error(result.reason);
  return result.change;
}

const clear = () => db.delete(payoutChangesTable).where(eq(payoutChangesTable.userId, ME));

beforeEach(async () => {
  await clear();
  await db
    .insert(usersTable)
    .values({ id: ME, displayName: "Payout owner", isTestPersona: true, payoutAddress: mine.address })
    .onConflictDoUpdate({ target: usersTable.id, set: { payoutAddress: mine.address } });
});

afterAll(async () => {
  await clear();
  await db.delete(usersTable).where(eq(usersTable.id, ME));
});

describe("linking a wallet", () => {
  it("is immediate when nothing is linked", async () => {
    await db.update(usersTable).set({ payoutAddress: null }).where(eq(usersTable.id, ME));
    expect((await linkFirstPayoutWallet(ME, mine.address)).ok).toBe(true);
    expect(await linked()).toBe(mine.address);
  });

  it("refuses to replace or unlink a linked wallet directly", async () => {
    for (const to of [thief.address, null]) {
      expect(await linkFirstPayoutWallet(ME, to)).toEqual({ ok: false, reason: "already_linked" });
    }
    expect(await linked()).toBe(mine.address);
  });

  it("accepts the same wallet again without a change", async () => {
    expect((await linkFirstPayoutWallet(ME, mine.address.toLowerCase())).ok).toBe(true);
    expect(await linked()).toBe(mine.address);
  });
});

describe("changing a linked wallet", () => {
  it("keeps paying the old wallet until the wait is over, then moves", async () => {
    const start = new Date(Date.now() - PAYOUT_CHANGE_WAIT_MS + HOUR);
    await open(next.address, start);
    await settlePayoutChange(ME);
    expect(await linked()).toBe(mine.address);
    await settlePayoutChange(ME, new Date(start.getTime() + PAYOUT_CHANGE_WAIT_MS));
    expect(await linked()).toBe(next.address);
    expect(await pendingPayoutChange(ME)).toBeNull();
  });

  it("moves at once when the wallet being replaced signs", async () => {
    const change = await open(next.address);
    const signature = await mine.signMessage({ message: payoutChangeMessage(change) });
    expect((await approvePayoutChange(ME, change.id, signature)).ok).toBe(true);
    expect(await linked()).toBe(next.address);
  });

  it("refuses a signature from the new wallet, a stranger, or junk", async () => {
    const change = await open(thief.address);
    const message = payoutChangeMessage(change);
    for (const signature of [await thief.signMessage({ message }), await next.signMessage({ message }), "0x", `0x${"00".repeat(65)}`]) {
      expect(await approvePayoutChange(ME, change.id, signature)).toEqual({ ok: false, reason: "bad_signature" });
    }
    expect(await linked()).toBe(mine.address);
  });

  it("won't use a signature for one request on another", async () => {
    const first = await open(next.address);
    const signature = await mine.signMessage({ message: payoutChangeMessage(first) });
    const second = await open(thief.address);
    expect(await approvePayoutChange(ME, first.id, signature)).toEqual({ ok: false, reason: "not_open" });
    expect(await approvePayoutChange(ME, second.id, signature)).toEqual({ ok: false, reason: "bad_signature" });
    expect(await linked()).toBe(mine.address);
  });

  it("won't replay a signature after the change was applied", async () => {
    const change = await open(next.address);
    const signature = await mine.signMessage({ message: payoutChangeMessage(change) });
    await approvePayoutChange(ME, change.id, signature);
    expect(await approvePayoutChange(ME, change.id, signature)).toEqual({ ok: false, reason: "not_open" });
  });

  it("restarts the wait when the request is replaced", async () => {
    const nearlyDue = new Date(Date.now() - PAYOUT_CHANGE_WAIT_MS + HOUR);
    await open(next.address, nearlyDue);
    await open(thief.address);
    await settlePayoutChange(ME, new Date(Date.now() + 2 * HOUR));
    expect(await linked()).toBe(mine.address);
    const rows = await db.select().from(payoutChangesTable).where(eq(payoutChangesTable.userId, ME));
    expect(rows.filter((r) => !r.appliedAt && !r.cancelledAt)).toHaveLength(1);
  });

  it("does nothing after a cancel", async () => {
    await open(thief.address);
    await cancelPayoutChange(ME);
    await settlePayoutChange(ME, new Date(Date.now() + 2 * PAYOUT_CHANGE_WAIT_MS));
    expect(await linked()).toBe(mine.address);
  });

  it("makes unlinking wait too, so unlink-then-link isn't a way around", async () => {
    const start = new Date();
    await open(null, start);
    expect(await linkFirstPayoutWallet(ME, thief.address)).toEqual({ ok: false, reason: "already_linked" });
    await settlePayoutChange(ME, new Date(start.getTime() + PAYOUT_CHANGE_WAIT_MS));
    expect(await linked()).toBeNull();
  });

  it("says no when nothing is linked or the wallet is the same", async () => {
    expect(await requestPayoutChange(ME, mine.address)).toEqual({ ok: false, reason: "same_wallet" });
    await db.update(usersTable).set({ payoutAddress: null }).where(eq(usersTable.id, ME));
    expect(await requestPayoutChange(ME, next.address)).toEqual({ ok: false, reason: "nothing_linked" });
  });

  it("applies a due change once when several requests arrive together", async () => {
    const start = new Date(Date.now() - PAYOUT_CHANGE_WAIT_MS - HOUR);
    await db.insert(payoutChangesTable).values({
      userId: ME,
      fromAddress: mine.address,
      toAddress: next.address,
      createdAt: start,
      effectiveAt: new Date(start.getTime() + PAYOUT_CHANGE_WAIT_MS),
    });
    await Promise.all([settlePayoutChange(ME), settlePayoutChange(ME), settlePayoutChange(ME)]);
    expect(await linked()).toBe(next.address);
  });
});

describe("what the payer is told", () => {
  const paidAt = new Date("2026-12-12T10:00:00Z");
  const last = { payeeAddress: mine.address, paidAt, invoiceNumber: "INV-7" };

  it("calls the first payment a first", () => {
    expect(comparePayee(mine.address, null).status).toBe("first");
    expect(comparePayee(null, last).status).toBe("first");
  });

  it("ignores letter case when the wallet is the same", () => {
    expect(comparePayee(mine.address.toLowerCase(), last).status).toBe("same");
  });

  it("names the old wallet when it changed", () => {
    expect(comparePayee(next.address, last)).toEqual({
      status: "changed",
      lastAddress: mine.address,
      lastPaidAt: paidAt.toISOString(),
      lastInvoiceNumber: "INV-7",
    });
  });
});
