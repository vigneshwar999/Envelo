import { describe, expect, it } from "vitest";
import { encodeFunctionData, erc20Abi } from "viem";
import {
  ARC_GAS_BUFFER_MICRO,
  BASE_FOR_ARC,
  FORWARD_HOOK_DATA,
  buildApproveTx,
  buildBurnTx,
  checkBridgeRequest,
  formatMicro,
  parseFeeQuote,
  planBridge,
  usdcToMicro,
} from "../../sealed-invoices/src/lib/cctp";

// Paying an Arc invoice with USDC from Base (Circle CCTP V2). The page must
// only ever ask the wallet for an exact approval to Circle's bridge and a
// burn that mints to the payer's own Arc address.
const base = BASE_FOR_ARC[5042];
const payer = "0x1CeDaB6b080aEDA875268350a8CdE86B29918Ad3";
// Circle's live quote for Base -> Arc on 8 Dec 2026.
const quote = parseFeeQuote([
  { finalityThreshold: 1000, minimumFee: 0.325, forwardFee: { low: 16760, med: 16760, high: 17197 } },
  { finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 16760, med: 16760, high: 17197 } },
])!;

describe("CCTP addresses", () => {
  it("uses Circle's official Base and Arc values", () => {
    expect(base.chainId).toBe(8453);
    expect(base.domain).toBe(6);
    expect(base.usdc).toBe("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(base.tokenMessenger).toBe("0x28b5a0e9c621a5badaa536219b3a228c8168cf5d");
    expect(BASE_FOR_ARC[5042002].chainId).toBe(84532);
  });
});

describe("amounts", () => {
  it("parses and formats 6-decimal USDC", () => {
    expect(usdcToMicro("1500.00")).toBe(1_500_000_000n);
    expect(usdcToMicro("0.01")).toBe(10_000n);
    expect(usdcToMicro("1.1234567")).toBeNull();
    expect(usdcToMicro("-1")).toBeNull();
    expect(formatMicro(1_500_110_000n)).toBe("1,500.11");
    expect(formatMicro(17_197n)).toBe("0.017197");
  });

  it("rejects a malformed fee quote", () => {
    expect(parseFeeQuote([])).toBeNull();
    expect(parseFeeQuote([{ finalityThreshold: 1000, minimumFee: 500, forwardFee: { high: 1 } }])).toBeNull();
    expect(parseFeeQuote([{ finalityThreshold: 1000, minimumFee: 0.3 }])).toBeNull();
  });

  it("sends enough that the invoice plus Arc gas always lands after the max fee", () => {
    for (const amount of ["0.10", "1", "1500.00", "250000"]) {
      const invoice = usdcToMicro(amount)!;
      const plan = planBridge(invoice, quote);
      expect(plan.sendMicro).toBe(invoice + ARC_GAS_BUFFER_MICRO + plan.maxFeeMicro);
      // Worst case Circle takes the full maxFee; what's left still covers it.
      expect(plan.sendMicro - plan.maxFeeMicro).toBeGreaterThanOrEqual(invoice + ARC_GAS_BUFFER_MICRO);
      // The cap covers the real fee on the burned amount (0.325 bps) plus delivery.
      const realFee = (plan.sendMicro * 325n + 9_999_999n) / 10_000_000n + quote.forwardFeeMicro;
      expect(plan.maxFeeMicro).toBeGreaterThanOrEqual(realFee);
    }
  });

  it("costs about 0.08 USDC on a 1,500 USDC invoice", () => {
    const plan = planBridge(1_500_000_000n, quote);
    expect(plan.maxFeeMicro).toBeLessThan(100_000n);
    expect(plan.sendMicro % 10_000n).toBe(0n);
    expect(formatMicro(plan.sendMicro)).toBe("1,500.09");
  });
});

describe("bridge guard", () => {
  const plan = planBridge(1_500_000_000n, quote);
  const approve = buildApproveTx(base, plan);
  const burn = buildBurnTx(base, plan, payer);
  const ok = { source: base, plan, payer };

  it("passes the page's own approve and burn", () => {
    expect(checkBridgeRequest(approve, { ...ok, kind: "approve" })).toBeNull();
    expect(checkBridgeRequest(burn, { ...ok, kind: "burn" })).toBeNull();
    expect(burn.data.toLowerCase()).toContain(FORWARD_HOOK_DATA.slice(2));
  });

  it("blocks an unlimited approval or one to another spender", () => {
    const unlimited = {
      ...approve,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [base.tokenMessenger as `0x${string}`, 2n ** 256n - 1n] }),
    };
    expect(checkBridgeRequest(unlimited, { ...ok, kind: "approve" })).toMatch(/exact amount/);
    const thief = {
      ...approve,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: ["0x000000000000000000000000000000000000dEaD", plan.sendMicro] }),
    };
    expect(checkBridgeRequest(thief, { ...ok, kind: "approve" })).toMatch(/Circle's official bridge/);
    const transfer = {
      ...approve,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [base.tokenMessenger as `0x${string}`, plan.sendMicro] }),
    };
    expect(checkBridgeRequest(transfer, { ...ok, kind: "approve" })).toMatch(/not a plain approval/);
  });

  it("blocks a burn that mints to someone else or goes elsewhere", () => {
    const toSomeoneElse = buildBurnTx(base, plan, "0x72A1EC32165EC55c35d8D3DEfF56ED351515A084");
    expect(checkBridgeRequest(toSomeoneElse, { ...ok, kind: "burn" })).toMatch(/your own wallet/);
    expect(checkBridgeRequest({ ...burn, to: base.usdc }, { ...ok, kind: "burn" })).toMatch(/official bridge/);
    expect(checkBridgeRequest({ ...burn, chainId: 1 }, { ...ok, kind: "burn" })).toMatch(/not for Base/);
    const bigger = buildBurnTx(base, { ...plan, sendMicro: plan.sendMicro + 1n, invoiceMicro: plan.invoiceMicro + 1n }, payer);
    expect(checkBridgeRequest(bigger, { ...ok, kind: "burn" })).toMatch(/exact amount/);
  });

  it("refuses a route with swapped addresses", () => {
    const fake = { ...base, tokenMessenger: "0x000000000000000000000000000000000000dead" };
    expect(checkBridgeRequest(approve, { ...ok, source: fake, kind: "approve" })).toMatch(/route Envelo knows/);
  });
});
