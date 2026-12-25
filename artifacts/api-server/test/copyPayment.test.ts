import { decodeFunctionData, encodeFunctionResult, zeroAddress, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { encodePayCall, invoiceKey, paymentCommitment } from "../src/chain/registry";
import { REGISTRY_ABI } from "../src/chain/registryArtifact";
import {
  COPY_REGISTRY_ABI,
  buildCopyPayment,
  type CopyPaymentInput,
  type EthCall,
} from "../../sealed-invoices/src/lib/copyPayment";
import {
  buildInvoiceCopyFile,
  computeFingerprint,
  type InvoiceDocument,
} from "../../sealed-invoices/src/lib/crypto";
import { OFFICIAL_REGISTRIES, usdcToWei } from "../../sealed-invoices/src/lib/paymentGuard";

// The client's copy of an unpaid invoice carries the finished payment, so the
// invoice can still be paid if Envelo's server is gone. The file can't be
// fixed once it is saved, so these tests pin what is allowed into it.

const invoiceId = "11111111-1111-4111-8111-111111111111";
const payee = "0x72A1EC32165EC55c35d8D3DEfF56ED351515A084";
const salt = `0x${"ab".repeat(32)}` as Hex;
const amountWei = usdcToWei("1500.00")!;
const doc: InvoiceDocument = {
  invoiceNumber: "INV-1",
  title: "Audit",
  freelancerName: "Nila",
  clientName: "Coral Labs",
  lineItems: [{ description: "Review", quantity: 1, unitPriceUsdc: "1500.00" }],
  notes: "",
  issueDate: "2026-12-25",
  dueDate: null,
  amountUsdc: "1500.00",
  nonce: "a1b2c3d4e5f60718",
};
const fingerprint = await computeFingerprint(doc);

/** The registry's four read functions, answered from one stored anchor. */
function registry(over: { fingerprint?: string; paid?: boolean; commitment?: Hex } = {}): EthCall {
  const commitment = over.commitment ?? paymentCommitment({ invoiceId, payee, amountWei, salt });
  return async (to, data) => {
    expect(to).toBe(OFFICIAL_REGISTRIES[5042]);
    const call = decodeFunctionData({ abi: REGISTRY_ABI, data });
    if (call.functionName === "getAnchor") {
      const known = call.args[0] === invoiceKey(invoiceId);
      return encodeFunctionResult({
        abi: REGISTRY_ABI,
        functionName: "getAnchor",
        result: [
          `0x${known ? (over.fingerprint ?? fingerprint) : "0".repeat(64)}`,
          known ? 1n : 0n,
          over.paid ?? false,
          0n,
          zeroAddress,
          zeroAddress,
        ],
      });
    }
    if (call.functionName === "getCommitment") {
      return encodeFunctionResult({ abi: REGISTRY_ABI, functionName: "getCommitment", result: commitment });
    }
    if (call.functionName === "paymentCommitment") {
      const [, p, amount, s] = call.args;
      return encodeFunctionResult({
        abi: REGISTRY_ABI,
        functionName: "paymentCommitment",
        result: paymentCommitment({ invoiceId, payee: p, amountWei: amount, salt: s }),
      });
    }
    throw new Error(`unexpected call ${call.functionName}`);
  };
}

const input: CopyPaymentInput = {
  tx: {
    chainId: 5042,
    chainIdHex: "0x13b2",
    to: OFFICIAL_REGISTRIES[5042]!,
    data: encodePayCall({ invoiceId, payee, salt }),
    value: `0x${amountWei.toString(16)}`,
  },
  invoiceId,
  chainId: 5042,
  networkName: "Arc Mainnet",
  explorerBaseUrl: "https://explorer.arc.io",
  payeeAddress: payee,
  amountUsdc: "1500.00",
  fingerprint,
};

describe("payment inside the client's copy", () => {
  it("speaks the same contract language as the server", () => {
    const shape = (abi: readonly unknown[], name: string) => {
      const f = (abi as Array<Record<string, any>>).find((x) => x["type"] === "function" && x["name"] === name)!;
      const types = (xs: Array<{ type: string }>) => xs.map((x) => x.type);
      return { in: types(f["inputs"]), out: types(f["outputs"]), m: f["stateMutability"] };
    };
    for (const { name } of COPY_REGISTRY_ABI) {
      expect(shape(COPY_REGISTRY_ABI, name), name).toEqual(shape(REGISTRY_ABI, name));
    }
  });

  it("holds the exact payment the registry will accept", async () => {
    const r = await buildCopyPayment(input, registry());
    if (!r.ok) throw new Error(r.reason);
    const p = r.payment;
    expect(p).toMatchObject({
      network: "Arc Mainnet",
      chainId: 5042,
      contract: OFFICIAL_REGISTRIES[5042],
      contractUrl: `https://explorer.arc.io/address/${OFFICIAL_REGISTRIES[5042]}?tab=read_write_contract`,
      invoiceKey: invoiceKey(invoiceId),
      payee,
      salt,
      amountUsdc: "1500.00",
      amountInSmallestUnits: "1500000000000000000000",
    });
    // The loose fields and the ready-made call data must describe one payment.
    expect(decodeFunctionData({ abi: REGISTRY_ABI, data: p.data as Hex })).toEqual({
      functionName: "payInvoice",
      args: [p.invoiceKey, p.payee, p.salt],
    });
  });

  it.each<[string, Partial<CopyPaymentInput>, EthCall, RegExp]>([
    ["a payment for another invoice", { invoiceId: "22222222-2222-4222-8222-222222222222" }, registry(), /different invoice/],
    ["a document that isn't the anchored one", {}, registry({ fingerprint: "c".repeat(64) }), /not the one you opened/],
    ["an invoice that is already paid", {}, registry({ paid: true }), /already paid/],
    ["a salt the contract would reject", {}, registry({ commitment: `0x${"11".repeat(32)}` }), /would reject/],
    ["an amount the document doesn't show", { amountUsdc: "1400.00" }, registry(), /amount/],
    ["a payee the page doesn't show", { payeeAddress: "0x460a039487c9972b70c5b789BDDecF5187cA86DA" }, registry(), /payee/],
    ["another contract", { tx: { ...input.tx, to: "0x000000000000000000000000000000000000dEaD" } }, registry(), /official registry/],
    ["Arc being unreachable", {}, async () => { throw new Error("timeout"); }, /could not be reached/],
  ])("leaves the payment out for %s", async (_name, over, call, reason) => {
    const r = await buildCopyPayment({ ...input, ...over }, call);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(reason);
  });
});

describe("the copy file around it", () => {
  const info = {
    invoiceId,
    fingerprintOnRecord: fingerprint,
    anchorStatus: "anchored",
    anchorTxHash: `0x${"cd".repeat(32)}`,
    chainId: 5042,
    explorerBaseUrl: "https://explorer.arc.io",
    networkName: "Arc Mainnet",
  };

  it("carries the payment when given one, and says null when not", async () => {
    const r = await buildCopyPayment(input, registry());
    if (!r.ok) throw new Error(r.reason);
    expect((await buildInvoiceCopyFile(doc, { ...info, payment: r.payment })).payment).toEqual(r.payment);
    expect((await buildInvoiceCopyFile(doc, info)).payment).toBeNull();
  });

  it("refuses a payment for an invoice that isn't anchored", async () => {
    const r = await buildCopyPayment(input, registry());
    if (!r.ok) throw new Error(r.reason);
    await expect(
      buildInvoiceCopyFile(doc, { ...info, anchorStatus: "pending", payment: r.payment }),
    ).rejects.toThrow(/isn't anchored/);
  });
});
