import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'wouter';
import { useUser } from '@clerk/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CheckCircle2, CircleHelp, CloudOff, Download, Link2Off, Loader2, OctagonAlert, ShieldCheck, Unlink } from 'lucide-react';
import {
  getPublicLinkPayment,
  markPublicLinkOpened,
  openPublicLink,
  submitPublicLinkPayment,
  type PublicLink,
  type PublicLinkInvoice,
} from '@workspace/api-client-react';
import { FullAddress, Notice, day, errorText } from '@/components/check/CheckPieces';
import { LinkMessage, OpenedNote, Tile, useArrivalFocus } from '@/components/link/LinkPieces';
import { PayCard, TxLink } from '@/components/link/PayCard';
import { LockedScreen, PinScreen } from '@/components/link/PinScreen';
import { Skeleton } from '@/components/ui/skeleton';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { buildInvoiceCopyFile, computeFingerprint, openWithLinkKey, type InvoiceDocument } from '@/lib/crypto';
import { linkKeyFrom, payLink } from '@/lib/invoiceLink';
import {
  judgePayee,
  knownPayees,
  readAccess,
  readSentPayment,
  rememberPayee,
  saveAccess,
  saveSentPayment,
  type PayeeVerdict,
  type SentPayment,
} from '@/lib/linkMemory';
import { usdcToWei } from '@/lib/paymentGuard';
import { useThemedScreen } from '@/lib/theme';
import { formatUsdc } from '@/lib/vaultFormat';
import { ctaButton, ghostButton, statusPillClass } from '@/lib/vaultStyles';
import { publicRpcUrlFor } from '@/lib/wallet';

// What an Envelo Link opens: envelo.in/pay/<id>#<key>. Anyone with the link
// (and the PIN, if there is one) reads the invoice and pays it here, with no
// account. The key stays in the address bar on purpose, so the page can be
// reloaded or bookmarked; browsers never send that part to a server.

const statusOf = (err: unknown) => (err as { status?: unknown } | null)?.status;

export default function PayLink() {
  const { id = '' } = useParams<{ id: string }>();
  useThemedScreen();
  const linkId = id.toLowerCase();
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [linkId]);
  const linkKey = useMemo(() => linkKeyFrom(hash), [hash]);

  return (
    <div className="relative z-10 pb-16 font-plex">
      <VaultBackground />
      <div className="relative z-10">
        {linkKey === null ? (
          <LinkMessage icon={<Unlink className="h-8 w-8" />} title="This link is cut off" testId="link-cut-off">
            <p>The last part of it, after the #, is missing or damaged. Ask the sender for the whole link and open it exactly as they sent it.</p>
          </LinkMessage>
        ) : (
          <LinkPage key={`${linkId}#${linkKey}`} linkId={linkId} linkKey={linkKey} />
        )}
      </div>
    </div>
  );
}

function LinkPage({ linkId, linkKey }: { linkId: string; linkKey: string }) {
  const queryClient = useQueryClient();
  const openKey = ['pay-link', linkId];
  const [turnedOff, setTurnedOff] = useState(false);
  const [pinChanged, setPinChanged] = useState(false);
  const cameFromPin = useRef(false);

  const keep = (answer: PublicLink) => {
    if (answer.state === 'open') saveAccess(linkId, answer.accessToken);
    return answer;
  };
  const open = useQuery({
    queryKey: openKey,
    staleTime: Infinity,
    queryFn: async () => keep(await openPublicLink(linkId, { accessToken: readAccess(linkId) })),
  });
  const unlocked = open.data?.state === 'open' ? open.data : null;

  const opened = useQuery({
    queryKey: ['pay-link-document', linkId, linkKey, unlocked?.linkWrappedKey],
    enabled: unlocked !== null,
    staleTime: Infinity,
    queryFn: async () => {
      const document = await openWithLinkKey(unlocked!.ciphertext!, unlocked!.linkWrappedKey!, linkKey);
      return document && isReadable(document) ? { document, fingerprint: await computeFingerprint(document) } : null;
    },
  });

  // The link changed under an open page: switched off, or given a new PIN.
  const lostAccess = (status: 403 | 404) => {
    if (status === 404) return setTurnedOff(true);
    saveAccess(linkId, null);
    setPinChanged(true);
    void open.refetch();
  };

  if (turnedOff || statusOf(open.error) === 404) {
    return <LinkOff wasOpen={turnedOff} invoice={unlocked?.invoice ?? null} />;
  }
  if (open.isError) {
    return (
      <LinkMessage icon={<CloudOff className="h-8 w-8" />} title="Envelo couldn't be reached" testId="link-unreachable">
        <p role="alert">{errorText(open.error, 'Check your connection, then try again. Your link is fine.')}</p>
        <button type="button" onClick={() => void open.refetch()} disabled={open.isFetching} className={`${ghostButton} h-11 w-full`}>
          {open.isFetching ? 'Trying…' : 'Try again'}
        </button>
      </LinkMessage>
    );
  }
  if (!open.data || (unlocked && opened.isPending)) return <OpeningPlaceholder />;
  if (open.data.state === 'locked') {
    return <LockedScreen sender={open.data.senderName} onRetry={() => void open.refetch()} retrying={open.isFetching} />;
  }
  if (!unlocked) {
    return (
      <PinScreen
        linkId={linkId}
        link={open.data}
        changed={pinChanged}
        onAnswer={(answer) => {
          cameFromPin.current = true;
          if (answer.state === 'open') setPinChanged(false);
          queryClient.setQueryData(openKey, keep(answer));
        }}
      />
    );
  }
  if (!opened.data) {
    return (
      <LinkMessage icon={<Unlink className="h-8 w-8" />} title="This link doesn't open the invoice" testId="link-wrong-key">
        <p>A few characters may be missing or changed. Ask {unlocked.senderName} for the whole link and open it exactly as they sent it.</p>
      </LinkMessage>
    );
  }
  return (
    <OpenedInvoice
      // A new PIN or a second opening starts clean.
      key={unlocked.accessToken}
      linkId={linkId}
      linkKey={linkKey}
      link={unlocked}
      document={opened.data.document}
      fingerprint={opened.data.fingerprint}
      arrived={cameFromPin.current}
      onLostAccess={lostAccess}
    />
  );
}

/** The same words whether it was switched off or never existed. */
function LinkOff({ wasOpen, invoice }: { wasOpen: boolean; invoice: PublicLinkInvoice | null }) {
  const sent = invoice ? readSentPayment(invoice.id) : null;
  return (
    <LinkMessage
      icon={<Link2Off className="h-8 w-8" />}
      title={wasOpen ? 'This link was turned off' : "This link isn't available"}
      testId="link-off"
    >
      <p>
        {wasOpen
          ? "The sender turned it off while you had it open. If you still need the invoice, ask them for a new link."
          : 'It may be incomplete, or the sender turned it off. Ask them for a new link.'}
      </p>
      {sent && invoice && (
        <>
          <p className="text-[var(--v-warn)]">You already sent a payment for it. Don&apos;t pay again.</p>
          <TxLink invoice={invoice} txHash={sent.txHash}>View your payment on Arc</TxLink>
        </>
      )}
    </LinkMessage>
  );
}

function OpeningPlaceholder() {
  return (
    <div className="mx-auto grid w-full max-w-[1060px] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-6" role="status" data-testid="link-opening">
      <span className="sr-only">Opening the invoice</span>
      <div className="vault-card space-y-5 p-6 sm:p-9" aria-hidden="true">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-11 w-52" />
        <Skeleton className="h-28 w-full" />
      </div>
      <div className="vault-card space-y-5 p-6 sm:p-7" aria-hidden="true">
        <Skeleton className="mx-auto h-[76px] w-[76px] rounded-[22px]" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-12 w-full rounded-full" />
      </div>
    </div>
  );
}

/** The link holder's browser opened it, but is it shaped like an invoice? */
function isReadable(d: InvoiceDocument): boolean {
  return (
    [d.title, d.invoiceNumber, d.clientName, d.amountUsdc].every((x) => typeof x === 'string') &&
    Array.isArray(d.lineItems) &&
    d.lineItems.every((l) => l && typeof l.description === 'string' && Number.isFinite(l.quantity) && typeof l.unitPriceUsdc === 'string')
  );
}

function OpenedInvoice({
  linkId,
  linkKey,
  link,
  document,
  fingerprint,
  arrived,
  onLostAccess,
}: {
  linkId: string;
  linkKey: string;
  link: PublicLink;
  document: InvoiceDocument;
  fingerprint: string;
  /** Just let in with the PIN, rather than opened straight away. */
  arrived: boolean;
  onLostAccess: (status: 403 | 404) => void;
}) {
  const sender = link.senderName;
  const accessToken = link.accessToken!;
  const first = link.invoice!;

  const payment = useQuery({
    queryKey: ['pay-link-payment', linkId, accessToken],
    queryFn: () => getPublicLinkPayment(linkId, { accessToken }),
    refetchOnWindowFocus: true,
    refetchInterval: (q) => {
      const row = q.state.data?.invoice;
      return row?.status === 'paid' ? (row.payTxHash ? false : 30_000) : 10_000;
    },
  });

  // A payment sent from this browser, until Arc's answer is known.
  const [sent, setSentState] = useState<SentPayment | null>(() => readSentPayment(first.id));
  const [rejected, setRejected] = useState<{ txHash: string; reason: string } | null>(null);
  const setSent = (next: SentPayment | null) => {
    saveSentPayment(first.id, next);
    setSentState(next);
  };
  const confirmation = useQuery({
    queryKey: ['pay-link-confirm', linkId, accessToken, sent?.txHash],
    enabled: sent !== null,
    refetchInterval: (q) =>
      q.state.data && q.state.data.verdict !== 'pending' ? false : Date.now() - (sent?.sentAt ?? 0) < 120_000 ? 3_000 : 10_000,
    queryFn: async () => {
      const txHash = sent!.txHash;
      try {
        const answer = await submitPublicLinkPayment(linkId, { accessToken, txHash });
        return { verdict: answer.status, invoice: answer.invoice, txHash, reason: '' };
      } catch (err) {
        // 409 and 400 are about the transaction itself: it didn't pay this.
        if (statusOf(err) === 409 || statusOf(err) === 400) {
          return { verdict: 'rejected' as const, invoice: null, txHash, reason: errorText(err, "It wasn't a payment for this invoice.") };
        }
        throw err;
      }
    },
  });

  // Paid stays paid: a slower answer from before it settled can't undo it.
  const [settled, setSettled] = useState<PublicLinkInvoice | null>(null);
  const rows = [confirmation.data?.invoice, payment.data?.invoice, settled, first].filter((row) => !!row);
  const invoice: PublicLinkInvoice =
    rows.find((row) => row.status === 'paid' && row.payTxHash) ?? rows.find((row) => row.status === 'paid') ?? payment.data?.invoice ?? first;
  const paid = invoice.status === 'paid';
  if (paid && settled?.payTxHash !== invoice.payTxHash) setSettled(invoice);
  const amount = formatUsdc(invoice.amountUsdc);

  useEffect(() => {
    const status = statusOf(payment.error) ?? statusOf(confirmation.error);
    if (status === 403 || status === 404) onLostAccess(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payment.error, confirmation.error]);

  const payee = invoice.payeeAddress;
  useEffect(() => {
    const answer = confirmation.data;
    if (answer?.verdict === 'rejected' && answer.txHash === sent?.txHash) {
      setRejected({ txHash: answer.txHash, reason: answer.reason });
      setSent(null);
    } else if (paid && sent) {
      if (payee) rememberPayee({ name: sender, address: payee, invoiceId: invoice.id, paid: true });
      setSent(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmation.data, paid, sent]);

  // Tell the sender it was opened, now that it really was. Their own visits
  // don't count, which the server can only tell once the session has loaded.
  const { isLoaded: sessionLoaded } = useUser();
  const [waitedEnough, setWaitedEnough] = useState(false);
  const marked = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaitedEnough(true), 4_000);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (marked.current || !(sessionLoaded || waitedEnough)) return;
    marked.current = true;
    markPublicLinkOpened(linkId, { accessToken }).catch(() => undefined);
  }, [linkId, accessToken, sessionLoaded, waitedEnough]);

  // Three places have to agree: the opened invoice, Envelo's server, and Arc.
  const sameAsServer = fingerprint === invoice.fingerprint;
  const sameAmount = usdcToWei(document.amountUsdc) !== null && usdcToWei(document.amountUsdc) === usdcToWei(invoice.amountUsdc);
  const recorded = invoice.anchorStatus === 'anchored';
  const record = useQuery({
    queryKey: ['pay-link-record', invoice.id, fingerprint],
    enabled: recorded && sameAsServer,
    staleTime: Infinity,
    refetchInterval: (q) => (q.state.data === undefined ? 15_000 : false),
    queryFn: async () => {
      const rpcUrl = publicRpcUrlFor(invoice.chainId);
      if (!rpcUrl) throw new Error('Not an Arc network');
      const { ethCallVia, matchesArcRecord } = await import('@/lib/copyPayment');
      return matchesArcRecord({ invoiceId: invoice.id, chainId: invoice.chainId, fingerprint }, ethCallVia(rpcUrl));
    },
  });
  const broken = !sameAsServer || !sameAmount || record.data === false;

  // Judged once, against what this browser knew before this visit.
  const [verdict, setVerdict] = useState<PayeeVerdict>(() =>
    payee ? judgePayee(knownPayees(), { name: sender, address: payee, invoiceId: invoice.id }) : { kind: 'first' },
  );
  const [remembered, setRemembered] = useState(true);
  const [accepted, setAccepted] = useState(false);
  useEffect(() => {
    if (payee && !broken && verdict.kind !== 'changed') {
      setRemembered(rememberPayee({ name: sender, address: payee, invoiceId: invoice.id }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [broken]);
  const acceptChange = () => {
    if (payee) rememberPayee({ name: sender, address: payee, invoiceId: invoice.id });
    setVerdict({ kind: 'same' });
    setAccepted(true);
  };
  const walletChanged = !paid && !broken && !sent && verdict.kind === 'changed';
  const noticeFirst = broken || walletChanged;

  return (
    <div className="mx-auto w-full max-w-[1060px]" data-testid="link-invoice">
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-6">
        <div className={`min-w-0 lg:order-none ${noticeFirst ? 'order-2' : ''}`}>
          <InvoiceCard
            invoice={invoice}
            document={document}
            sender={sender}
            paid={paid}
            amount={amount}
            record={!recorded ? 'pending' : record.data === true ? 'match' : record.isError ? 'unchecked' : 'checking'}
            broken={broken}
            arrived={arrived}
          />
        </div>
        <div className={`min-w-0 space-y-5 lg:order-none ${noticeFirst ? 'order-1' : ''}`}>
          {broken && (
            <Notice tone="stop" icon={<OctagonAlert className="h-5 w-5" />} title={paid ? "The details don't match" : "Don't pay this invoice"} testId="notice-broken">
              <p>
                {!sameAmount && sameAsServer
                  ? `The invoice says ${formatUsdc(document.amountUsdc)} USDC, but the payment asks for ${amount}.`
                  : "What's in the invoice doesn't match the record made when it was sealed."}{' '}
                Talk to {sender} on a channel you already use.
              </p>
            </Notice>
          )}
          {walletChanged && payee && (
            <Notice tone="stop" icon={<OctagonAlert className="h-5 w-5" />} title={`${sender}'s wallet has changed`} testId="notice-wallet-changed">
              <p>
                {verdict.before.paidAt
                  ? `On ${format(new Date(verdict.before.paidAt), 'd MMMM')} you paid a different wallet.`
                  : `On ${format(new Date(verdict.before.seenAt), 'd MMMM')} an invoice from them asked for a different wallet.`}{' '}
                It could also be someone else using their name. Don&apos;t pay until you&apos;ve asked them on a channel you already use.
              </p>
              <div>
                <p className="mb-1 text-xs text-[var(--v-ink2)]">Before</p>
                <FullAddress address={verdict.before.address} />
                <p className="mb-1 mt-3 text-xs text-[var(--v-ink2)]">Now</p>
                <FullAddress address={payee} unlike={verdict.before.address} />
              </div>
              <button
                type="button"
                onClick={acceptChange}
                className={`${ghostButton} mt-1 !h-auto min-h-[44px] w-full !whitespace-normal`}
                data-testid="button-accept-wallet"
              >
                I&apos;ve asked them. Show the payment.
              </button>
            </Notice>
          )}
          {paid ? (
            <PaidCard invoice={invoice} document={document} sender={sender} amount={amount} broken={broken} arrived={sent !== null} />
          ) : broken || walletChanged ? null : (
            <>
              {!sent && recorded && verdict.kind === 'first' && (
                <Notice tone="plain" icon={<CircleHelp className="h-5 w-5" />} title="Your first invoice from this wallet" testId="notice-first">
                  <p>
                    Make sure you know who sent you this link.
                    {remembered && ' Next time, this browser tells you if their wallet changed.'}
                  </p>
                </Notice>
              )}
              {!sent && recorded && verdict.kind === 'renamed' && (
                <Notice tone="warn" icon={<CircleHelp className="h-5 w-5" />} title="Same wallet, different name" testId="notice-renamed">
                  <p>
                    On {day(verdict.before.seenAt)} an invoice to this wallet came from {verdict.before.name}. Make sure you know who sent
                    you this one.
                  </p>
                </Notice>
              )}
              <PayCard
                invoice={invoice}
                amountUsdc={document.amountUsdc}
                senderName={sender}
                sameWallet={verdict.kind === 'same' && !accepted}
                link={payLink(linkId, linkKey)}
                hasPin={link.hasPin}
                payment={payment.data}
                paymentFailed={payment.isError}
                recheck={async () => {
                  const again = await payment.refetch();
                  return again.isError ? null : (again.data ?? null);
                }}
                sent={sent}
                confirmUnreachable={confirmation.isError}
                rejected={rejected}
                onSent={(next) => {
                  setRejected(null);
                  setSent(next);
                }}
                onCancelled={() => setSent(null)}
              />
            </>
          )}
          <div className={noticeFirst ? 'hidden lg:block' : ''}><OpenedNote sender={sender} /></div>
        </div>
        {noticeFirst && <div className="order-3 lg:hidden"><OpenedNote sender={sender} /></div>}
      </div>
    </div>
  );
}

const RECORD_LINE = {
  match: 'Matches the record on Arc.',
  checking: 'Checking the record on Arc…',
  unchecked: "Recorded on Arc, but this browser couldn't check it just now.",
  pending: 'Not recorded on Arc yet.',
} as const;

function InvoiceCard({
  invoice,
  document,
  sender,
  paid,
  amount,
  record,
  broken,
  arrived,
}: {
  invoice: PublicLinkInvoice;
  document: InvoiceDocument;
  sender: string;
  paid: boolean;
  amount: string;
  record: keyof typeof RECORD_LINE;
  broken: boolean;
  arrived: boolean;
}) {
  const heading = useArrivalFocus(arrived);
  const date = paid ? invoice.paidAt : invoice.dueDate;
  return (
    <section className="vault-card p-6 sm:p-9" aria-labelledby="link-invoice-heading">
      <div className="flex items-start justify-between gap-4">
        <p className="vault-eyebrow min-w-0 [overflow-wrap:anywhere]">Invoice {document.invoiceNumber}</p>
        <span className={statusPillClass(paid)} role="status" data-testid="text-link-status">{paid ? 'Paid' : 'Awaiting Payment'}</span>
      </div>
      <h1
        ref={heading}
        tabIndex={-1}
        id="link-invoice-heading"
        className="mt-4 font-serif text-[30px] font-semibold leading-[1.12] tracking-[-0.015em] outline-none [overflow-wrap:anywhere] sm:text-[38px]"
      >
        {sender}
        <span className="block vault-accent">{paid ? 'has been paid.' : 'requests a payment.'}</span>
      </h1>
      <p className="mt-5 flex flex-wrap items-baseline gap-2">
        <span className="vault-amount font-serif text-[46px] font-light leading-none tracking-[-0.03em]" data-testid="text-link-amount">{amount}</span>
        <span className="font-plexmono text-xs tracking-[0.14em] text-[var(--v-muted)]">USDC</span>
      </p>
      {date && <p className="mt-3 text-sm text-[var(--v-muted)]">{paid ? 'Paid' : 'Due'} {day(date)}</p>}

      <div className="mt-7 border-t border-[var(--v-line)] pt-6">
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm [overflow-wrap:anywhere]">
          <p className="font-medium" data-testid="text-link-title">{document.title}</p>
          <p className="text-[var(--v-muted)]">For {document.clientName}</p>
        </div>
        <ul className="mt-4 divide-y divide-[var(--v-line)] rounded-xl border border-[var(--v-line)] text-sm">
          {document.lineItems.map((item, i) => (
            <li key={i} className="flex justify-between gap-4 px-4 py-3.5">
              <span className="min-w-0 text-[var(--v-ink2)] [overflow-wrap:anywhere]">
                {item.description}
                {item.quantity !== 1 && <span className="text-[var(--v-muted)]"> · {item.quantity} × {formatUsdc(item.unitPriceUsdc)}</span>}
              </span>
              <span className="font-plexmono">{formatUsdc(String(item.quantity * Number(item.unitPriceUsdc)))}</span>
            </li>
          ))}
        </ul>
        {document.notes && (
          <div className="vault-soft mt-4 rounded-xl p-4">
            <p className="vault-eyebrow text-[10px]">Notes</p>
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-[var(--v-ink2)] [overflow-wrap:anywhere]">{document.notes}</p>
          </div>
        )}
      </div>
      {!broken && (
        <p className="mt-6 flex items-start gap-2 border-t border-[var(--v-line)] pt-5 text-[13px] leading-relaxed text-[var(--v-muted)]" data-testid="text-link-record">
          <ShieldCheck className={`mt-0.5 h-4 w-4 shrink-0 ${record === 'match' ? 'text-[var(--v-ok)]' : ''}`} aria-hidden="true" />
          <span>{RECORD_LINE[record]} Opened with the key in your link, which Envelo never receives.</span>
        </p>
      )}
    </section>
  );
}

function PaidCard({
  invoice,
  document,
  sender,
  amount,
  broken,
  arrived,
}: {
  invoice: PublicLinkInvoice;
  document: InvoiceDocument;
  sender: string;
  amount: string;
  broken: boolean;
  /** Paid from this page a moment ago. */
  arrived: boolean;
}) {
  const heading = useArrivalFocus(arrived);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    setSaving(true);
    setNote(null);
    try {
      const file = await buildInvoiceCopyFile(document, {
        invoiceId: invoice.id,
        fingerprintOnRecord: invoice.fingerprint,
        anchorStatus: invoice.anchorStatus,
        anchorTxHash: invoice.anchorTxHash,
        chainId: invoice.chainId,
        explorerBaseUrl: invoice.explorerBaseUrl,
        networkName: invoice.networkName,
        receipt: {
          amountUsdc: invoice.amountUsdc,
          paidAt: invoice.paidAt,
          payer: invoice.payerAddress,
          payee: invoice.payeeAddress,
          txHash: invoice.payTxHash,
          explorerTxUrl: invoice.payTxHash ? `${invoice.explorerBaseUrl}/tx/${invoice.payTxHash}` : null,
        },
      });
      const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
      const a = window.document.createElement('a');
      a.href = url;
      a.download = `invoice-${document.invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, '_')}-receipt.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNote({ ok: true, text: 'Saved. The file holds the invoice, its record on Arc and this payment.' });
    } catch {
      setNote({ ok: false, text: "The copy couldn't be saved in this browser. Try again, or open the link in another one." });
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="vault-card p-7 text-center" data-testid="card-paid">
      <Tile><CheckCircle2 className="h-8 w-8 text-[var(--v-ok)]" /></Tile>
      <h2 ref={heading} tabIndex={-1} className="mt-4 font-serif text-[22px] font-semibold outline-none">Paid in full</h2>
      <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--v-muted)] [overflow-wrap:anywhere]">
        {amount} USDC reached {sender}
        {invoice.paidAt ? ` on ${day(invoice.paidAt)}` : ''}. This link is your receipt until they turn it off, so save a copy.
      </p>
      {!broken && (
        <button type="button" onClick={() => void save()} disabled={saving} className={`${ctaButton} mt-5 h-12 w-full text-[15px]`} data-testid="button-save-copy">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Save a copy
        </button>
      )}
      {invoice.payTxHash && <div className="mt-2.5"><TxLink invoice={invoice} txHash={invoice.payTxHash}>View the payment on Arc</TxLink></div>}
      {note && (
        <p className={`mt-3 text-[13px] leading-relaxed ${note.ok ? 'text-[var(--v-muted)]' : 'text-destructive'}`} role="status" data-testid="text-copy-note">
          {note.text}
        </p>
      )}
    </section>
  );
}
