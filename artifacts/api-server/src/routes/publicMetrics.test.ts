import { describe, expect, it } from "vitest";
import { GetPublicMetricsResponse } from "@workspace/api-zod";
import { cached, mergeRecent, readChain, txUrl } from "./publicMetrics";

const EXPLORER = "https://explorer.arc.io/";
const at = (iso: string) => new Date(iso);

describe("recent activity", () => {
  it("merges anchors and payments, newest first, capped", () => {
    const recent = mergeRecent(
      [
        { txHash: "0xa1", block: 10n, at: at("2026-12-01T10:00:00Z") },
        { txHash: "0xa2", block: 20n, at: at("2026-12-03T10:00:00Z") },
      ],
      [{ at: at("2026-12-02T10:00:00Z") }],
      EXPLORER,
      2,
    );
    expect(recent.map((e) => e.kind)).toEqual(["anchored", "paid"]);
    expect(recent[0]).toMatchObject({ txHash: "0xa2", block: "20" });
  });

  it("never says what a payment was worth, or links to where it can be read", () => {
    const row = { at: at("2026-12-02T10:00:00Z"), txHash: "0xpay", amountUsdc: "12.5" };
    expect(mergeRecent([], [row], EXPLORER)).toEqual([
      { kind: "paid", txHash: null, txUrl: null, block: null, at: "2026-12-02T10:00:00.000Z" },
    ]);
  });

  it("drops an amount from the public reply even if one gets that far", () => {
    const reply = GetPublicMetricsResponse.parse({
      network: {
        name: "Arc Mainnet", chainId: 5042, explorerBaseUrl: EXPLORER,
        registryAddress: null, registryUrl: null, mainnetEnabled: true,
      },
      chain: { reachable: true, latestBlock: "1", rpcLatencyMs: 1, registryDeployed: true },
      totals: { invoicesAnchored: 2, invoicesPaid: 1, usdcSettled: "12.50" },
      recent: [{ kind: "paid", txHash: null, txUrl: null, block: null, amountUsdc: "12.50", at: null }],
      generatedAt: "2026-12-02T10:00:00.000Z",
    });
    expect(JSON.stringify(reply)).not.toMatch(/12\.5|settled|amount/i);
  });

  it("links every anchor to its Arc transaction", () => {
    const [e] = mergeRecent([{ txHash: "0xabc", block: 1n, at: null }], [], EXPLORER);
    expect(e!.txUrl).toBe("https://explorer.arc.io/tx/0xabc");
    expect(txUrl("https://explorer.arc.io", "0x1")).toBe("https://explorer.arc.io/tx/0x1");
  });

  it("skips anchors without a transaction hash", () => {
    expect(mergeRecent([{ txHash: null, block: 1n, at: null }], [], EXPLORER)).toEqual([]);
  });

  it("puts items without a time last", () => {
    const recent = mergeRecent(
      [{ txHash: "0xold", block: 1n, at: null }],
      [{ at: at("2026-12-01T00:00:00Z") }],
      EXPLORER,
    );
    expect(recent.map((e) => e.kind)).toEqual(["paid", "anchored"]);
  });
});

describe("live chain read", () => {
  const registry = "0xa27cc871eee4a86ed5c5cb3f11315bff4ca2e338" as const;

  it("reports block, latency and registry code", async () => {
    let t = 1000;
    const client = {
      getBlockNumber: async () => { t += 42; return 35_169_119n; },
      getCode: async () => "0x6080" as const,
    };
    const chain = await readChain(client as never, registry, () => t);
    expect(chain).toEqual({ reachable: true, latestBlock: "35169119", rpcLatencyMs: 42, registryDeployed: true });
  });

  it("never throws when Arc is down", async () => {
    const client = {
      getBlockNumber: async () => { throw new Error("down"); },
      getCode: async () => "0x" as const,
    };
    const chain = await readChain(client as never, registry);
    expect(chain).toEqual({ reachable: false, latestBlock: null, rpcLatencyMs: null, registryDeployed: null });
  });

  it("says when the registry address has no code", async () => {
    const client = { getBlockNumber: async () => 1n, getCode: async () => undefined };
    const chain = await readChain(client as never, registry);
    expect(chain.registryDeployed).toBe(null);
    const empty = { getBlockNumber: async () => 1n, getCode: async () => "0x" as const };
    expect((await readChain(empty as never, registry)).registryDeployed).toBe(false);
  });
});

describe("cache", () => {
  it("builds once per window and shares an in-flight build", async () => {
    let builds = 0;
    let now = 0;
    const get = cached(async () => ++builds, 60_000, () => now);
    const [a, b] = await Promise.all([get(), get()]);
    expect([a, b, builds]).toEqual([1, 1, 1]);
    now = 59_999;
    expect(await get()).toBe(1);
    now = 60_000;
    expect(await get()).toBe(2);
  });

  it("does not cache a failed build", async () => {
    let fail = true;
    const get = cached(async () => { if (fail) throw new Error("db down"); return "ok"; }, 60_000);
    await expect(get()).rejects.toThrow("db down");
    fail = false;
    expect(await get()).toBe("ok");
  });
});
