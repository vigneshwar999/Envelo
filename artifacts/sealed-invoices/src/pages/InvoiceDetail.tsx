import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRoute, Link } from 'wouter';
import { useMe } from '@/context/UserContext';
import { 
  useGetInvoice, useGetEnvelope, useListInvoiceEvents, usePayInvoice, 
  useVerifyInvoice, useGetChainStatus, useListGrants, useCreateGrant, useRevokeGrant,
  useListUsers, useRewrapInvoiceKey, useGetInvoiceLink, InvoiceEvent,
  getGetInvoiceQueryKey, getGetEnvelopeQueryKey, getListInvoiceEventsQueryKey,
  getListGrantsQueryKey, getListInvoicesQueryKey, getGetDashboardSummaryQueryKey,
  getListUsersQueryKey, getGetInvoiceLinkQueryKey, driveInvoiceAnchor, getPayPreview,
} from '@workspace/api-client-react';
import { openEnvelope, computeFingerprint, InvoiceDocument, rewrapKeyForUser, buildInvoiceCopyFile } from '@/lib/crypto';
import { buildCopyPayment, ethCallVia, type CopyPaymentResult } from '@/lib/copyPayment';
import { publicRpcUrlFor } from '@/lib/wallet';
import { format } from 'date-fns';

import { VaultBackground } from '@/components/vault/VaultBackground';
import { useThemedScreen } from '@/lib/theme';
import { formatUsdc, shortHash } from '@/lib/vaultFormat';
import { ghostButton, statusPillClass } from '@/lib/vaultStyles';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RestoreKeyDialog } from '@/components/keys/RestoreKeyDialog';
import { BackupReminderBanner } from '@/components/keys/BackupReminderBanner';
import { PayApprovalDialog } from '@/components/invoices/PayApprovalDialog';
import { EnveloLinkCard } from '@/components/invoices/EnveloLink';
import { PayFromBasePanel, forgetBridge } from '@/components/invoices/PayFromBasePanel';
import { BASE_FOR_ARC } from '@/lib/cctp';
import { loadPendingBridge } from '@/lib/bridgeFlow';
import { useToast } from '@/hooks/use-toast';
import { ArrowLeft, Download, Lock, Unlock, ShieldAlert, ShieldCheck, Activity, CheckCircle2, Copy, Key, KeyRound, Globe, FlaskConical, Wallet, Clock } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

export function InvoiceDetail() {
  const [, params] = useRoute('/invoices/:id');
  const id = params?.id || '';
  const { me, keyStatus } = useMe();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  // Redesigned for both themes: applies the light/dark choice while shown.
  useThemedScreen();

  const { data: invoice, isLoading: isLoadingInvoice } = useGetInvoice(id, {
    query: {
      enabled: !!id,
      queryKey: getGetInvoiceQueryKey(id),
      // Poll while something is still happening on-chain that this page did
      // not start itself: the anchor confirming, or a wallet payment landing
      // (the server re-checks the registry on each read, throttled).
      refetchInterval: (query) => {
        const inv = query.state.data as
          | { anchorStatus?: string; status?: string; paymentMode?: string }
          | undefined;
        if (!inv) return false;
        if (inv.anchorStatus !== 'anchored') return 3000;
        if (inv.status === 'awaiting_payment' && inv.paymentMode === 'external') return 10000;
        return false;
      },
    },
  });
  const { data: events } = useListInvoiceEvents(id, { query: { enabled: !!id, queryKey: getListInvoiceEventsQueryKey(id) } });

  // The page renders right away; a still-pending anchor is finished by the
  // server in a separate background request (never blocking this page),
  // retried every 15 s while it stays pending. One request at a time.
  const anchorPending = invoice?.anchorStatus === 'pending';
  const drivingAnchor = useRef(false);
  useEffect(() => {
    if (!id || !anchorPending) return;
    const drive = () => {
      if (drivingAnchor.current) return;
      drivingAnchor.current = true;
      driveInvoiceAnchor(id)
        .catch(() => undefined)
        .finally(() => {
          drivingAnchor.current = false;
          void queryClient.invalidateQueries({ queryKey: getGetInvoiceQueryKey(id) });
          void queryClient.invalidateQueries({ queryKey: getListInvoiceEventsQueryKey(id) });
        });
    };
    drive();
    const timer = setInterval(drive, 15_000);
    return () => clearInterval(timer);
  }, [id, anchorPending, queryClient]);
  // myCopyLocked means the server already knows this user's wrapped copy is
  // gone (key reset) - skip the envelope fetch instead of collecting its 409.
  const { data: envelope, error: envelopeError } = useGetEnvelope(id, { 
    query: { enabled: !!id && invoice?.myCopyLocked !== true, queryKey: getGetEnvelopeQueryKey(id), retry: false } 
  });
  const chainStatusQ = useGetChainStatus();
  const chainStatus = chainStatusQ.data;
  // Every invoice carries its own network (chain id, explorer, live vs
  // sandbox); the global status only adds whether that network is reachable.
  const invoiceChain = chainStatus?.chains.find((c) => c.chainId === invoice?.chainId);
  const live = invoice?.networkMode === 'live';
  const explorerBaseUrl = invoice?.explorerBaseUrl;

  const isOwner = !!me && !!invoice && invoice.freelancerId === me.id;
  const isClient = !!me && !!invoice && invoice.clientId === me.id;

  const { data: grants } = useListGrants(id, { query: { enabled: !!id && isOwner, queryKey: getListGrantsQueryKey(id) } });
  const { data: users } = useListUsers({ query: { enabled: isOwner, queryKey: getListUsersQueryKey() } });

  const payMutation = usePayInvoice();
  const verifyMutation = useVerifyInvoice();
  const createGrantMutation = useCreateGrant();
  const revokeGrantMutation = useRevokeGrant();
  const rewrapMutation = useRewrapInvoiceKey();

  const [document, setDocument] = useState<InvoiceDocument | null>(null);
  const [isOpening, setIsOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  // Why a saved copy went out without its payment. Inline, because it matters
  // after the toast is gone.
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [isPreparingCopy, setIsPreparingCopy] = useState(false);
  const copyCarriesPayment =
    isClient && invoice?.status === 'awaiting_payment' && invoice.anchorStatus === 'anchored';
  
  const [verificationResult, setVerificationResult] = useState<any>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  
  const [selectedGrantee, setSelectedGrantee] = useState<string>('');
  const [isGranting, setIsGranting] = useState(false);

  const [restoreOpen, setRestoreOpen] = useState(false);
  const [isResharing, setIsResharing] = useState(false);
  const [payApprovalOpen, setPayApprovalOpen] = useState(false);
  // "Other chain" (Base via Circle's bridge) only where a route is configured.
  const bridgeAvailable = !!invoice && !!BASE_FOR_ARC[invoice.chainId];
  const [payMethod, setPayMethod] = useState<'wallet' | 'base'>('wallet');
  // A bridge already sent for this invoice: reopen on that tab to finish it.
  useEffect(() => {
    if (bridgeAvailable && id && loadPendingBridge(id)) setPayMethod('base');
  }, [bridgeAvailable, id]);

  // Lost-key states, straight from the server's wrapped-key bookkeeping:
  // my own copy is gone (locked out until the other party re-shares), or the
  // other party's copy is gone (I am the one who can bring them back).
  const myCopyLocked = invoice?.myCopyLocked === true;
  const counterpartyNeedsRekey = invoice?.counterpartyNeedsRekey === true;
  // Sent by link: no client account, and only the sealed details name them.
  const byLink = !!invoice && invoice.clientId === null;
  const clientName = byLink
    ? (document?.clientName || (isOwner ? 'your client' : 'the client'))
    : invoice?.clientName;
  const { data: linkState } = useGetInvoiceLink(id, {
    query: { enabled: byLink && isOwner, queryKey: getGetInvoiceLinkQueryKey(id) },
  });
  const linkOpened = !!linkState?.link?.openedAt;
  const otherPartyName = !invoice || !me || byLink
    ? 'the other party'
    : invoice.freelancerId === me.id
      ? invoice.clientName
      : invoice.freelancerName;

  // People the owner can share with: registered users who aren't already a
  // party to this invoice and have finished key setup.
  const activeGrants = (grants ?? []).filter(g => g.status === 'active');
  const activeGranteeIds = new Set(activeGrants.map(g => g.granteeId));
  const granteeCandidates = (users ?? []).filter(u =>
    u.id !== me?.id &&
    u.id !== invoice?.clientId &&
    u.hasEncryptionKey &&
    !activeGranteeIds.has(u.id)
  );

  // Try to decrypt if we have envelope
  const handleOpenEnvelope = async () => {
    if (!envelope || !me) return;
    setIsOpening(true);
    setOpenError(null);
    try {
      const { document: doc } = await openEnvelope(envelope.ciphertext, envelope.wrappedKey, me.id);
      setDocument(doc);
      toast({ title: "Envelope Opened", description: "Invoice decrypted successfully." });
    } catch (err: any) {
      setOpenError(err.message || "Failed to decrypt envelope. Do you have the correct private key?");
    } finally {
      setIsOpening(false);
    }
  };

  // Save the DECRYPTED document as a small JSON file the user keeps outside
  // the app. Assembled entirely in this browser from the already-open
  // document - the server never sees plaintext. The file carries everything
  // needed to re-check it against the onchain anchor later, even if this
  // server is gone (see howToVerify inside the file).
  //
  // The client's copy of an unpaid invoice also carries the finished payment.
  // Its salt lives only on our server until the invoice is paid, so a copy
  // without it could be checked but never paid if that server disappeared.
  const prepareCopyPayment = async (): Promise<CopyPaymentResult> => {
    if (!document || !invoice) return { ok: false, reason: 'The invoice is not open.' };
    const rpcUrl = publicRpcUrlFor(invoice.chainId);
    if (!rpcUrl || !invoice.explorerBaseUrl) {
      return { ok: false, reason: 'This invoice is on a network the app cannot check.' };
    }
    let preview;
    try {
      preview = await getPayPreview(id, { signal: AbortSignal.timeout(20_000) });
    } catch {
      return { ok: false, reason: 'Envelo could not prepare it just now. Try again in a moment.' };
    }
    if (!preview.transaction) {
      return {
        ok: false,
        reason: preview.alreadyPaid
          ? 'This invoice is already paid.'
          : preview.unavailableReason ?? 'This invoice can only be paid in the app.',
      };
    }
    return buildCopyPayment(
      {
        tx: preview.transaction,
        invoiceId: id,
        chainId: invoice.chainId,
        networkName: invoice.networkName,
        explorerBaseUrl: invoice.explorerBaseUrl,
        payeeAddress: invoice.payeeAddress ?? null,
        amountUsdc: document.amountUsdc,
        fingerprint: await computeFingerprint(document),
      },
      ethCallVia(rpcUrl),
    );
  };

  const handleDownloadCopy = async () => {
    if (!document || !invoice || isPreparingCopy) return;
    setExportError(null);
    setCopyNotice(null);
    setIsPreparingCopy(true);
    try {
      const prepared = copyCarriesPayment ? await prepareCopyPayment() : null;
      const file = await buildInvoiceCopyFile(document, {
        invoiceId: id,
        fingerprintOnRecord: invoice.fingerprint,
        anchorStatus: invoice.anchorStatus,
        anchorTxHash: invoice.anchorTxHash,
        chainId: invoice.chainId,
        explorerBaseUrl: invoice.explorerBaseUrl,
        networkName: invoice.networkName,
        payment: prepared?.ok ? prepared.payment : null,
      });
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      // NB: `document` here is the invoice document state - the DOM one needs window.
      const a = window.document.createElement('a');
      a.href = url;
      a.download = `invoice-${document.invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, '_')}-copy.json`;
      a.click();
      URL.revokeObjectURL(url);
      if (prepared && !prepared.ok) setCopyNotice(prepared.reason);
      // Honest per anchor state: only an anchored fingerprint can be checked
      // against the chain today.
      toast({
        title: 'Copy saved',
        description: file.payment
          ? 'It holds the invoice, its proof on Arc and the payment, so you can check it and pay it even if Envelo is offline.'
          : file.anchor.txHash
          ? 'Keep the file anywhere. Its fingerprint stays checkable against the Arc anchor without this app.'
          : "Keep the file anywhere. Its fingerprint isn't anchored onchain yet - once anchoring completes, the copy can be checked against that transaction.",
      });
    } catch (err: any) {
      // Must-see failure: rendered inline (toasts auto-dismiss).
      setExportError(err?.message || 'Could not assemble the copy in this browser.');
    } finally {
      setIsPreparingCopy(false);
    }
  };

  const refreshAfterPayment = () => {
    queryClient.invalidateQueries({ queryKey: getGetInvoiceQueryKey(id) });
    queryClient.invalidateQueries({ queryKey: getListInvoiceEventsQueryKey(id) });
    queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
  };

  const handlePay = () => {
    payMutation.mutate({ invoiceId: id }, {
      onSuccess: () => {
        setPayApprovalOpen(false);
        toast({ title: "Payment Complete", description: `The USDC moved on ${invoice?.networkName ?? 'Arc'}.` });
        refreshAfterPayment();
      },
      onError: (err: any) => {
        // customFetch throws ApiError: status + parsed body live directly on the error.
        // A 409 ("network not ready") renders as a persistent inline message in the
        // Settle panel via payMutation.error — no toast, so the explanation can't be missed.
        if (err?.status !== 409) {
          toast({ title: "Payment Failed", description: err?.data?.error || "Could not process payment.", variant: "destructive" });
        }
      }
    });
  };

  const handleVerify = async () => {
    if (!document) return;
    setIsVerifying(true);
    try {
      const fingerprint = await computeFingerprint(document);
      verifyMutation.mutate({ 
        invoiceId: id, 
        data: { computedFingerprint: fingerprint } 
      }, {
        onSuccess: (res) => {
          setVerificationResult(res);
        },
        onError: () => {
          toast({ title: "Verification Failed", description: "Failed to connect to verification server.", variant: "destructive" });
        }
      });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setIsVerifying(false);
    }
  };

  const handleGrantAccess = async () => {
    if (!envelope || !selectedGrantee || !me) return;
    setIsGranting(true);
    try {
      const grantee = (users ?? []).find(u => u.id === selectedGrantee);
      if (!grantee?.publicKeyJwk) throw new Error("This user hasn't finished setting up their encryption key yet.");

      const newWrappedKey = await rewrapKeyForUser(envelope.wrappedKey, me.id, grantee.publicKeyJwk);

      createGrantMutation.mutate({
        invoiceId: id,
        data: {
          granteeId: selectedGrantee,
          wrappedKey: newWrappedKey,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), // 24 hours
          // Pin the wrap to the exact key it was prepared for - if the
          // grantee rotated or reset meanwhile, the server refuses instead
          // of storing a share they could never open.
          granteePublicKeyJwk: grantee.publicKeyJwk,
        }
      }, {
        onSuccess: () => {
          toast({ title: "Access Granted", description: `Granted access to ${grantee.displayName}.` });
          setSelectedGrantee('');
          queryClient.invalidateQueries({ queryKey: getListGrantsQueryKey(id) });
          queryClient.invalidateQueries({ queryKey: getListInvoiceEventsQueryKey(id) });
          queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
        },
        onError: (err: any) => {
          toast({
            title: "Grant Failed",
            description: err?.data?.error || "Could not grant access.",
            variant: "destructive",
          });
          // A 409 means their key changed under us - refetch users so the
          // next attempt wraps for the key they hold now.
          if (err?.status === 409) {
            queryClient.invalidateQueries();
          }
        }
      });
    } catch(err: any) {
      toast({ title: "Grant Failed", description: err.message, variant: "destructive" });
    } finally {
      setIsGranting(false);
    }
  };

  // Re-wrap MY working copy of the envelope key for the other party's new
  // public key (which the invoice response carries), then store it server-side
  // as their permanent copy. All crypto happens in this browser.
  const handleReshare = async () => {
    if (!envelope || !me || !invoice?.counterpartyPublicKeyJwk) return;
    setIsResharing(true);
    try {
      const newWrappedKey = await rewrapKeyForUser(
        envelope.wrappedKey,
        me.id,
        invoice.counterpartyPublicKeyJwk,
      );
      // forPublicKeyJwk pins the wrap to the exact key this page prepared it
      // for - if they reset AGAIN meanwhile, the server refuses (409) instead
      // of storing a wrap they cannot open.
      rewrapMutation.mutate({ invoiceId: id, data: { wrappedKey: newWrappedKey, forPublicKeyJwk: invoice.counterpartyPublicKeyJwk } }, {
        onSuccess: () => {
          toast({ title: 'Envelope re-shared', description: `${otherPartyName} can open this invoice again.` });
          queryClient.invalidateQueries({ queryKey: getGetInvoiceQueryKey(id) });
          queryClient.invalidateQueries({ queryKey: getListInvoiceEventsQueryKey(id) });
          queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
        },
        onError: (err: any) => {
          toast({ title: 'Re-share failed', description: err?.data?.error || 'Could not re-share this envelope.', variant: 'destructive' });
          // A 409 means the situation changed (e.g. they already got access
          // back) - refetch so the panel reflects reality.
          if (err?.status === 409) {
            queryClient.invalidateQueries({ queryKey: getGetInvoiceQueryKey(id) });
          }
        },
      });
    } catch (err: any) {
      toast({ title: 'Re-share failed', description: err?.message || 'Could not re-wrap the key in this browser.', variant: 'destructive' });
    } finally {
      setIsResharing(false);
    }
  };

  const handleRevoke = (grantId: string) => {
    revokeGrantMutation.mutate({ invoiceId: id, grantId: grantId }, {
      onSuccess: () => {
        toast({ title: "Access Revoked", description: "The grant has been revoked." });
        queryClient.invalidateQueries({ queryKey: getListGrantsQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getListInvoiceEventsQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      }
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied", description: "Copied to clipboard." });
  };

  if (isLoadingInvoice) {
    return <div className="p-8 space-y-6"><Skeleton className="h-10 w-64" /><Skeleton className="h-64 w-full" /></div>;
  }

  if (!invoice) {
    // Also what a revoked or expired grantee sees: for them the invoice no
    // longer exists at all (the API answers 404 so access can't be probed).
    return <div className="p-8 text-center text-muted-foreground" data-testid="text-invoice-not-found">Invoice not found.</div>;
  }

  // An anchored invoice's copy embeds real chain pointers (tx, chain id,
  // explorer). They travel with the invoice itself, so the download only
  // waits when the anchor transaction hash has not arrived yet.
  const downloadBlockedByChain = invoice.anchorStatus === 'anchored' && !invoice.anchorTxHash;

  const paid = invoice.status === 'paid';
  const amount = formatUsdc(invoice.amountUsdc);
  const anchored = invoice.anchorStatus === 'anchored';
  const chainReady = !invoiceChain || (invoiceChain.rpcConnected && !!invoiceChain.contractAddress);

  return (
    <div className="font-plex space-y-6 max-w-[1060px] mx-auto w-full pb-20 relative z-10 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <VaultBackground />
      <div className="flex items-center gap-4">
        <Link href="/dashboard" className="inline-flex items-center text-sm text-[var(--v-muted)] hover:text-[var(--v-ink)] transition-colors">
          <ArrowLeft className="mr-2 h-4 w-4" /> Back
        </Link>
      </div>

      {/* One-time key-backup reminder, for people who read invoices here
          without ever visiting the dashboard. Shares its "done/dismissed"
          memory with the dashboard banner. */}
      <BackupReminderBanner placement="invoice" />

      {/* Two columns on desktop. On phones the wrappers dissolve (contents) and
          `order` keeps the flow: invoice, pay, opened details, then history. */}
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_410px] lg:items-start">
        <div className="contents min-w-0 lg:block lg:space-y-6">
        {/* ── Invoice card ─────────────────────────────────────────── */}
        <section className="vault-card order-1 p-6 sm:p-9" aria-labelledby="invoice-heading">
          <div className="flex items-start justify-between gap-4">
            <h1 id="invoice-heading" className="vault-eyebrow leading-relaxed">
              Invoice {invoice.invoiceNumber}
              <span className="hidden sm:inline"> · {byLink ? 'sent by link' : `billed to ${invoice.clientName}`}</span>
            </h1>
            <span
              className={statusPillClass(paid)}
              data-testid="badge-invoice-status"
            >
              {paid ? 'Paid' : 'Awaiting Payment'}
            </span>
          </div>

          <p className="mt-3 font-serif text-[30px] sm:text-[34px] font-semibold leading-[1.12] tracking-[-0.01em]">
            {invoice.freelancerName}
            <span className="block vault-accent">
              {paid ? 'has been paid.' : 'requests a payment.'}
            </span>
          </p>

          <div className="mt-6 flex flex-wrap items-baseline gap-x-3">
            <span className="vault-amount font-serif text-[52px] sm:text-[76px] font-light leading-[1.05] tracking-[-0.03em]" data-testid="text-invoice-amount">
              {amount}
            </span>
            <span className="font-plexmono text-lg tracking-[0.08em] text-[var(--v-muted)]">USDC</span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--v-muted)]">
            {invoice.dueDate && (
              <span>
                Due <b className="font-medium text-[var(--v-ink2)]">{format(new Date(invoice.dueDate), 'd MMM yyyy')}</b> ·
              </span>
            )}
            <span>issued {format(new Date(invoice.createdAt), 'd MMM yyyy')}</span>
            <span>·</span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs vault-soft ${live ? 'text-[var(--v-ok)]' : 'text-[var(--v-muted)]'}`}
              data-testid="badge-invoice-network"
            >
              {live ? <Globe className="h-3 w-3" /> : <FlaskConical className="h-3 w-3" />}
              {invoice.networkName}
            </span>
          </div>

          {/* Sealed details: the one place to open (or regain) the envelope */}
          <div className="vault-sealed mt-7 flex flex-wrap items-center gap-4 rounded-2xl p-4 sm:flex-nowrap" data-testid="panel-sealed-details">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--v-line)] bg-[var(--v-card)] text-[var(--v-icon)]">
              {document ? <Unlock className="h-[18px] w-[18px]" /> : <Lock className="h-[18px] w-[18px]" />}
            </div>
            <div className="min-w-[13rem] flex-1 text-sm">
              {document ? (
                <>
                  <p className="text-[var(--v-ink2)]">Details unlocked in this browser</p>
                  <p className="mt-0.5 text-[12.5px] text-[var(--v-muted)]">Decrypted here with your key. Shown below.</p>
                </>
              ) : myCopyLocked ? (
                <>
                  <p className="text-[var(--v-ink2)]">Sealed for a key you no longer have</p>
                  <p className="mt-0.5 text-[12.5px] text-[var(--v-muted)]">
                    {byLink ? 'The link you sent still opens it. Details below.' : `Ask ${otherPartyName} to re-share it. Details below.`}
                  </p>
                </>
              ) : envelopeError ? (
                <>
                  <p className="text-[var(--v-ink2)]">You can't open the sealed details</p>
                  <p className="mt-0.5 text-[12.5px] text-[var(--v-muted)]">The owner must grant you access first. Payment is not affected.</p>
                </>
              ) : keyStatus === 'needs-restore' ? (
                <>
                  <p className="text-[var(--v-ink2)]">Your envelope key isn't in this browser</p>
                  <p className="mt-0.5 text-[12.5px] text-[var(--v-muted)]">
                    Back it up where you first signed in (Dashboard → Envelope Key), then restore it here.
                  </p>
                </>
              ) : openError ? (
                <>
                  <p className="text-destructive">{openError}</p>
                </>
              ) : (
                <>
                  <p className="text-[var(--v-ink2)]">Line items and notes are sealed</p>
                  <p className="mt-0.5 text-[12.5px] text-[var(--v-muted)]">
                    Only {invoice.freelancerName} and {byLink ? 'people with the link' : invoice.clientName} can open them.
                  </p>
                </>
              )}
            </div>
            {!document && !myCopyLocked && !envelopeError && keyStatus === 'needs-restore' && (
              <button type="button" onClick={() => setRestoreOpen(true)} className={ghostButton} data-testid="button-restore-key-invoice">
                <KeyRound className="mr-1.5 h-4 w-4" /> Restore my key
              </button>
            )}
            {!document && !myCopyLocked && !envelopeError && keyStatus !== 'needs-restore' && envelope && (
              <button
                type="button"
                onClick={handleOpenEnvelope}
                disabled={isOpening || !me}
                className={ghostButton}
                data-testid="button-open-envelope"
              >
                {isOpening ? 'Decrypting…' : openError ? 'Try again' : 'Unlock details'}
              </button>
            )}
          </div>

          {/* Proof steps */}
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            <ProofChip done label="Sealed" detail={shortHash(invoice.fingerprint)} />
            {anchored ? (
              <ProofChip
                done
                label={`Anchored on Arc`}
                detail={invoice.anchorTxHash ? `tx ${shortHash(invoice.anchorTxHash)}` : invoice.networkName}
                href={invoice.anchorTxHash ? `${explorerBaseUrl}/tx/${invoice.anchorTxHash}` : undefined}
                testId="badge-anchor-anchored"
              />
            ) : (
              <ProofChip label="Anchoring on Arc" detail="waiting to confirm" testId="badge-anchor-pending" />
            )}
            {paid ? (
              <ProofChip
                done
                label="Paid"
                detail={invoice.payTxHash ? `tx ${shortHash(invoice.payTxHash)}` : invoice.paidAt ? format(new Date(invoice.paidAt), 'd MMM yyyy') : 'confirmed'}
                href={invoice.payTxHash ? `${explorerBaseUrl}/tx/${invoice.payTxHash}` : undefined}
              />
            ) : (
              <ProofChip label="Paid" detail={isClient ? 'waiting for you' : byLink ? 'not paid yet' : `waiting for ${clientName}`} />
            )}
          </div>
        </section>

        {/* ── Opened details, proof check ──────────────────────────── */}
        <div className="order-3 space-y-6 min-w-0 empty:hidden">
          {myCopyLocked && (
            // Restoring an old backup cannot help here, because the
            // server-side copy for that key is gone. Only a re-share does.
            <section className="vault-card p-8 text-center" data-testid="panel-my-copy-locked">
              <StatusTile icon={<KeyRound className="h-8 w-8 text-[var(--v-warn)]" />} />
              <h2 className="mt-4 font-serif text-xl font-semibold">Sealed for a key you no longer have</h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--v-muted)]">
                {byLink ? (
                  <>
                    This invoice was sealed for your previous key, and a reset can&apos;t bring that key back. You sent it by
                    link, so no other account holds a copy to re-share. If you still have the link, open that to read it.
                    Payment and the onchain record are not affected.
                  </>
                ) : (
                <>
                This envelope was sealed for your previous key, and a reset cannot bring
                that key back. Ask <span className="font-medium text-[var(--v-ink)]">{otherPartyName}</span> to
                open this invoice and press <span className="font-medium text-[var(--v-ink)]">Re-share</span> -
                their copy still works, and the envelope opens here again right after.
                Payment and the onchain record are not affected.
                </>
                )}
              </p>
            </section>
          )}

          {document && (
            <section className="vault-card overflow-hidden" data-testid="panel-document">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--v-line)] px-6 py-4">
                <h2 className="vault-eyebrow">Invoice details</h2>
                <button
                  type="button"
                  onClick={handleDownloadCopy}
                  disabled={downloadBlockedByChain || isPreparingCopy}
                  className={ghostButton}
                  data-testid="button-download-copy"
                >
                  <Download className="mr-1.5 h-4 w-4" />
                  {downloadBlockedByChain
                    ? 'Waiting for anchor details…'
                    : isPreparingCopy
                      ? 'Preparing your copy…'
                      : 'Download a copy'}
                </button>
              </div>
              <div className="p-6 sm:p-8">
                {exportError && (
                  <div className="mb-6 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" data-testid="text-export-error">
                    {exportError}
                  </div>
                )}
                {copyNotice ? (
                  <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-[var(--v-ink2)]" role="status" data-testid="text-copy-without-payment">
                    Your copy was saved without the payment. {copyNotice}
                  </div>
                ) : copyCarriesPayment && (
                  <p className="mb-6 text-[13px] leading-relaxed text-[var(--v-muted)]" data-testid="text-copy-carries-payment">
                    The copy you download also holds this payment, so you can still pay if Envelo is offline.
                  </p>
                )}
                <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="font-serif text-2xl font-semibold">{document.title}</p>
                    <p className="mt-1 font-plexmono text-xs text-[var(--v-muted)]">{document.invoiceNumber}</p>
                  </div>
                  <div className="text-right text-sm">
                    <p className="font-medium">{document.freelancerName}</p>
                    <p className="text-[var(--v-muted)]">To: {document.clientName}</p>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-[var(--v-line)]">
                  <table className="w-full text-sm">
                    <thead className="vault-soft border-0 text-left">
                      <tr className="border-b border-[var(--v-line)]">
                        <th className="px-4 py-3 font-medium text-[var(--v-muted)]">Description</th>
                        <th className="px-4 py-3 text-right font-medium text-[var(--v-muted)]">Qty</th>
                        <th className="px-4 py-3 text-right font-medium text-[var(--v-muted)]">Rate</th>
                        <th className="px-4 py-3 text-right font-medium text-[var(--v-muted)]">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {document.lineItems.map((item, i) => (
                        <tr key={i} className="border-b border-[var(--v-line)] last:border-0">
                          <td className="px-4 py-4 text-[var(--v-ink2)]">{item.description}</td>
                          <td className="px-4 py-4 text-right text-[var(--v-ink2)]">{item.quantity}</td>
                          <td className="px-4 py-4 text-right font-plexmono text-[var(--v-ink2)]">{item.unitPriceUsdc}</td>
                          <td className="px-4 py-4 text-right font-plexmono font-medium">{(item.quantity * parseFloat(item.unitPriceUsdc)).toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-[var(--v-line)]">
                        <td colSpan={3} className="px-4 py-4 text-right font-medium text-[var(--v-muted)]">Total (USDC)</td>
                        <td className="px-4 py-4 text-right font-plexmono text-lg font-semibold">{document.amountUsdc}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {document.notes && (
                  <div className="vault-soft mt-6 rounded-xl p-5">
                    <p className="vault-eyebrow mb-2">Notes</p>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--v-ink2)]">{document.notes}</p>
                  </div>
                )}

                <div className="mt-6 flex flex-col justify-between gap-3 border-t border-[var(--v-line)] pt-5 text-xs text-[var(--v-muted)] sm:flex-row">
                  <div>Issue date: {format(new Date(document.issueDate), 'PP')}</div>
                  {document.dueDate && <div>Due date: {format(new Date(document.dueDate), 'PP')}</div>}
                  <div className="font-plexmono">Nonce: {document.nonce.substring(0, 8)}…</div>
                </div>
              </div>
            </section>
          )}

          {/* Verification - for anyone who opened it */}
          {document && (
            <section className="vault-card p-6">
              <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
                <ShieldCheck className="h-5 w-5 text-[var(--v-icon)]" /> Check it against the Arc record
              </h2>
              <div className="vault-soft mt-4 flex items-center justify-between rounded-xl p-3 font-plexmono text-xs">
                <div className="mr-4 truncate text-[var(--v-muted)]">
                  <span className="font-semibold text-[var(--v-ink)]">Record: </span>
                  <span data-testid="text-fingerprint">{invoice.fingerprint}</span>
                </div>
                <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => copyToClipboard(invoice.fingerprint)} aria-label="Copy fingerprint">
                  <Copy className="h-3 w-3" />
                </Button>
              </div>

              <button
                type="button"
                onClick={handleVerify}
                disabled={isVerifying}
                className="vault-cta mt-4 w-full rounded-2xl py-3 text-sm font-semibold"
                data-testid="button-verify"
              >
                {isVerifying ? 'Computing hash…' : 'Verify content matches record'}
              </button>

              {verificationResult && (
                <div
                  className={`mt-4 rounded-xl border p-4 ${verificationResult.matchesRecord ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-red-500/30 bg-red-500/10'}`}
                  data-testid={verificationResult.matchesRecord ? 'verify-result-match' : 'verify-result-mismatch'}
                >
                  <div className="flex items-start gap-3">
                    {verificationResult.matchesRecord ? (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--v-ok)]" />
                    ) : (
                      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                    )}
                    <div>
                      <p className="font-medium">{verificationResult.summary}</p>
                      <p className="mt-1 break-all font-plexmono text-xs text-[var(--v-muted)]">
                        Computed: {verificationResult.computedFingerprint.substring(0, 16)}…
                      </p>
                      <p
                        className={`mt-1 text-xs ${verificationResult.matchesOnchain === false ? 'font-medium text-destructive' : 'text-[var(--v-muted)]'}`}
                        data-testid={
                          verificationResult.matchesOnchain === true
                            ? 'verify-onchain-match'
                            : verificationResult.matchesOnchain === false
                              ? 'verify-onchain-mismatch'
                              : 'verify-onchain-unavailable'
                        }
                      >
                        {verificationResult.matchesOnchain === true
                          ? 'Onchain copy checked: it matches.'
                          : verificationResult.matchesOnchain === false
                            ? 'Onchain copy does NOT match.'
                            : 'Onchain copy could not be checked right now.'}
                      </p>
                      {verificationResult.anchorTxHash && (
                        <a
                          href={`${explorerBaseUrl}/tx/${verificationResult.anchorTxHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-block text-xs text-[var(--v-icon)] hover:underline"
                        >
                          View anchor transaction on the Arc explorer
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
        </div>

        <div className="contents min-w-0 lg:block lg:space-y-6">
        {/* ── Right column: pay / status ───────────────────────────── */}
        <div className="order-2 space-y-6 empty:hidden">
          {isClient && invoice.status === 'awaiting_payment' && !anchored && (
            <section className="vault-card p-7" data-testid="panel-payment-waiting-for-anchor">
              <StatusTile icon={<Clock className="h-9 w-9" />} />
              <h2 className="mt-4 text-center font-serif text-[22px] font-semibold">Waiting for the Arc anchor</h2>
              <p className="mt-2 text-center text-[13.5px] leading-relaxed text-[var(--v-muted)]">
                The sender&apos;s approved transaction is still anchoring this invoice on Arc.
                Payment unlocks automatically after the real transaction confirms.
              </p>
            </section>
          )}

          {isClient && invoice.status === 'awaiting_payment' && anchored && (
            <>
              <section className="vault-card vault-pay p-6 sm:p-7" aria-labelledby="pay-heading">
                <div className="vault-tabs grid grid-cols-3 gap-1.5 rounded-2xl p-1.5 text-[13px] font-medium" role="list" aria-label="Payment methods">
                  <MethodTab active={payMethod === 'wallet'} onClick={() => setPayMethod('wallet')} testId="tab-pay-wallet">
                    {live ? 'Wallet' : 'Test wallet'}
                  </MethodTab>
                  <SoonTab label="Passkey" />
                  {bridgeAvailable ? (
                    <MethodTab active={payMethod === 'base'} onClick={() => setPayMethod('base')} testId="tab-pay-other-chain">
                      Other chain
                    </MethodTab>
                  ) : (
                    <SoonTab label="Other chain" />
                  )}
                </div>

                {payMethod === 'base' && bridgeAvailable ? (
                  <PayFromBasePanel
                    invoiceId={id}
                    arcChainId={invoice.chainId}
                    amountUsdc={invoice.amountUsdc}
                    payeeName={invoice.freelancerName}
                    onReadyToPay={() => setPayApprovalOpen(true)}
                  />
                ) : (
                <>
                <div className="mt-6 text-center">
                  <StatusTile icon={<Wallet className="h-9 w-9" />} />
                  <h2 id="pay-heading" className="mt-4 font-serif text-[22px] font-semibold">
                    {live ? 'Pay from your wallet' : 'Pay with test USDC'}
                  </h2>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--v-muted)]" data-testid="text-pay-mode">
                    {live
                      ? `Real USDC on ${invoice.networkName}, paid from your own wallet straight to ${invoice.freelancerName}'s wallet.`
                      : `Paid from your built-in wallet in test USDC on ${invoice.networkName}.`}
                  </p>
                </div>

                <dl className="mt-5 border-t border-[var(--v-line)] pt-2 text-[13.5px]">
                  <Row label={`Pays to ${invoice.freelancerName}`}>
                    <span className="font-plexmono text-[12.5px]">{invoice.payeeAddress ? shortHash(invoice.payeeAddress) : 'their payout wallet'}</span>
                  </Row>
                  <Row label="Network fee">{live ? 'Arc gas, from your wallet' : 'Test gas, from your wallet'}</Row>
                  <div className="mt-1.5 flex justify-between border-t border-[var(--v-line)] pt-3 text-[15px] font-semibold text-[var(--v-ink)]">
                    <dt>You pay</dt>
                    <dd>{amount} USDC</dd>
                  </div>
                </dl>

                {!chainStatusQ.isLoading && invoiceChain && !chainReady && (
                  <div
                    className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-relaxed text-amber-200"
                    data-testid="notice-chain-not-ready"
                  >
                    {invoiceChain.disabledReason ??
                      (!invoiceChain.rpcConnected
                        ? `${invoiceChain.name} cannot be reached right now. Try again in a moment.`
                        : `The registry contract is not configured for ${invoiceChain.name}.`)}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setPayApprovalOpen(true)}
                  disabled={payMutation.isPending}
                  className="vault-cta mt-4 w-full rounded-2xl py-4 text-[15px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  data-testid="button-pay"
                >
                  {payMutation.isPending ? 'Processing…' : `Review & pay ${amount} USDC`}
                </button>

                <p className="mt-3 text-center text-xs leading-relaxed text-[var(--v-muted)]">
                  Goes straight to {invoice.freelancerName}. Envelo never holds it.
                  <br />
                  {live ? (
                    <b className="font-medium text-[var(--v-warn)]">Onchain payments can&apos;t be undone.</b>
                  ) : (
                    <span>Test USDC has no real-world value.</span>
                  )}
                </p>

                {payMutation.isError && (
                  <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" data-testid="text-pay-error">
                    <p className="mb-1 font-medium">{(payMutation.error as any)?.status === 409 ? 'Payment needs another review' : 'Payment failed'}</p>
                    <p>{(payMutation.error as any)?.data?.error || 'Could not process payment. Please try again.'}</p>
                  </div>
                )}
                </>
                )}
              </section>
              <PayApprovalDialog
                open={payApprovalOpen}
                onOpenChange={setPayApprovalOpen}
                invoiceId={id}
                onConfirm={handlePay}
                confirmPending={payMutation.isPending}
                onExternalPaid={(result) => {
                  setPayApprovalOpen(false);
                  forgetBridge(id);
                  toast({ title: 'Payment Complete', description: result.message });
                  refreshAfterPayment();
                }}
              />
            </>
          )}

          {paid && (
            <section className="vault-card p-7 text-center" data-testid="panel-paid">
              <StatusTile icon={<CheckCircle2 className="h-9 w-9 text-[var(--v-ok)]" />} />
              <h2 className="mt-4 font-serif text-[22px] font-semibold">Paid in full</h2>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--v-muted)]">
                {amount} USDC reached {invoice.freelancerName}
                {invoice.paidAt ? ` on ${format(new Date(invoice.paidAt), 'd MMM yyyy')}` : ''}.
              </p>
              {invoice.payTxHash && (
                <a
                  href={`${explorerBaseUrl}/tx/${invoice.payTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${ghostButton} mt-5`}
                >
                  View payment on the explorer
                </a>
              )}
            </section>
          )}

          {!paid && !isClient && (
            <section className="vault-card p-7 text-center" data-testid="panel-awaiting-client">
              <StatusTile icon={<Clock className="h-9 w-9" />} />
              <h2 className="mt-4 font-serif text-[22px] font-semibold [overflow-wrap:anywhere]">Waiting for {clientName}</h2>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--v-muted)]">
                {linkOpened
                  ? "The link was opened. It isn't paid yet."
                  : live
                  ? `They pay ${amount} USDC from their own wallet straight to ${isOwner ? 'yours' : `${invoice.freelancerName}'s`}. It shows here once it confirms on Arc.`
                  : `They pay ${amount} test USDC from their built-in wallet. It shows here once it confirms.`}
              </p>
            </section>
          )}

          {byLink && isOwner && me && (
            <EnveloLinkCard
              invoiceId={id}
              userId={me.id}
              wrappedKey={envelope?.wrappedKey}
              keyReady={keyStatus === 'ready' && !myCopyLocked}
            />
          )}

          {/* Re-share panel - shown to the party whose copy still works when
              the other party reset their key. One click: re-wrap in THIS
              browser for their new key, store it as their permanent copy. */}
          {counterpartyNeedsRekey && (
            <section className="vault-card p-6" data-testid="panel-reshare">
              <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
                <KeyRound className="h-5 w-5 text-[var(--v-warn)]" /> Re-share needed
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--v-muted)]">
                {otherPartyName} reset their envelope key, so their copy of this invoice
                no longer opens. Your copy still works - re-sharing wraps the envelope
                key for their new key, right in your browser. The contents never leave it.
              </p>
              {envelope && keyStatus === 'ready' ? (
                <button
                  type="button"
                  onClick={handleReshare}
                  disabled={isResharing || rewrapMutation.isPending}
                  className="vault-cta mt-4 inline-flex w-full items-center justify-center rounded-2xl py-3 text-sm font-semibold"
                  data-testid="button-reshare"
                >
                  <KeyRound className="mr-2 h-4 w-4" />
                  {isResharing || rewrapMutation.isPending ? 'Re-sharing…' : `Re-share with ${otherPartyName}`}
                </button>
              ) : (
                <p className="mt-3 text-sm text-[var(--v-muted)]" data-testid="text-reshare-needs-key">
                  To re-share, this browser first needs your own envelope key. Restore
                  it (or open the envelope once), then come back here.
                </p>
              )}
            </section>
          )}
        </div>

        <div className="order-4 space-y-6 min-w-0 empty:hidden">
          {/* Access Grants Panel - owner only */}
          {isOwner && (
            <section className="vault-card p-6">
              <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
                <Key className="h-5 w-5 text-[var(--v-icon)]" /> Access control
              </h2>
              <p className="mt-1.5 text-sm text-[var(--v-muted)]">
                Grant someone temporary access to open this envelope, e.g. an accountant.
              </p>
              <div className="mt-5 space-y-5">
                {!document ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-[var(--v-warn)]">
                    You must open the envelope yourself first before you can wrap a key for someone else.
                  </div>
                ) : granteeCandidates.length === 0 ? (
                  <div className="vault-soft rounded-xl p-3 text-sm text-[var(--v-muted)]">
                    No one available to share with. Grantees must have a registered account here.
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Select value={selectedGrantee} onValueChange={setSelectedGrantee}>
                      <SelectTrigger className="flex-1" data-testid="select-grantee">
                        <SelectValue placeholder="Select a person" />
                      </SelectTrigger>
                      <SelectContent>
                        {granteeCandidates.map(u => (
                          <SelectItem key={u.id} value={u.id}>{u.displayName}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button onClick={handleGrantAccess} disabled={!selectedGrantee || isGranting || createGrantMutation.isPending} data-testid="button-grant-access">
                      Grant
                    </Button>
                  </div>
                )}

                <div className="space-y-3">
                  <h3 className="vault-eyebrow">Active grants</h3>
                  {activeGrants.length === 0 ? (
                    <p className="text-sm text-[var(--v-muted)]">No active grants. Revoked and expired grants appear in the audit trail below.</p>
                  ) : (
                    activeGrants.map(grant => (
                      <div key={grant.id} className="vault-soft flex items-center justify-between rounded-xl p-3 text-sm" data-testid={`grant-row-${grant.id}`}>
                        <div>
                          <p className="font-medium">{grant.granteeName}</p>
                          <p className="text-xs text-[var(--v-muted)]">Expires: {format(new Date(grant.expiresAt), 'MMM d, h:mm a')}</p>
                        </div>
                        <Button variant="ghost" size="sm" className="h-8 px-2 text-destructive" onClick={() => handleRevoke(grant.id)} data-testid={`button-revoke-${grant.id}`}>
                          Revoke
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          )}

          {/* Activity Timeline */}
          <section className="vault-card p-6">
            <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
              <Activity className="h-5 w-5 text-[var(--v-icon)]" /> Audit trail
            </h2>
            <div className="mt-5 space-y-4">
              {events?.map((event: InvoiceEvent) => (
                <div key={event.id} className="relative border-l border-[var(--v-line)] pb-4 pl-6 last:border-transparent last:pb-0">
                  <div className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full bg-[var(--v-icon)] ring-4 ring-background" />
                  <p className="mb-0.5 min-w-0 text-sm font-medium leading-relaxed text-[var(--v-ink2)] [overflow-wrap:anywhere]">{event.detail}</p>
                  <p className="font-plexmono text-xs text-[var(--v-muted)]">{format(new Date(event.createdAt), 'MMM d, yyyy h:mm a')}</p>
                  {event.txHash && (
                    <a href={`${explorerBaseUrl}/tx/${event.txHash}`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block max-w-full truncate font-plexmono text-[10px] text-[var(--v-icon)] hover:underline">
                      tx: {event.txHash}
                    </a>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
      </div>

      <RestoreKeyDialog open={restoreOpen} onOpenChange={setRestoreOpen} />
    </div>
  );
}

function ProofChip({
  label,
  detail,
  done = false,
  href,
  testId,
}: {
  label: string;
  detail: string;
  done?: boolean;
  href?: string;
  testId?: string;
}) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[13.5px] font-medium">
        {done ? (
          <span className="h-[7px] w-[7px] rounded-full bg-[var(--v-ok)]" aria-hidden="true" />
        ) : (
          <span className="h-[7px] w-[7px] rounded-full border-[1.5px] border-[var(--v-faint)] vault-pending-dot" aria-hidden="true" />
        )}
        {label}
        <span className="sr-only">{done ? '(done)' : '(not yet)'}</span>
      </span>
      <span className="mt-1 block truncate font-plexmono text-[11px] text-[var(--v-muted)]">{detail}</span>
    </>
  );
  const className = `block rounded-2xl px-4 py-3 ${done ? 'vault-soft' : 'vault-pending'}`;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`${className} transition-colors hover:border-[var(--v-line2)]`} data-testid={testId}>
      {body}
    </a>
  ) : (
    <div className={className} data-testid={testId}>
      {body}
    </div>
  );
}

function MethodTab({
  active,
  onClick,
  testId,
  children,
}: {
  active: boolean;
  onClick: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="listitem"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      data-testid={testId}
      className={`flex items-center justify-center whitespace-nowrap rounded-xl px-2 py-2.5 text-center transition ${
        active ? 'vault-cta' : 'text-[var(--v-muted)] hover:text-[var(--v-ink)]'
      }`}
    >
      {children}
    </button>
  );
}

function SoonTab({ label }: { label: string }) {
  return (
    <span
      role="listitem"
      aria-disabled="true"
      title="Coming soon"
      className="flex cursor-default flex-col items-center justify-center gap-0.5 whitespace-nowrap min-[420px]:flex-row min-[420px]:gap-1.5 rounded-xl px-1.5 py-2.5 text-center text-[var(--v-muted)]"
    >
      {label}
      <span className="rounded-full border border-[var(--v-line)] px-1.5 py-[1px] font-plexmono text-[8.5px] uppercase tracking-[0.12em]">
        Soon
      </span>
    </span>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-[var(--v-muted)]">
      <dt>{label}</dt>
      <dd className="text-right text-[var(--v-ink2)]">{children}</dd>
    </div>
  );
}

function StatusTile({ icon }: { icon: ReactNode }) {
  return (
    <div className="vault-status-tile mx-auto flex h-[84px] w-[84px] items-center justify-center rounded-[26px] text-[var(--v-icon)]">
      {icon}
    </div>
  );
}

export default InvoiceDetail;
