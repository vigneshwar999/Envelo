import { describe, expect, it } from "vitest";
import { findPaymentLog, MAX_SEARCH_BLOCKS } from "./paymentSearch";

/** A chain with one payment, which refuses searches the way Arc's RPC does. */
function chainWith(paidIn: bigint | null, latest: bigint) {
  const calls = { reads: 0, searches: 0 };
  return {
    calls,
    latestBlock: async () => latest,
    isPaidAt: async (block: bigint) => {
      calls.reads += 1;
      return paidIn !== null && block >= paidIn;
    },
    search: async (from: bigint, to: bigint) => {
      calls.searches += 1;
      if (from < 0n || to < from) throw new Error("bad range");
      if (to - from + 1n > MAX_SEARCH_BLOCKS) throw new Error("requested range too large");
      return paidIn !== null && paidIn >= from && paidIn <= to ? paidIn : null;
    },
  };
}

describe("findPaymentLog", () => {
  it("needs one search while the invoice is newer than the limit", async () => {
    const chain = chainWith(1_500n, 9_000n);
    expect(await findPaymentLog(chain, 1_000n)).toBe(1_500n);
    expect(chain.calls).toEqual({ reads: 0, searches: 1 });
  });

  it("needs one search for a recent payment on an old invoice", async () => {
    const chain = chainWith(4_999_000n, 5_000_000n);
    expect(await findPaymentLog(chain, 1n)).toBe(4_999_000n);
    expect(chain.calls).toEqual({ reads: 0, searches: 1 });
  });

  it("finds the real second mainnet payment from the contract's first block", async () => {
    const chain = chainWith(36_359_090n, 39_450_387n);
    expect(await findPaymentLog(chain, 32_605_573n)).toBe(36_359_090n);
    expect(chain.calls.searches).toBe(2);
    expect(chain.calls.reads).toBeLessThanOrEqual(11);
  });

  it("finds a payment wherever it is, edges included", async () => {
    const start = 100_000n;
    for (const latest of [109_998n, 109_999n, 110_000n, 110_001n, 120_000n, 987_654n]) {
      const edge = latest - MAX_SEARCH_BLOCKS;
      const spots = new Set(
        [start, start + 1n, edge - 1n, edge, edge + 1n, edge + 2n, latest - 1n, latest,
          start + MAX_SEARCH_BLOCKS - 1n, start + MAX_SEARCH_BLOCKS, (start + latest) / 2n]
          .filter((b) => b >= start && b <= latest),
      );
      for (const paidIn of spots) {
        expect(await findPaymentLog(chainWith(paidIn, latest), start)).toBe(paidIn);
      }
    }
  });

  it("stops early when the node has not caught up with the payment", async () => {
    const chain = chainWith(null, 5_000_000n);
    expect(await findPaymentLog(chain, 1n)).toBeNull();
    expect(chain.calls).toEqual({ reads: 1, searches: 1 });
  });

  it("only looks at recent blocks when the invoice's block is unknown", async () => {
    expect(await findPaymentLog(chainWith(4_995_000n, 5_000_000n), null)).toBe(4_995_000n);
    const old = chainWith(10n, 5_000_000n);
    expect(await findPaymentLog(old, null)).toBeNull();
    expect(old.calls).toEqual({ reads: 0, searches: 1 });
  });
});
