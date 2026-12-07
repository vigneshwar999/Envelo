// Bounds for the per-network send lock (see enqueueTx in arc.ts).
//
// Every onchain send waits its turn twice: first in a process-local queue,
// then on a Postgres advisory lock shared by all API instances. Before this
// existed, both waits were unbounded: one stuck send (slow RPC, hung
// connection) made every request behind it spin until the platform killed
// it. Now a request waits at most SEND_LOCK_WAIT_MS in total, then fails
// fast with ChainBusyError, which the API turns into a clear "busy, try
// again" answer. Nothing has been signed or sent at that point.

/** Longest a request waits for its turn to send, queue and lock together. */
export const SEND_LOCK_WAIT_MS = 15_000;

/**
 * If the process holding the lock dies without closing its connection, the
 * database ends that session after this much idle time, which releases the
 * lock. Well above the 60 s request cap, so a live send is never cut off.
 */
export const ORPHANED_LOCK_RELEASE_MS = 120_000;

export class ChainBusyError extends Error {
  override name = "ChainBusyError";
  constructor() {
    super(
      "Another transaction is being sent on Arc right now. Nothing was sent or charged - try again in a few seconds.",
    );
  }
}

/** Time left in the wait budget for a send queued at `queuedAt`. */
export function remainingWaitMs(
  queuedAt: number,
  now: number,
  budget: number = SEND_LOCK_WAIT_MS,
): number {
  return Math.max(0, budget - (now - queuedAt));
}

/**
 * Postgres raises SQLSTATE 55P03 (lock_not_available) when lock_timeout
 * expires. Drizzle may wrap the driver error, so look through `cause` too.
 */
export function isLockTimeout(err: unknown): boolean {
  for (let e = err, depth = 0; e && depth < 5; depth++) {
    if (typeof e === "object" && (e as { code?: unknown }).code === "55P03") {
      return true;
    }
    e = typeof e === "object" ? (e as { cause?: unknown }).cause : undefined;
  }
  return false;
}
