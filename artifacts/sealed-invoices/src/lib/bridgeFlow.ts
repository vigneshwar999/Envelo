// The browser side of "pay from Base": reads balances over public RPCs,
// fetches Circle's live fee quote, sends the two checked Base transactions
// and waits for the USDC to land in the payer's own Arc wallet. The Arc
// payment itself (step 3) goes through the normal pay sheet.

import { encodeFunctionData, erc20Abi } from 'viem';
import {
  ARC_CCTP_DOMAIN,
  buildApproveTx,
  buildBurnTx,
  checkBridgeRequest,
  parseFeeQuote,
  type BridgePlan,
  type FeeQuote,
  type SourceChain,
} from './cctp';
import { ensureChain, publicRpcUrlFor, sendContractCall, WalletError } from './wallet';

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? 'RPC error');
  return body.result as T;
}

/** USDC on the source chain, in micro-USDC. */
export async function sourceUsdcBalance(source: SourceChain, owner: string): Promise<bigint> {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [owner as `0x${string}`] });
  return BigInt(await rpc<string>(source.rpcUrl, 'eth_call', [{ to: source.usdc, data }, 'latest']));
}

async function sourceAllowance(source: SourceChain, owner: string): Promise<bigint> {
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'allowance',
    args: [owner as `0x${string}`, source.tokenMessenger as `0x${string}`],
  });
  return BigInt(await rpc<string>(source.rpcUrl, 'eth_call', [{ to: source.usdc, data }, 'latest']));
}

/** USDC on Arc, converted from native 18 decimals to micro-USDC. */
export async function arcUsdcMicro(arcChainId: number, owner: string): Promise<bigint> {
  const url = publicRpcUrlFor(arcChainId);
  if (!url) throw new Error('Unknown Arc network');
  const wei = BigInt(await rpc<string>(url, 'eth_getBalance', [owner, 'latest']));
  return wei / 1_000_000_000_000n;
}

export async function fetchFeeQuote(source: SourceChain): Promise<FeeQuote> {
  const res = await fetch(
    `${source.irisBaseUrl}/v2/burn/USDC/fees/${source.domain}/${ARC_CCTP_DOMAIN}?forward=true`,
  );
  if (!res.ok) throw new Error(`Circle fee quote failed (${res.status})`);
  const quote = parseFeeQuote(await res.json());
  if (!quote) throw new Error("Circle's fee quote looked wrong, so nothing was sent.");
  return quote;
}

async function waitForReceipt(source: SourceChain, hash: string, what: string): Promise<void> {
  // Base blocks are ~2 s; give it two minutes before saying so.
  for (let i = 0; i < 60; i++) {
    const receipt = await rpc<{ status?: string } | null>(source.rpcUrl, 'eth_getTransactionReceipt', [hash]).catch(
      () => null,
    );
    if (receipt?.status === '0x1') return;
    if (receipt?.status === '0x0') throw new WalletError('failed', `The ${what} failed on ${source.name}. Nothing was bridged.`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new WalletError('failed', `The ${what} has not confirmed on ${source.name} yet. Check your wallet, then try again.`);
}

export function walletChainFor(source: SourceChain) {
  return {
    chainIdHex: source.chainIdHex,
    name: source.name,
    rpcUrl: source.rpcUrl,
    explorerBaseUrl: source.explorerBaseUrl,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  };
}

/** Steps 1 and 2. Returns the burn transaction hash once Base has confirmed it. */
export async function approveAndSend(
  source: SourceChain,
  plan: BridgePlan,
  payer: string,
  onStep: (step: 'approve' | 'approving' | 'send' | 'sending') => void,
): Promise<string> {
  const approve = buildApproveTx(source, plan);
  const burn = buildBurnTx(source, plan, payer);
  for (const [kind, tx] of [['approve', approve], ['burn', burn]] as const) {
    const problem = checkBridgeRequest(tx, { kind, source, plan, payer });
    if (problem) throw new WalletError('failed', `Safety check stopped this before your wallet opened. ${problem}`);
  }

  await ensureChain(walletChainFor(source));

  // Skip the approval if an exact-or-larger one is already in place (a retry).
  if ((await sourceAllowance(source, payer)) < plan.sendMicro) {
    onStep('approve');
    const approveHash = await sendContractCall(payer, approve, 'approval');
    onStep('approving');
    await waitForReceipt(source, approveHash, 'approval');
  }

  onStep('send');
  const burnHash = await sendContractCall(payer, burn, 'transfer to Arc');
  onStep('sending');
  await waitForReceipt(source, burnHash, 'transfer to Arc');
  return burnHash;
}

/**
 * Wait until the payer's Arc balance has grown by at least `expectMicro`
 * since `baselineMicro`. Resolves true on arrival, false on timeout or abort.
 */
export async function waitForArrival(
  arcChainId: number,
  payer: string,
  baselineMicro: bigint,
  expectMicro: bigint,
  isActive: () => boolean,
  timeoutMs = 30 * 60_000,
): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (!isActive()) return false;
    const now = await arcUsdcMicro(arcChainId, payer).catch(() => null);
    if (now !== null && now >= baselineMicro + expectMicro) return true;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

// A bridge in flight is remembered per invoice, so closing the tab after
// step 2 still leads back to "finish paying".
export interface PendingBridge {
  burnTxHash: string;
  payer: string;
  sourceChainId: number;
  baselineMicro: string;
  expectMicro: string;
  at: number;
}

const key = (invoiceId: string) => `envelo:bridge:${invoiceId}`;

export function loadPendingBridge(invoiceId: string): PendingBridge | null {
  try {
    const raw = localStorage.getItem(key(invoiceId));
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingBridge;
    if (!/^0x[0-9a-fA-F]{64}$/.test(p.burnTxHash) || !/^0x[0-9a-fA-F]{40}$/.test(p.payer)) return null;
    return p;
  } catch {
    return null;
  }
}

export function savePendingBridge(invoiceId: string, p: PendingBridge) {
  try {
    localStorage.setItem(key(invoiceId), JSON.stringify(p));
  } catch {
    /* private mode: the page still works, it just can't resume */
  }
}

export function clearPendingBridge(invoiceId: string) {
  try {
    localStorage.removeItem(key(invoiceId));
  } catch {
    /* ignore */
  }
}
