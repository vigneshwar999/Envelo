// The finished payment inside a client's "Download a copy" file.
//
// payInvoice only accepts the exact payee, amount and salt an invoice was
// anchored with. The salt is on Envelo's server and nowhere else until the
// invoice is paid, so without it an unpaid invoice could never be paid through
// the registry if that server disappeared. Putting the finished payment in the
// client's copy closes that gap.
//
// A file can't be corrected after someone walks away with it, so nothing goes
// in on the server's word alone. The payment must pass the same guard that
// runs before a wallet opens, and then match the registry itself, read from
// Arc's public RPC by this browser. This module never sends anything.
import {
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  keccak256,
  toBytes,
  type Hex,
} from 'viem';
import { OFFICIAL_REGISTRIES, checkPaymentRequest, usdcToWei, type PaymentRequestToCheck } from './paymentGuard';

const BYTES32 = { type: 'bytes32' } as const;

/** The four registry v4 functions used here. Tested against the server's full ABI. */
export const COPY_REGISTRY_ABI = [
  {
    type: 'function',
    name: 'payInvoice',
    stateMutability: 'payable',
    inputs: [{ name: 'invoiceKey', ...BYTES32 }, { name: 'payee', type: 'address' }, { name: 'salt', ...BYTES32 }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'getAnchor',
    stateMutability: 'view',
    inputs: [{ name: 'invoiceKey', ...BYTES32 }],
    outputs: [
      { name: 'fingerprint', ...BYTES32 },
      { name: 'anchoredAt', type: 'uint64' },
      { name: 'paid', type: 'bool' },
      { name: 'paidAmount', type: 'uint256' },
      { name: 'payer', type: 'address' },
      { name: 'payee', type: 'address' },
    ],
  },
  {
    type: 'function',
    name: 'getCommitment',
    stateMutability: 'view',
    inputs: [{ name: 'invoiceKey', ...BYTES32 }],
    outputs: [{ name: '', ...BYTES32 }],
  },
  {
    type: 'function',
    name: 'paymentCommitment',
    stateMutability: 'pure',
    inputs: [
      { name: 'invoiceKey', ...BYTES32 },
      { name: 'payee', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'salt', ...BYTES32 },
    ],
    outputs: [{ name: '', ...BYTES32 }],
  },
] as const;

/** Everything needed to pay one invoice with no Envelo server involved. */
export interface CopyPayment {
  network: string;
  chainId: number;
  /** The registry contract the payment goes to. */
  contract: string;
  /** The contract's read/write page on the Arc explorer. */
  contractUrl: string;
  invoiceKey: string;
  payee: string;
  salt: string;
  amountUsdc: string;
  /** The same amount in the units the contract counts in (18 decimals). */
  amountInSmallestUnits: string;
  /** Ready-made payInvoice call data: invoiceKey, payee and salt encoded. */
  data: string;
  howToPay: string[];
}

export interface CopyPaymentInput {
  /** The payment the server built for this client. */
  tx: PaymentRequestToCheck;
  invoiceId: string;
  chainId: number;
  networkName: string;
  explorerBaseUrl: string;
  payeeAddress: string | null;
  /** From the OPENED document, not from the server. */
  amountUsdc: string;
  /** SHA-256 hex recomputed from the opened document. */
  fingerprint: string;
}

export type CopyPaymentResult =
  | { ok: true; payment: CopyPayment }
  | { ok: false; reason: string };

/** One read-only contract call. Throws when Arc can't be reached. */
export type EthCall = (to: string, data: Hex) => Promise<Hex>;

/** Read-only eth_call against a public RPC. No wallet, no signing. */
export function ethCallVia(rpcUrl: string, timeoutMs = 8_000): EthCall {
  return async (to, data) => {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Arc RPC answered ${res.status}`);
    const body = (await res.json()) as { result?: unknown };
    if (typeof body.result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(body.result)) {
      throw new Error('Arc RPC returned no result');
    }
    return body.result as Hex;
  };
}

/**
 * Is the opened invoice the one recorded on Arc? Asked from this browser, so
 * the answer doesn't rest on Envelo's server. Throws when Arc can't be
 * reached or doesn't show the record yet.
 */
export async function matchesArcRecord(
  input: { invoiceId: string; chainId: number; fingerprint: string },
  call: EthCall,
): Promise<boolean> {
  const registry = OFFICIAL_REGISTRIES[input.chainId];
  if (!registry) throw new Error('Not an Arc network Envelo uses');
  const [fingerprint, anchoredAt] = decodeFunctionResult({
    abi: COPY_REGISTRY_ABI,
    functionName: 'getAnchor',
    data: await call(
      registry,
      encodeFunctionData({
        abi: COPY_REGISTRY_ABI,
        functionName: 'getAnchor',
        args: [keccak256(toBytes(input.invoiceId))],
      }),
    ),
  });
  if (anchoredAt === 0n) throw new Error('Not on Arc yet');
  return fingerprint === `0x${input.fingerprint.toLowerCase()}`;
}

/**
 * Turn the server-built payment into the block that goes in the copy file, or
 * say in one plain sentence why it can't go in.
 */
export async function buildCopyPayment(input: CopyPaymentInput, call: EthCall): Promise<CopyPaymentResult> {
  const { tx, amountUsdc } = input;
  const problem = checkPaymentRequest(tx, {
    chainId: input.chainId,
    amountUsdc,
    payeeAddress: input.payeeAddress,
  });
  if (problem) return { ok: false, reason: problem };

  // The guard has already pinned the contract, the selector, the payee, the
  // amount and the exact length, so this decode can't meet anything else.
  const { args } = decodeFunctionData({ abi: COPY_REGISTRY_ABI, data: tx.data as Hex });
  const [invoiceKey, payee, salt] = args as readonly [Hex, Hex, Hex];
  const amount = usdcToWei(amountUsdc) as bigint;
  if (invoiceKey !== keccak256(toBytes(input.invoiceId))) {
    return { ok: false, reason: 'The payment is for a different invoice.' };
  }

  let anchor: readonly [Hex, bigint, boolean, bigint, Hex, Hex];
  let committed: Hex;
  let rebuilt: Hex;
  try {
    const [anchorHex, committedHex, rebuiltHex] = await Promise.all([
      call(tx.to, encodeFunctionData({ abi: COPY_REGISTRY_ABI, functionName: 'getAnchor', args: [invoiceKey] })),
      call(tx.to, encodeFunctionData({ abi: COPY_REGISTRY_ABI, functionName: 'getCommitment', args: [invoiceKey] })),
      call(
        tx.to,
        encodeFunctionData({
          abi: COPY_REGISTRY_ABI,
          functionName: 'paymentCommitment',
          args: [invoiceKey, payee, amount, salt],
        }),
      ),
    ]);
    anchor = decodeFunctionResult({ abi: COPY_REGISTRY_ABI, functionName: 'getAnchor', data: anchorHex });
    committed = decodeFunctionResult({ abi: COPY_REGISTRY_ABI, functionName: 'getCommitment', data: committedHex });
    rebuilt = decodeFunctionResult({ abi: COPY_REGISTRY_ABI, functionName: 'paymentCommitment', data: rebuiltHex });
  } catch {
    return { ok: false, reason: `${input.networkName} could not be reached to check it. Try again in a moment.` };
  }

  const [anchoredFingerprint, , paid] = anchor;
  if (anchoredFingerprint !== `0x${input.fingerprint.toLowerCase()}`) {
    return { ok: false, reason: `The invoice anchored on ${input.networkName} is not the one you opened.` };
  }
  if (paid) return { ok: false, reason: 'This invoice is already paid.' };
  if (committed !== rebuilt) {
    return { ok: false, reason: `${input.networkName} would reject this payment.` };
  }

  return {
    ok: true,
    payment: {
      network: input.networkName,
      chainId: input.chainId,
      contract: tx.to,
      contractUrl: `${input.explorerBaseUrl}/address/${tx.to}?tab=read_write_contract`,
      invoiceKey,
      payee,
      salt,
      amountUsdc,
      amountInSmallestUnits: amount.toString(),
      data: tx.data,
      howToPay: [
        'You only need this if Envelo is offline and the invoice is still unpaid. Otherwise pay in the app.',
        'Open `contractUrl` and run getAnchor with `invoiceKey`. If it says paid: true, stop. It is already paid.',
        `On the same page, connect your own wallet on ${input.networkName} (chain ID ${input.chainId}) and open payInvoice.`,
        'Copy in `invoiceKey`, `payee` and `salt` exactly as they are written here.',
        'Under "Send native USDC", enter `amountInSmallestUnits` as it is. It is `amountUsdc` already written with 18 decimals, so do not press the x10^18 button beside it.',
        'If you send the transaction yourself instead: send `amountUsdc` USDC to `contract`, with `data` as the call data.',
        'The contract passes the USDC to `payee` in the same transaction and marks the invoice paid. It rejects a wrong amount, payee or salt, and a second payment. A rejected transaction can still cost a small network fee.',
        'If Envelo comes back later, opening the invoice there checks Arc and marks it paid.',
        'Paying never needs a token approval, a signed message or your recovery phrase. Refuse anyone who asks for one.',
      ],
    },
  };
}
