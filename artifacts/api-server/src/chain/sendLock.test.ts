import { describe, expect, it } from "vitest";
import {
  ChainBusyError,
  isLockTimeout,
  ORPHANED_LOCK_RELEASE_MS,
  remainingWaitMs,
  SEND_LOCK_WAIT_MS,
} from "./sendLock";

describe("send lock wait budget", () => {
  it("gives a fresh request the full budget", () => {
    expect(remainingWaitMs(1_000, 1_000)).toBe(SEND_LOCK_WAIT_MS);
  });

  it("counts time already spent in the local queue", () => {
    expect(remainingWaitMs(0, 6_000, 15_000)).toBe(9_000);
  });

  it("never goes negative once the budget is spent", () => {
    expect(remainingWaitMs(0, 15_000, 15_000)).toBe(0);
    expect(remainingWaitMs(0, 40_000, 15_000)).toBe(0);
  });

  it("leaves room for the send itself inside the 60 s request cap", () => {
    expect(SEND_LOCK_WAIT_MS).toBeLessThanOrEqual(20_000);
  });

  it("only releases orphaned locks well after any live request has ended", () => {
    expect(ORPHANED_LOCK_RELEASE_MS).toBeGreaterThan(60_000);
  });
});

describe("lock timeout detection", () => {
  it("recognises Postgres lock_not_available", () => {
    expect(isLockTimeout({ code: "55P03" })).toBe(true);
  });

  it("looks through wrapped errors", () => {
    const wrapped = new Error("Failed query", { cause: { code: "55P03" } });
    expect(isLockTimeout(wrapped)).toBe(true);
  });

  it("ignores other database errors", () => {
    expect(isLockTimeout({ code: "57014" })).toBe(false); // statement timeout
    expect(isLockTimeout(new Error("boom"))).toBe(false);
    expect(isLockTimeout(null)).toBe(false);
  });
});

describe("ChainBusyError", () => {
  it("tells the user nothing was sent and to retry", () => {
    const err = new ChainBusyError();
    expect(err.name).toBe("ChainBusyError");
    expect(err.message).toMatch(/Nothing was sent/);
    expect(err.message).toMatch(/try again/);
  });
});
