// Paying an Arc invoice with USDC that sits on Base, using Circle's CCTP V2.
//
// The flow is three wallet prompts, and Envelo holds money at none of them:
//   1. approve   - on Base, exactly the amount being sent, only to Circle's
//                  official TokenMessengerV2. Never an unlimited approval.
//   2. burn      - on Base, depositForBurnWithHook with Fast Transfer and
//                  Circle's Forwarding Service. The USDC is minted to the
//                  payer's OWN address on Arc, and Circle submits that mint,
//                  so the payer needs no Arc gas to receive it.
//   3. pay       - on Arc, the normal payInvoice call (see ./paymentGuard).
//
// This module is pure: addresses, amount math, calldata and the guard that
// checks a bridge transaction before it reaches the wallet. Every address
// below is hardcoded on purpose and checked against Circle's docs
// (developers.circle.com/cctp/references/contract-addresses); none comes
// from the server.

import { decodeFunctionData, encodeFunctionData, erc20Abi, pad } from 'viem';

/** CCTP domain id for Arc (mainnet and testnet). */
export const ARC_CCTP_DOMAIN = 26;

/** Fast Transfer: attested after soft finality (~8 s from Base). */
export const FAST_FINALITY = 1000;

/** hookData that asks Circle's Forwarding Service to submit the mint on Arc (v0, no payload). */
export const FORWARD_HOOK_DATA =
  '0x636374702d666f72776172640000000000000000000000000000000000000000' as const;

/** Arc gas kept aside for step 3 (payInvoice uses ~87k gas, about 0.0026 USDC). 0.01 USDC. */
export const ARC_GAS_BUFFER_MICRO = 10_000n;

export interface SourceChain {
  /** The Arc chain id this source pays into. */
  arcChainId: number;
  chainId: number;
  chainIdHex: string;
  name: string;
  domain: number;
  usdc: string;
  tokenMessenger: string;
  rpcUrl: string;
  explorerBaseUrl: string;
  irisBaseUrl: string;
  /** Rough Fast Transfer time shown to the payer. */
  etaSeconds: number;
}

/** Day one: Base only. Keyed by the Arc chain id of the invoice. */
export const BASE_FOR_ARC: Readonly<Record<number, SourceChain>> = {
  5042: {
    arcChainId: 5042,
    chainId: 8453,
    chainIdHex: '0x2105',
    name: 'Base',
    domain: 6,
    usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    tokenMessenger: '0x28b5a0e9c621a5badaa536219b3a228c8168cf5d',
    rpcUrl: 'https://mainnet.base.org',
    explorerBaseUrl: 'https://basescan.org',
    irisBaseUrl: 'https://iris-api.circle.com',
    etaSeconds: 8,
  },
  5042002: {
    arcChainId: 5042002,
    chainId: 84532,
    chainIdHex: '0x14a34',
    name: 'Base Sepolia',
    domain: 6,
    usdc: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    tokenMessenger: '0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa',
    rpcUrl: 'https://sepolia.base.org',
    explorerBaseUrl: 'https://sepolia.basescan.org',
    irisBaseUrl: 'https://iris-api-sandbox.circle.com',
    etaSeconds: 8,
  },
};

const ADDRESS = /^0x[0-9a-f]{40}$/;

const tokenMessengerAbi = [
  {
    type: 'function',
    name: 'depositForBurnWithHook',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'amount', type: 'uint256' },
      { name: 'destinationDomain', type: 'uint32' },
      { name: 'mintRecipient', type: 'bytes32' },
      { name: 'burnToken', type: 'address' },
      { name: 'destinationCaller', type: 'bytes32' },
      { name: 'maxFee', type: 'uint256' },
      { name: 'minFinalityThreshold', type: 'uint32' },
      { name: 'hookData', type: 'bytes' },
    ],
    outputs: [],
  },
] as const;

/** "1500.00" -> 1500000000n (USDC on Base has 6 decimals). Null if not a plain amount. */
export function usdcToMicro(amount: string): bigint | null {
  const m = /^(\d{1,15})(?:\.(\d{1,6}))?$/.exec(amount.trim());
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
}

/** 1500110000n -> "1,500.11"; always 2+ decimals, up to 6 when needed. */
export function formatMicro(micro: bigint): string {
  const whole = micro / 1_000_000n;
  let frac = (micro % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  if (frac.length < 2) frac = frac.padEnd(2, '0');
  return `${whole.toLocaleString('en-US')}.${frac}`;
}

/** Circle's live fee quote for Base -> Arc, as returned by /v2/burn/USDC/fees/{src}/{dst}?forward=true. */
export interface FeeQuote {
  /** Fast Transfer fee in basis points, e.g. 0.325. */
  fastBps: number;
  /** Forwarding (delivery) fee in micro-USDC, the "high" estimate. */
  forwardFeeMicro: bigint;
}

export function parseFeeQuote(body: unknown): FeeQuote | null {
  if (!Array.isArray(body)) return null;
  const fast = body.find(
    (f) => typeof f === 'object' && f !== null && (f as { finalityThreshold?: unknown }).finalityThreshold === FAST_FINALITY,
  ) as { minimumFee?: unknown; forwardFee?: { high?: unknown } } | undefined;
  if (!fast || typeof fast.minimumFee !== 'number' || !(fast.minimumFee >= 0) || fast.minimumFee > 100) return null;
  const high = fast.forwardFee?.high;
  if (typeof high !== 'number' || !Number.isInteger(high) || high < 0 || high > 5_000_000) return null;
  return { fastBps: fast.minimumFee, forwardFeeMicro: BigInt(high) };
}

export interface BridgePlan {
  /** What the invoice asks for. */
  invoiceMicro: bigint;
  /** Kept for Arc gas in step 3. */
  gasBufferMicro: bigint;
  /** The most Circle may take (bridge fee with 20% headroom + delivery fee). */
  maxFeeMicro: bigint;
  /** What leaves the payer's Base wallet: approve and burn use exactly this. */
  sendMicro: bigint;
}

/** Fast fee on `amount`, with 20% headroom so a small fee move doesn't drop to the slow path. */
function fastFeeCap(amount: bigint, bps: number): bigint {
  // bps in thousandths of a basis point, then x1.2, rounded up.
  const milliBps = BigInt(Math.ceil(bps * 1000 * 1.2));
  return (amount * milliBps + 9_999_999n) / 10_000_000n;
}

/**
 * How much to send from Base so that, after Circle's fees, at least the
 * invoice amount plus a little Arc gas lands in the payer's Arc wallet.
 * Anything Circle doesn't take also lands there; it's the payer's money.
 */
export function planBridge(invoiceMicro: bigint, quote: FeeQuote): BridgePlan {
  const gasBufferMicro = ARC_GAS_BUFFER_MICRO;
  const need = invoiceMicro + gasBufferMicro;
  // The fee is charged on the burned amount, which includes the fee itself.
  // Two rounds settle it (the fee is a tiny fraction of the amount).
  let maxFeeMicro = fastFeeCap(need, quote.fastBps) + quote.forwardFeeMicro;
  maxFeeMicro = fastFeeCap(need + maxFeeMicro, quote.fastBps) + quote.forwardFeeMicro;
  // Round what leaves the wallet up to a whole cent, so the payer approves
  // "1,500.09", not "1,500.0857". The extra only raises the fee cap; Circle
  // still charges its real fee and the rest lands in the payer's Arc wallet.
  const sendMicro = ((need + maxFeeMicro + 9_999n) / 10_000n) * 10_000n;
  return { invoiceMicro, gasBufferMicro, maxFeeMicro: sendMicro - need, sendMicro };
}

export interface BridgeTx {
  chainId: number;
  to: string;
  data: string;
}

export function buildApproveTx(source: SourceChain, plan: BridgePlan): BridgeTx {
  return {
    chainId: source.chainId,
    to: source.usdc,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [source.tokenMessenger as `0x${string}`, plan.sendMicro],
    }),
  };
}

export function buildBurnTx(source: SourceChain, plan: BridgePlan, payer: string): BridgeTx {
  return {
    chainId: source.chainId,
    to: source.tokenMessenger,
    data: encodeFunctionData({
      abi: tokenMessengerAbi,
      functionName: 'depositForBurnWithHook',
      args: [
        plan.sendMicro,
        ARC_CCTP_DOMAIN,
        pad(payer.toLowerCase() as `0x${string}`, { size: 32 }),
        source.usdc as `0x${string}`,
        pad('0x', { size: 32 }),
        plan.maxFeeMicro,
        FAST_FINALITY,
        FORWARD_HOOK_DATA,
      ],
    }),
  };
}

/**
 * The bridge's version of the payment guard. Null when `tx` is exactly the
 * approve or burn this page means to send, otherwise a plain sentence. Like
 * checkPaymentRequest, it only trusts facts the page holds itself.
 */
export function checkBridgeRequest(
  tx: BridgeTx,
  expected: { kind: 'approve' | 'burn'; source: SourceChain; plan: BridgePlan; payer: string },
): string | null {
  const { source, plan } = expected;
  const official = BASE_FOR_ARC[source.arcChainId];
  if (!official || official.chainId !== source.chainId || official.tokenMessenger !== source.tokenMessenger || official.usdc !== source.usdc) {
    return 'This is not a bridge route Envelo knows.';
  }
  if (tx.chainId !== source.chainId) return `The transaction is not for ${source.name}.`;
  const payer = expected.payer.toLowerCase();
  if (!ADDRESS.test(payer)) return 'The paying wallet address is not valid.';
  if (plan.sendMicro <= 0n || plan.sendMicro !== plan.invoiceMicro + plan.gasBufferMicro + plan.maxFeeMicro) {
    return 'The amounts to send do not add up.';
  }
  const to = tx.to.toLowerCase();

  if (expected.kind === 'approve') {
    if (to !== source.usdc) return `The approval is not for the official USDC on ${source.name}.`;
    let decoded;
    try {
      decoded = decodeFunctionData({ abi: erc20Abi, data: tx.data as `0x${string}` });
    } catch {
      return 'The approval could not be read.';
    }
    if (decoded.functionName !== 'approve') return 'The transaction is not a plain approval.';
    const [spender, amount] = decoded.args as readonly [string, bigint];
    if (spender.toLowerCase() !== source.tokenMessenger) return "The approval is not for Circle's official bridge contract.";
    if (amount !== plan.sendMicro) return 'The approval is not for the exact amount shown.';
    return null;
  }

  if (to !== source.tokenMessenger) return "The transfer does not go to Circle's official bridge contract.";
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: tokenMessengerAbi, data: tx.data as `0x${string}` });
  } catch {
    return 'The transfer could not be read.';
  }
  const [amount, domain, recipient, burnToken, caller, maxFee, finality, hookData] = decoded.args;
  if (amount !== plan.sendMicro) return 'The transfer is not for the exact amount shown.';
  if (domain !== ARC_CCTP_DOMAIN) return 'The transfer does not go to Arc.';
  if (recipient.toLowerCase() !== pad(payer as `0x${string}`, { size: 32 })) {
    return 'The USDC would not land in your own wallet on Arc.';
  }
  if (burnToken.toLowerCase() !== source.usdc) return `The transfer is not the official USDC on ${source.name}.`;
  if (caller !== pad('0x', { size: 32 })) return 'The transfer limits who can deliver it, which Envelo never does.';
  if (maxFee !== plan.maxFeeMicro) return 'The fee limit is not the one shown.';
  if (finality !== FAST_FINALITY) return 'The transfer is not set to Fast Transfer.';
  if (hookData.toLowerCase() !== FORWARD_HOOK_DATA) return 'The transfer carries extra instructions Envelo did not add.';
  return null;
}
