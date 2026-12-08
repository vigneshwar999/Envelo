import { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Check, ExternalLink, Loader2 } from 'lucide-react';
import { BASE_FOR_ARC, formatMicro, planBridge, usdcToMicro, type BridgePlan, type FeeQuote } from '@/lib/cctp';
import {
  approveAndSend,
  arcUsdcMicro,
  clearPendingBridge,
  fetchFeeQuote,
  loadPendingBridge,
  savePendingBridge,
  sourceUsdcBalance,
  waitForArrival,
} from '@/lib/bridgeFlow';
import { connectWallet, currentAccount, hasBrowserWallet, WalletError } from '@/lib/wallet';
import { shortHash } from '@/lib/vaultFormat';
import { WalletSafetyNote } from '@/components/wallet/WalletSafetyNote';

type Phase =
  | { kind: 'idle' }
  | { kind: 'approve' | 'approving' | 'send' | 'sending' }
  | { kind: 'arriving'; burnTxHash: string; slow: boolean }
  | { kind: 'arrived'; burnTxHash?: string }
  | { kind: 'error'; message: string };

const STEP_ORDER = ['approve', 'send', 'pay'] as const;

/**
 * "Other chain" on the pay card: bring USDC over from Base with Circle's
 * bridge into the payer's own Arc wallet, then hand over to the normal pay
 * sheet for the Arc payment. See lib/cctp.ts for the rules it follows.
 */
export function PayFromBasePanel({
  invoiceId,
  arcChainId,
  amountUsdc,
  payeeName,
  onReadyToPay,
}: {
  invoiceId: string;
  arcChainId: number;
  amountUsdc: string;
  payeeName: string;
  onReadyToPay: () => void;
}) {
  const source = BASE_FOR_ARC[arcChainId];
  const invoiceMicro = usdcToMicro(amountUsdc);
  const [quote, setQuote] = useState<FeeQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!source) return;
    fetchFeeQuote(source)
      .then((q) => mounted.current && setQuote(q))
      .catch((e: Error) => mounted.current && setQuoteError(e.message));
  }, [source]);

  // Coming back to an invoice with a bridge already sent: pick up where it left off.
  useEffect(() => {
    const pending = loadPendingBridge(invoiceId);
    if (!pending || !source) return;
    let alive = true;
    (async () => {
      const account = await currentAccount();
      if (!alive || !account || account.toLowerCase() !== pending.payer.toLowerCase()) return;
      setPhase({ kind: 'arriving', burnTxHash: pending.burnTxHash, slow: false });
      watchArrival(pending.payer, BigInt(pending.baselineMicro), BigInt(pending.expectMicro), pending.burnTxHash, () => alive);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId, source]);

  if (!source || invoiceMicro === null) {
    return (
      <p className="mt-6 text-center text-[13px] text-[var(--v-muted)]" data-testid="text-bridge-unavailable">
        Paying from another chain isn&apos;t available for this invoice.
      </p>
    );
  }

  const plan: BridgePlan | null = quote ? planBridge(invoiceMicro, quote) : null;
  const busy = phase.kind === 'approve' || phase.kind === 'approving' || phase.kind === 'send' || phase.kind === 'sending';

  function watchArrival(payer: string, baseline: bigint, expect: bigint, burnTxHash: string, active: () => boolean) {
    const slowTimer = setTimeout(() => {
      if (mounted.current && active()) setPhase((p) => (p.kind === 'arriving' ? { ...p, slow: true } : p));
    }, 3 * 60_000);
    waitForArrival(arcChainId, payer, baseline, expect, () => mounted.current && active()).then((arrived) => {
      clearTimeout(slowTimer);
      if (!mounted.current || !active()) return;
      if (arrived) setPhase({ kind: 'arrived', burnTxHash });
    });
  }

  const start = async () => {
    if (!plan || !source) return;
    setPhase({ kind: 'approve' });
    try {
      const payer = await connectWallet();
      const onBase = await sourceUsdcBalance(source, payer);
      if (onBase < plan.sendMicro) {
        setPhase({
          kind: 'error',
          message: `This wallet has ${formatMicro(onBase)} USDC on ${source.name}. You need ${formatMicro(plan.sendMicro)}.`,
        });
        return;
      }
      const baseline = await arcUsdcMicro(arcChainId, payer);
      const expect = plan.invoiceMicro + plan.gasBufferMicro;
      const burnTxHash = await approveAndSend(source, plan, payer, (step) => mounted.current && setPhase({ kind: step }));
      savePendingBridge(invoiceId, {
        burnTxHash,
        payer,
        sourceChainId: source.chainId,
        baselineMicro: baseline.toString(),
        expectMicro: expect.toString(),
        at: Date.now(),
      });
      if (!mounted.current) return;
      setPhase({ kind: 'arriving', burnTxHash, slow: false });
      watchArrival(payer, baseline, expect, burnTxHash, () => true);
    } catch (err) {
      if (!mounted.current) return;
      setPhase({
        kind: 'error',
        message: err instanceof WalletError ? err.message : 'Something went wrong before anything was sent. Try again.',
      });
    }
  };

  const stepState = (step: (typeof STEP_ORDER)[number]): 'todo' | 'now' | 'done' => {
    const k = phase.kind;
    if (step === 'approve') return k === 'approve' || k === 'approving' ? 'now' : ['send', 'sending', 'arriving', 'arrived'].includes(k) ? 'done' : 'todo';
    if (step === 'send') return k === 'send' || k === 'sending' || k === 'arriving' ? 'now' : k === 'arrived' ? 'done' : 'todo';
    return k === 'arrived' ? 'now' : 'todo';
  };

  const sendLabel = plan ? formatMicro(plan.sendMicro) : '…';
  const heading =
    phase.kind === 'arriving' ? 'Sending your USDC to Arc' : phase.kind === 'arrived' ? 'Your USDC is on Arc' : 'Pay from Base';
  const sub =
    phase.kind === 'arriving'
      ? phase.slow
        ? 'Taking longer than usual. If Circle moved its fee, it switches to the standard route (15 to 19 minutes). Your USDC is safe and this page keeps checking.'
        : `Usually about ${source.etaSeconds} seconds. You can keep this page open.`
      : phase.kind === 'arrived'
        ? `Last step: pay ${payeeName} on Arc from the USDC that just arrived.`
        : `Have USDC on ${source.name}? Bring it to Arc with Circle's bridge, then pay ${payeeName}.`;

  return (
    <div data-testid="panel-pay-from-base">
      <div className="mt-6 text-center">
        <div className="vault-status-tile mx-auto flex h-[84px] w-[84px] items-center justify-center rounded-[26px] text-[var(--v-icon)]">
          <ArrowRightLeft className="h-9 w-9" />
        </div>
        <h2 className="mt-4 font-serif text-[22px] font-semibold">{heading}</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--v-muted)]">{sub}</p>
      </div>

      <p className="vault-eyebrow mt-5 font-plexmono text-[10.5px] uppercase tracking-[0.18em]">Your USDC is on</p>
      <div className="mt-2 grid grid-cols-4 gap-2 text-[13px]" role="list" aria-label="Source chain">
        <span role="listitem" aria-current="true" className="vault-soft rounded-xl border border-[var(--v-accent-line,var(--v-line2))] px-1 py-2 text-center font-medium text-[var(--v-ink)]">
          {source.name === 'Base' ? 'Base' : 'Base Sep.'}
          <span className="block font-plexmono text-[10px] text-[var(--v-muted)]">~{source.etaSeconds} s</span>
        </span>
        {['Arbitrum', 'Ethereum', 'OP'].map((name) => (
          <span key={name} role="listitem" aria-disabled="true" className="rounded-xl border border-[var(--v-line)] px-1 py-2 text-center text-[var(--v-faint)]">
            {name}
            <span className="block font-plexmono text-[9.5px] uppercase tracking-[0.12em]">Soon</span>
          </span>
        ))}
      </div>

      <dl className="mt-5 border-t border-[var(--v-line)] pt-2 text-[13.5px]" data-testid="bridge-costs">
        <CostRow label="Invoice" value={`${formatMicro(invoiceMicro)} USDC`} />
        <CostRow label="Circle bridge and delivery, up to" value={plan ? `${formatMicro(plan.maxFeeMicro)} USDC` : quoteError ? '—' : '…'} />
        <CostRow label="Arc gas for the payment" value={plan ? `${formatMicro(plan.gasBufferMicro)} USDC` : '…'} />
        <div className="mt-1.5 flex justify-between border-t border-[var(--v-line)] pt-3 text-[15px] font-semibold text-[var(--v-ink)]">
          <dt>You send on {source.name}</dt>
          <dd data-testid="text-bridge-send">{sendLabel} USDC</dd>
        </div>
      </dl>
      <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--v-muted)]">
        Anything Circle doesn&apos;t use stays in your own wallet on Arc. You also pay a little ETH gas on {source.name}.
      </p>

      <ol className="mt-4 space-y-2" data-testid="bridge-steps">
        <Step n={1} state={stepState('approve')} title={`Approve exactly ${sendLabel} USDC`} detail={`To Circle's bridge contract, on ${source.name}`} />
        <Step n={2} state={stepState('send')} title="Send it to Arc" detail="Lands in your own wallet on Arc" />
        <Step n={3} state={stepState('pay')} title="Pay the invoice on Arc" detail={`Straight to ${payeeName}'s wallet`} />
      </ol>

      {phase.kind === 'error' && (
        <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" data-testid="text-bridge-error">
          {phase.message}
        </div>
      )}
      {quoteError && phase.kind === 'idle' && (
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-[var(--v-warn)]">
          Couldn&apos;t get Circle&apos;s fee right now, so nothing can be sent. Try again in a moment.
        </div>
      )}

      {phase.kind === 'arrived' ? (
        <button type="button" onClick={onReadyToPay} className="vault-cta mt-4 w-full rounded-2xl py-4 text-[15px] font-semibold" data-testid="button-bridge-pay">
          Pay {formatMicro(invoiceMicro)} USDC on Arc
        </button>
      ) : phase.kind === 'arriving' ? (
        <button type="button" disabled className="vault-cta mt-4 flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-[15px] font-semibold">
          <Loader2 className="h-4 w-4 animate-spin" /> Waiting for your USDC on Arc…
        </button>
      ) : (
        <button
          type="button"
          onClick={start}
          disabled={!plan || busy || !hasBrowserWallet()}
          className="vault-cta mt-4 flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-[15px] font-semibold"
          data-testid="button-bridge-start"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {phase.kind === 'approve'
            ? 'Approve in your wallet…'
            : phase.kind === 'approving'
              ? `Confirming on ${source.name}…`
              : phase.kind === 'send'
                ? 'Confirm the transfer in your wallet…'
                : phase.kind === 'sending'
                  ? `Confirming on ${source.name}…`
                  : `Approve ${sendLabel} USDC on ${source.name}`}
        </button>
      )}

      {!hasBrowserWallet() && phase.kind === 'idle' && (
        <p className="mt-2 text-center text-xs text-[var(--v-muted)]">Install a browser wallet like MetaMask or Rabby to pay from {source.name}.</p>
      )}

      {(phase.kind === 'arriving' || phase.kind === 'arrived') && phase.burnTxHash && (
        <a
          href={`${source.explorerBaseUrl}/tx/${phase.burnTxHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 flex items-center justify-center gap-1.5 text-xs text-[var(--v-icon)] hover:underline"
        >
          Transfer {shortHash(phase.burnTxHash)} on {source.name} <ExternalLink className="h-3 w-3" />
        </a>
      )}

      <p className="mt-3 text-center text-xs leading-relaxed text-[var(--v-muted)]">
        Envelo never holds your money. If you stop halfway, the USDC waits in your own Arc wallet.
      </p>
      {phase.kind === 'idle' && (
        <div className="mt-4">
          <WalletSafetyNote context="bridge" />
        </div>
      )}
    </div>
  );
}

/** Called once the invoice is paid, so a finished bridge isn't offered again. */
export function forgetBridge(invoiceId: string) {
  clearPendingBridge(invoiceId);
}

function CostRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-[var(--v-muted)]">
      <dt>{label}</dt>
      <dd className="text-right font-plexmono text-[12.5px] text-[var(--v-ink2)]">{value}</dd>
    </div>
  );
}

function Step({ n, state, title, detail }: { n: number; state: 'todo' | 'now' | 'done'; title: string; detail: string }) {
  return (
    <li
      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13.5px] ${
        state === 'now' ? 'vault-soft ring-1 ring-[var(--v-line2)]' : 'vault-soft'
      }`}
      data-state={state}
    >
      <span
        className={`flex h-6 w-6 flex-none items-center justify-center rounded-full border font-plexmono text-[11.5px] ${
          state === 'done' ? 'border-[var(--v-ok)] bg-[var(--v-ok)] text-white' : 'border-[var(--v-line2)] text-[var(--v-muted)]'
        }`}
      >
        {state === 'done' ? <Check className="h-3.5 w-3.5" /> : n}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[var(--v-ink)]">{title}</span>
        <span className="block text-[11.5px] text-[var(--v-muted)]">{detail}</span>
      </span>
      {state === 'now' && <span className="vault-accent font-plexmono text-[10px] uppercase tracking-[0.12em]">Now</span>}
      {state === 'done' && <span className="font-plexmono text-[10px] uppercase tracking-[0.12em] text-[var(--v-ok)]">Done</span>}
    </li>
  );
}
