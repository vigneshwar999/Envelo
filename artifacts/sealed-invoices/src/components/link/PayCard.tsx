import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Clock, Loader2, OctagonAlert, Smartphone, TriangleAlert, Wallet } from 'lucide-react';
import type { PublicLinkInvoice, PublicLinkPayment } from '@workspace/api-client-react';
import { CopyButton, FullAddress, Notice } from '@/components/check/CheckPieces';
import { readSentPayment, type SentPayment } from '@/lib/linkMemory';
import { checkPaymentRequest, usdcToWei } from '@/lib/paymentGuard';
import { formatUsdc, shortHash } from '@/lib/vaultFormat';
import { ctaButton, ghostButton } from '@/lib/vaultStyles';
import {
  WalletError,
  connectWallet,
  currentAccount,
  hasBrowserWallet,
  onAccountChanged,
  payFromBrowserWallet,
  publicRpcUrlFor,
  usdcBalanceOf,
} from '@/lib/wallet';
import { Row, Tile, useArrivalFocus } from './LinkPieces';

// How a client pays from an Envelo Link, with their own wallet and no account.

/** Some wallet browsers add their wallet a moment after the page loads. */
function useWalletPresent(): boolean {
  const [present, setPresent] = useState(hasBrowserWallet);
  useEffect(() => {
    if (present) return;
    const look = () => setPresent(hasBrowserWallet());
    const timers = [300, 1500, 4000].map((ms) => setTimeout(look, ms));
    window.addEventListener('ethereum#initialized', look);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener('ethereum#initialized', look);
    };
  }, [present]);
  return present;
}

const onPhone = () =>
  /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);

function CardHead({ icon, title, arrived = false, children }: { icon: ReactNode; title: string; arrived?: boolean; children: ReactNode }) {
  const heading = useArrivalFocus(arrived);
  return (
    <div className="text-center">
      <Tile>{icon}</Tile>
      <h2 ref={heading} tabIndex={-1} className="mt-4 font-serif text-[22px] font-semibold outline-none">{title}</h2>
      <div className="mt-1.5 text-balance text-[13px] leading-relaxed text-[var(--v-muted)]">{children}</div>
    </div>
  );
}

export const TxLink = ({ invoice, txHash, children }: { invoice: PublicLinkInvoice; txHash: string; children: ReactNode }) => (
  <a
    href={`${invoice.explorerBaseUrl}/tx/${txHash}`}
    target="_blank"
    rel="noopener noreferrer"
    className={`${ghostButton} h-11 w-full`}
    data-testid="link-payment-tx"
  >
    {children}
  </a>
);

/** Reading works anywhere. Paying needs a browser with a wallet in it. */
function NoWalletCard({ link, hasPin }: { link: string; hasPin: boolean }) {
  const phone = onPhone();
  const steps = phone
    ? ['Copy this link.', 'Open your wallet app and find its browser.', 'Paste the link there, then pay.']
    : ['Copy this link.', 'Open a browser with a wallet like MetaMask or Rabby.', 'Paste the link there, then pay.'];
  return (
    <section className="vault-card vault-pay p-6 sm:p-7" data-testid="card-no-wallet">
      <CardHead
        icon={phone ? <Smartphone className="h-8 w-8" /> : <Wallet className="h-8 w-8" />}
        title={phone ? 'Pay in your wallet app' : 'Pay from a browser with a wallet'}
      >
        This browser has no wallet, so you can read the invoice here but not pay it.
      </CardHead>
      <ol className="mt-5 space-y-3 text-sm">
        {steps.map((step, i) => (
          <li key={step} className="flex items-start gap-3">
            <span className="vault-soft flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-plexmono text-[11px]">{i + 1}</span>
            <span className="pt-0.5">{step}</span>
          </li>
        ))}
      </ol>
      <CopyButton text={link} label="Copy the link" className={`${ctaButton} mt-5 h-12 w-full text-[15px]`} testId="button-copy-pay-link" />
      {hasPin && <p className="mt-3 text-center text-xs leading-relaxed text-[var(--v-muted)]">You&apos;ll need the PIN again there.</p>}
    </section>
  );
}

/** A payment is on its way. This is the only thing shown until Arc answers. */
function SentCard({
  invoice,
  sent,
  unreachable,
  onCancelled,
}: {
  invoice: PublicLinkInvoice;
  sent: SentPayment;
  unreachable: boolean;
  onCancelled: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), Math.max(0, sent.sentAt + 120_000 - Date.now()));
    return () => clearTimeout(timer);
  }, [sent]);
  return (
    <section className="vault-card vault-pay p-6 sm:p-7" role="status" data-testid="card-sent">
      <CardHead
        icon={slow ? <Clock className="h-8 w-8" /> : <Loader2 className="h-8 w-8 animate-spin" />}
        title={slow ? 'Still waiting for Arc' : 'Payment sent'}
        arrived={Date.now() - sent.sentAt < 5_000}
      >
        {unreachable
          ? "Envelo can't be reached right now, so this page can't confirm it yet. Your payment isn't affected. This page keeps trying."
          : slow
            ? "Arc hasn't confirmed it yet. This page keeps checking."
            : 'Waiting for Arc to confirm it. That usually takes a few seconds.'}
      </CardHead>
      <p className="mt-4 text-center text-sm font-medium text-[var(--v-warn)]">Don&apos;t pay again while this is pending.</p>
      <div className="mt-4"><TxLink invoice={invoice} txHash={sent.txHash}>View it on Arc</TxLink></div>
      {slow && (
        <>
          <button type="button" onClick={onCancelled} className={`${ghostButton} mt-2.5 h-11 w-full`} data-testid="button-sent-cancelled">
            I cancelled it in my wallet
          </button>
          <p className="mt-3 text-center text-xs leading-relaxed text-[var(--v-muted)]">
            Only use this if your wallet shows it was cancelled. Arc takes one payment for this invoice and refuses a second one.
          </p>
        </>
      )}
    </section>
  );
}

type Step =
  | { kind: 'ready' }
  | { kind: 'busy'; label: string; wallet?: boolean }
  | { kind: 'problem'; tone: 'plain' | 'warn' | 'stop'; title: string; text: string };

export function PayCard({
  invoice,
  amountUsdc,
  senderName,
  sameWallet,
  link,
  hasPin,
  payment,
  paymentFailed,
  recheck,
  sent,
  confirmUnreachable,
  rejected,
  onSent,
  onCancelled,
}: {
  invoice: PublicLinkInvoice;
  /** From the opened invoice, already compared with what the server says. */
  amountUsdc: string;
  senderName: string;
  sameWallet: boolean;
  link: string;
  hasPin: boolean;
  payment: PublicLinkPayment | undefined;
  paymentFailed: boolean;
  /** Ask the server again right now. Null when it couldn't be reached. */
  recheck: () => Promise<PublicLinkPayment | null>;
  sent: SentPayment | null;
  confirmUnreachable: boolean;
  /** A transaction that turned out not to pay this invoice. */
  rejected: { txHash: string; reason: string } | null;
  onSent: (sent: SentPayment) => void;
  onCancelled: () => void;
}) {
  const walletPresent = useWalletPresent();
  const [account, setAccount] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'ready' });
  const working = useRef(false);
  const rpcUrl = publicRpcUrlFor(invoice.chainId);
  const amount = formatUsdc(amountUsdc);

  useEffect(() => {
    if (!walletPresent) return;
    let gone = false;
    void currentAccount().then((a) => {
      if (!gone) setAccount(a);
    });
    const stop = onAccountChanged(setAccount);
    return () => {
      gone = true;
      stop();
    };
  }, [walletPresent]);

  const balance = useQuery({
    queryKey: ['arc-usdc-balance', invoice.chainId, account],
    enabled: !!account && !!rpcUrl && !sent,
    refetchInterval: 20_000,
    queryFn: async () => (await usdcBalanceOf(account!, rpcUrl!)).toString(),
  });
  // Equal isn't enough either: the network fee comes on top.
  const tooLittle = balance.data !== undefined && BigInt(balance.data) <= (usdcToWei(amountUsdc) ?? 0n);

  if (sent) {
    return <SentCard invoice={invoice} sent={sent} unreachable={confirmUnreachable} onCancelled={onCancelled} />;
  }

  if (invoice.anchorStatus !== 'anchored') {
    return (
      <section className="vault-card vault-pay p-6 sm:p-7" role="status" data-testid="card-not-recorded">
        <CardHead icon={<Clock className="h-8 w-8" />} title="Not recorded on Arc yet">
          You can read the invoice now. Paying unlocks here by itself once Arc confirms the record.
        </CardHead>
      </section>
    );
  }

  if (!walletPresent) return <NoWalletCard link={link} hasPin={hasPin} />;

  const connect = async () => {
    if (working.current) return;
    working.current = true;
    setStep({ kind: 'busy', label: 'Waiting for your wallet…', wallet: true });
    try {
      setAccount(await connectWallet());
      setStep({ kind: 'ready' });
    } catch (err) {
      setStep({
        kind: 'problem',
        tone: 'plain',
        title: 'Not connected',
        text: err instanceof WalletError ? err.message : 'The wallet returned an error.',
      });
    } finally {
      working.current = false;
    }
  };

  const pay = async () => {
    if (working.current) return;
    working.current = true;
    const stop = (tone: 'plain' | 'warn' | 'stop', title: string, text: string) => setStep({ kind: 'problem', tone, title, text });
    try {
      // Another tab may have paid since this one loaded.
      const earlier = readSentPayment(invoice.id);
      if (earlier) return onSent(earlier);
      setStep({ kind: 'busy', label: 'Checking with Arc…' });
      const now = await recheck();
      if (!now) return stop('warn', 'Nothing was sent', "Envelo couldn't be reached to prepare the payment. Try again in a moment.");
      if (now.invoice.status === 'paid') return setStep({ kind: 'ready' });
      if (!now.transaction || !rpcUrl) {
        return stop('warn', 'Nothing was sent', now.unavailableReason ?? "This invoice can't be paid right now. Try again in a moment.");
      }
      const shown = { chainId: invoice.chainId, amountUsdc, payeeAddress: invoice.payeeAddress };
      const wrong = checkPaymentRequest(now.transaction, shown);
      if (wrong) return stop('stop', "Stopped before your wallet opened", `${wrong} Nothing was sent. Don't pay this invoice until you've asked ${senderName}.`);
      setStep({ kind: 'busy', label: 'Waiting for your wallet…', wallet: true });
      const { txHash, from } = await payFromBrowserWallet(
        now.transaction,
        {
          chainIdHex: now.transaction.chainIdHex,
          name: invoice.networkName,
          rpcUrl,
          explorerBaseUrl: invoice.explorerBaseUrl,
        },
        shown,
      );
      setAccount(from);
      setStep({ kind: 'ready' });
      onSent({ txHash, sentAt: Date.now() });
    } catch (err) {
      if (err instanceof WalletError && err.code !== 'failed') return stop('plain', 'Nothing was sent', err.message);
      // The wallet may have sent it and failed to say so. Ask Arc first.
      setStep({ kind: 'busy', label: 'Checking with Arc…' });
      const now = await recheck();
      if (now?.invoice.status === 'paid') return setStep({ kind: 'ready' });
      stop(
        'warn',
        now ? 'Arc shows no payment' : "We can't tell if it was sent",
        `Your wallet said: ${(err instanceof Error ? err.message : 'it returned an error').replace(/\.*$/, '.')} Look at its recent activity before you try again. Arc takes one payment for this invoice and refuses a second one.`,
      );
    } finally {
      working.current = false;
    }
  };

  const busy = step.kind === 'busy';
  const blocked = payment?.unavailableReason ?? null;
  return (
    <section className="vault-card vault-pay p-6 sm:p-7" aria-labelledby="link-pay-heading" data-testid="card-pay">
      <div className="text-center">
        <Tile><Wallet className="h-8 w-8" /></Tile>
        <h2 id="link-pay-heading" className="mt-4 font-serif text-[22px] font-semibold">Pay from your wallet</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--v-muted)]">No account needed. Real USDC on {invoice.networkName}.</p>
      </div>

      <div className="vault-soft mt-5 rounded-xl p-4">
        <p className="text-[13px] font-medium text-[var(--v-ink2)] [overflow-wrap:anywhere]">Pays {senderName}&apos;s wallet</p>
        <div className="mt-2.5">
          {invoice.payeeAddress ? <FullAddress address={invoice.payeeAddress} testId="text-link-payee" /> : 'Not available'}
        </div>
        {sameWallet && (
          <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-[var(--v-ok)]" data-testid="text-link-same-wallet">
            <CircleCheck className="mt-px h-3.5 w-3.5 shrink-0" /> Same wallet as the last invoice you opened from them here.
          </p>
        )}
      </div>

      <dl className="mt-4 text-[13.5px]">
        <Row label="Your wallet" testId="text-link-account">
          {account ? <span className="font-plexmono text-[12.5px]">{shortHash(account)}</span> : 'Not connected'}
        </Row>
        <Row label="Network fee">A little USDC, from your wallet</Row>
        <div className="mt-1.5 flex justify-between gap-4 border-t border-[var(--v-line)] pt-3 text-[15px] font-semibold">
          <dt>You pay</dt>
          <dd>{amount} USDC</dd>
        </div>
      </dl>

      {rejected && step.kind === 'ready' && (
        <div className="mt-4">
          <Notice tone="warn" icon={<TriangleAlert className="h-5 w-5" />} title="That didn't pay the invoice" testId="notice-rejected">
            <p>{rejected.reason}</p>
            <a
              href={`${invoice.explorerBaseUrl}/tx/${rejected.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block underline underline-offset-4"
            >
              See the transaction on Arc
            </a>
          </Notice>
        </div>
      )}
      {step.kind === 'problem' && (
        <div className="mt-4">
          <Notice
            tone={step.tone}
            icon={step.tone === 'stop' ? <OctagonAlert className="h-5 w-5" /> : <TriangleAlert className="h-5 w-5" />}
            title={step.title}
            testId="notice-pay-problem"
          >
            <p>{step.text}</p>
          </Notice>
        </div>
      )}
      {step.kind === 'busy' && step.wallet && (
        <div className="mt-4">
          <Notice tone="plain" icon={<Wallet className="h-5 w-5" />} title="Look at your wallet" testId="notice-wallet-open">
            <p>
              Nothing is sent until you approve it there. Envelo asks for your address, a switch to Arc and this one payment. Refuse
              anything else, like a signature, a token approval or your seed phrase.
            </p>
          </Notice>
        </div>
      )}

      {blocked ? (
        <p className="vault-soft mt-4 rounded-xl px-4 py-3 text-[13px] leading-relaxed text-[var(--v-warn)]" role="status" data-testid="text-pay-blocked">
          {blocked}
        </p>
      ) : (
        <>
          {tooLittle && !busy && (
            <p className="mt-4 text-[13px] leading-relaxed text-[var(--v-warn)]" role="status" data-testid="text-low-balance">
              This wallet has {formatBalance(balance.data!)} USDC on Arc. You need {amount} and a little more for the fee.
            </p>
          )}
          <button
            type="button"
            onClick={() => void (account ? pay() : connect())}
            disabled={busy || (!payment && !!account)}
            className={`${ctaButton} mt-5 h-12 w-full text-[15px] disabled:cursor-not-allowed disabled:opacity-55`}
            data-testid="button-link-pay"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy ? step.label : !account ? 'Connect wallet' : payment ? `Review & pay ${amount} USDC` : 'Checking with Arc…'}
          </button>
        </>
      )}
      {paymentFailed && !busy && (
        <p className="mt-3 text-center text-xs leading-relaxed text-[var(--v-warn)]" role="status">
          Envelo can&apos;t be reached right now. This page keeps trying.
        </p>
      )}
      <p className="mt-3 text-center text-xs leading-relaxed text-[var(--v-muted)]">
        Arc refuses the payment if the wallet or amount is wrong.
        <br />
        <b className="font-medium text-[var(--v-warn)]">Onchain payments can&apos;t be undone.</b>
      </p>
    </section>
  );
}

/** 18-decimal units to "12.34", rounded down so it never looks like enough. */
function formatBalance(wei: string): string {
  return (Number(BigInt(wei) / 10n ** 16n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
