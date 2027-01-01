/** Arc's RPC refuses an event search that covers more blocks than this. */
export const MAX_SEARCH_BLOCKS = 10_000n;

export interface PaymentChain<Log> {
  latestBlock(): Promise<bigint>;
  /** The contract's paid flag for this invoice, as it was at that block. */
  isPaidAt(block: bigint): Promise<boolean>;
  /** The payment event between two blocks, both included. */
  search(fromBlock: bigint, toBlock: bigint): Promise<Log | null>;
}

/**
 * Find the event of a payment that is somewhere after `startBlock`. The
 * newest blocks are searched first, because a payment the app missed is often
 * a recent one. Otherwise the paid flag, which is set once and never cleared,
 * tells which half of the remaining blocks holds the payment, until what is
 * left fits in a single search. A 30-day-old invoice takes about 15 calls
 * this way instead of up to 519 searches.
 */
export async function findPaymentLog<Log>(
  chain: PaymentChain<Log>,
  startBlock: bigint | null,
): Promise<Log | null> {
  const latest = await chain.latestBlock();
  const recent = latest - MAX_SEARCH_BLOCKS + 1n;
  if (startBlock !== null && startBlock >= recent) {
    return chain.search(startBlock, latest);
  }
  const found = await chain.search(recent > 0n ? recent : 0n, latest);
  if (found || startBlock === null) return found;

  let first = startBlock;
  let last = recent - 1n;
  if (!(await chain.isPaidAt(last))) return null;
  while (last - first + 1n > MAX_SEARCH_BLOCKS) {
    const middle = (first + last) / 2n;
    if (await chain.isPaidAt(middle)) last = middle;
    else first = middle + 1n;
  }
  return chain.search(first, last);
}
