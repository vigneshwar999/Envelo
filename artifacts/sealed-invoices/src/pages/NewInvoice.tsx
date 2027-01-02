import { useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useMe } from '@/context/UserContext';
import {
  useCreateInvite,
  useCreateInvoice,
  useCreateLinkInvoice,
  useGetChainStatus,
  useLookupUser,
  getListInvoicesQueryKey,
  getGetDashboardSummaryQueryKey,
  getListMyInvitesQueryKey,
  type InvoiceInputNetwork,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { sealInvoice, sealInvoiceForInvite, sealInvoiceForLink, getStoredPublicKeyJwk } from '@/lib/crypto';
import { inviteLink } from '@/lib/inviteLinks';
import { payLink } from '@/lib/invoiceLink';
import { LinkReady, PinRow, type ReadyLink } from '@/components/invoices/EnveloLink';
import { InviteLinkCard } from '@/components/invoices/InviteLinkCard';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { useToast } from '@/hooks/use-toast';
import { AlertCircle, ArrowLeft, CheckCircle2, FlaskConical, Globe, Link2, Lock, Loader2, Mail, Search, X } from 'lucide-react';
import { AnchorApprovalDialog } from '@/components/invoices/AnchorApprovalDialog';
import { Link } from 'wouter';
import { useTestnetVisibility } from '@/lib/testnetVisibility';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { useThemedScreen } from '@/lib/theme';
import { formatUsdc, shortHash } from '@/lib/vaultFormat';
import { ctaButton, fieldClass, ghostButton, labelClass } from '@/lib/vaultStyles';

const invoiceSchema = z.object({
  clientId: z.string().min(1, "Client is required"),
  clientName: z.string(),
  title: z.string().min(1, "Title is required"),
  invoiceNumber: z.string().min(1, "Invoice number is required"),
  description: z.string().min(1, "Description is required"),
  amountUsdc: z.string().regex(/^\d+(\.\d{1,2})?$/, "Must be a valid decimal amount (e.g. 1500.00)"),
  notes: z.string().optional(),
});

// By link there is no account to look up, only a name for the invoice itself.
const linkInvoiceSchema = invoiceSchema.extend({
  clientId: z.string(),
  clientName: z.string().trim().min(1, "Client name is required").max(80, "Keep it under 80 characters"),
});

type InvoiceFormValues = z.infer<typeof invoiceSchema>;

/** The client the lookup resolved - the DirectoryUser entry the server returned. */
type ResolvedClient = {
  id: string;
  displayName: string;
  hasEncryptionKey: boolean;
  publicKeyJwk?: string | null;
};

const ADDRESS_SHAPE = /^0x[0-9a-fA-F]{40}$/;
/** Stands in for a client id while the client is an invite (no account yet). */
const INVITE_CLIENT = 'invite';

export function NewInvoice() {
  const { me } = useMe();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [isSealing, setIsSealing] = useState(false);
  // Ref, not state: a double-click on the approval sheet's Confirm fires
  // twice before React re-renders, and two seals would mean two invoices.
  const sealingRef = useRef(false);
  // Seal/create failures render inline, not as a toast: toasts auto-dismiss
  // in ~5s, and "your invoice was NOT created" is a must-see answer.
  const [sealError, setSealError] = useState<string | null>(null);
  const createInvoiceMutation = useCreateInvoice();
  const queryClient = useQueryClient();
  useThemedScreen();

  // The client field: type an email or wallet address, press Find. Only a
  // resolved account with an envelope key can be sealed for - the lookup
  // note explains every other outcome honestly.
  const [clientQuery, setClientQuery] = useState('');
  const [resolvedClient, setResolvedClient] = useState<ResolvedClient | null>(null);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const lookupMutation = useLookupUser();
  // Set when the client has no account: the invoice is sealed as an invite
  // and opened by them later through a link. offerInvite holds the email the
  // lookup could not find, so the note can offer it.
  const [inviteEmail, setInviteEmail] = useState<string | null>(null);
  const [offerInvite, setOfferInvite] = useState<string | null>(null);
  const [sentInvite, setSentInvite] = useState<{ link: string; email: string } | null>(null);
  const createInviteMutation = useCreateInvite();

  // Seal & Send first opens a wallet-style approval sheet; sealing only
  // starts when the user confirms there. The validated values wait here.
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [pendingValues, setPendingValues] = useState<InvoiceFormValues | null>(null);

  // Which Arc network the invoice lives on, forever. The sandbox (Arc
  // Testnet) is always there; live (Arc Mainnet) appears only when the
  // server says it is switched on, and the server re-checks on submit.
  const chainStatus = useGetChainStatus();
  const mainnetEnabled = chainStatus.data?.mainnetEnabled === true;
  const liveChain = chainStatus.data?.chains.find((c) => c.key === 'mainnet');
  const [network, setNetwork] = useState<InvoiceInputNetwork>('mainnet');
  // With testnet hidden there is no picker, so every invoice is mainnet.
  const { showTestnet } = useTestnetVisibility();
  const liveSelected = mainnetEnabled && (network === 'mainnet' || !showTestnet);
  const payoutMissing = liveSelected && !me?.payoutAddress;

  // Link first. A link needs Arc Mainnet: testnet invoices are paid from the
  // wallet inside an Envelo account, and a client with a link has none.
  const [sendWith, setSendWith] = useState<'link' | 'email'>('link');
  const linkPossible = !chainStatus.data || liveSelected;
  const byLink = sendWith === 'link' && linkPossible;
  const [pin, setPin] = useState<string | null>(null);
  const [readyLink, setReadyLink] = useState<ReadyLink | null>(null);
  const createLinkMutation = useCreateLinkInvoice();

  const form = useForm<InvoiceFormValues>({
    resolver: zodResolver(byLink ? linkInvoiceSchema : invoiceSchema),
    defaultValues: {
      invoiceNumber: `INV-${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`,
      clientId: '',
      clientName: '',
      title: 'Consulting Services',
      description: 'Web development services',
      amountUsdc: '1500.00',
      notes: 'Thank you for your business.',
    },
  });

  const runLookup = () => {
    const q = clientQuery.trim();
    setLookupNote(null);
    setOfferInvite(null);
    if (!q) return;
    const looksLikeAddress = ADDRESS_SHAPE.test(q);
    if (!looksLikeAddress && !q.includes('@')) {
      setLookupNote('Enter a full email address (name@example.com) or a 0x wallet address.');
      return;
    }
    lookupMutation.mutate(
      { data: { query: q } },
      {
        onSuccess: (result) => {
          if (!result.found || !result.user) {
            if (looksLikeAddress) {
              setLookupNote(
                'No account with that wallet address yet. Look your client up by email instead, and you can invite them.',
              );
              return;
            }
            // Shown as one full-width row under the client field (see below), not as a note.
            setOfferInvite(q.toLowerCase());
            return;
          }
          if (result.user.id === me?.id) {
            setLookupNote("That's your own account - an invoice needs someone else as the client.");
            return;
          }
          if (!result.user.hasEncryptionKey || !result.user.publicKeyJwk) {
            setLookupNote(
              `${result.user.displayName} has an account but hasn't finished setting up - ` +
                'their envelope key is missing. Ask them to sign in once, then look them up again.',
            );
            return;
          }
          setResolvedClient(result.user);
          form.setValue('clientId', result.user.id, { shouldValidate: true });
        },
        onError: (err: any) => {
          setLookupNote(err?.data?.error || 'Lookup failed. Try again.');
        },
      },
    );
  };

  const startInvite = () => {
    if (!offerInvite) return;
    setInviteEmail(offerInvite);
    setOfferInvite(null);
    setLookupNote(null);
    form.setValue('clientId', INVITE_CLIENT, { shouldValidate: true });
  };

  const pickSendWith = (way: 'link' | 'email') => {
    setSendWith(way);
    setSealError(null);
    form.clearErrors();
  };

  const clearClient = () => {
    setResolvedClient(null);
    setInviteEmail(null);
    setOfferInvite(null);
    setClientQuery('');
    setLookupNote(null);
    form.setValue('clientId', '', { shouldValidate: false });
  };

  // Runs after zod validation passes: hold the values and ask for approval.
  const requestApproval = (data: InvoiceFormValues) => {
    setSealError(null);
    if (byLink) {
      setPendingValues(data);
      setApprovalOpen(true);
      return;
    }
    if (inviteEmail && data.clientId === INVITE_CLIENT) {
      // Nothing is written to Arc now (the anchor happens when they open
      // the link), so there is no transaction to approve yet.
      void sealAndCreate(data);
      return;
    }
    if (!resolvedClient || resolvedClient.id !== data.clientId) {
      setSealError('Look up your client first - enter their email or wallet address and press Find.');
      return;
    }
    setPendingValues(data);
    setApprovalOpen(true);
  };

  const sealAndCreate = async (data: InvoiceFormValues) => {
    if (!me) return;
    if (sealingRef.current) return;
    sealingRef.current = true;

    setIsSealing(true);
    setSealError(null);
    if (byLink) {
      try {
        await sealAsLink(data);
      } catch (err: any) {
        setSealError(err?.data?.error || err?.message || 'The link could not be made.');
        sealingRef.current = false;
      } finally {
        setIsSealing(false);
      }
      return;
    }
    if (inviteEmail && data.clientId === INVITE_CLIENT) {
      try {
        await sealAsInvite(data, inviteEmail);
      } catch (err: any) {
        setSealError(err?.data?.error || err?.message || 'Failed to create the invite.');
        sealingRef.current = false;
      } finally {
        setIsSealing(false);
      }
      return;
    }
    try {
      const client = resolvedClient;
      if (!client || !client.publicKeyJwk || client.id !== data.clientId) {
        throw new Error('Look up your client first - enter their email or wallet address and press Find.');
      }

      const ownJwk = getStoredPublicKeyJwk(me.id);
      if (!ownJwk) {
        throw new Error("This browser doesn't hold your encryption key. Sign out and back in to set it up.");
      }

      // Prepare the document
      const document = {
        invoiceNumber: data.invoiceNumber,
        title: data.title,
        freelancerName: me.displayName,
        clientName: client.displayName,
        lineItems: [
          { description: data.description, quantity: 1, unitPriceUsdc: data.amountUsdc }
        ],
        notes: data.notes || '',
        issueDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        amountUsdc: data.amountUsdc,
      };

      // Seal the invoice (browser side only)
      const sealed = await sealInvoice(document, [
        { userId: me.id, publicKeyJwk: ownJwk },
        { userId: client.id, publicKeyJwk: client.publicKeyJwk },
      ]);

      // Upload the ciphertext and keys to the server
      createInvoiceMutation.mutate({
        data: {
          clientId: client.id,
          invoiceNumber: data.invoiceNumber,
          amountUsdc: data.amountUsdc,
          dueDate: document.dueDate,
          fingerprint: sealed.fingerprint,
          ciphertext: sealed.ciphertext,
          wrappedKeys: sealed.wrappedKeys,
          network: liveSelected ? 'mainnet' : 'testnet',
          // Echo the exact keys the two copies were wrapped for. If either
          // key changed since this page loaded (a rotation or reset in
          // another tab), the server refuses instead of storing a copy
          // nobody could ever open - the error below tells us to reload.
          creatorPublicKeyJwk: ownJwk,
          clientPublicKeyJwk: client.publicKeyJwk,
        }
      }, {
        onSuccess: (result) => {
          toast({
            title: "Invoice Sealed",
            description: "Your invoice was securely encrypted and created.",
          });
          queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
          setLocation(`/invoices/${result.id}`);
        },
        onError: (err: any) => {
          setSealError(err?.data?.error || "Failed to create invoice.");
        }
      });
    } catch (err: any) {
      setSealError(err.message);
      sealingRef.current = false; // failed - allow a retry
    } finally {
      setIsSealing(false);
    }
  };

  // No account yet: seal for yourself plus a claim copy whose key goes only
  // into the link. The invoice itself is created when they open the link.
  const sealAsInvite = async (data: InvoiceFormValues, email: string) => {
    if (!me) return;
    const ownJwk = getStoredPublicKeyJwk(me.id);
    if (!ownJwk) {
      throw new Error("This browser doesn't hold your encryption key. Sign out and back in to set it up.");
    }
    const document = {
      invoiceNumber: data.invoiceNumber,
      title: data.title,
      freelancerName: me.displayName,
      clientName: email,
      lineItems: [{ description: data.description, quantity: 1, unitPriceUsdc: data.amountUsdc }],
      notes: data.notes || '',
      issueDate: new Date().toISOString(),
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      amountUsdc: data.amountUsdc,
    };
    const sealed = await sealInvoiceForInvite(document, { userId: me.id, publicKeyJwk: ownJwk });
    const invite = await createInviteMutation.mutateAsync({
      data: {
        email,
        invoiceNumber: data.invoiceNumber,
        amountUsdc: data.amountUsdc,
        dueDate: document.dueDate,
        fingerprint: sealed.fingerprint,
        ciphertext: sealed.ciphertext,
        senderWrappedKey: sealed.wrappedKeys[0]!.wrappedKey,
        senderPublicKeyJwk: ownJwk,
        claimWrappedKey: sealed.claimWrappedKey,
        network: liveSelected ? 'mainnet' : 'testnet',
      },
    });
    queryClient.invalidateQueries({ queryKey: getListMyInvitesQueryKey() });
    setSentInvite({ link: inviteLink(invite.id, sealed.claimKey), email });
  };

  // By link: sealed for yourself and for whoever holds the link. The link key
  // is made here and goes into the link only, and the invoice is recorded on
  // Arc straight away.
  const sealAsLink = async (data: InvoiceFormValues) => {
    if (!me) return;
    const ownJwk = getStoredPublicKeyJwk(me.id);
    if (!ownJwk) {
      throw new Error("This browser doesn't hold your encryption key. Sign out and back in to set it up.");
    }
    const clientName = data.clientName.trim();
    const document = {
      invoiceNumber: data.invoiceNumber,
      title: data.title,
      freelancerName: me.displayName,
      clientName,
      lineItems: [{ description: data.description, quantity: 1, unitPriceUsdc: data.amountUsdc }],
      notes: data.notes || '',
      issueDate: new Date().toISOString(),
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      amountUsdc: data.amountUsdc,
    };
    const sealed = await sealInvoiceForLink(document, { userId: me.id, publicKeyJwk: ownJwk });
    const { invoice, link } = await createLinkMutation.mutateAsync({
      data: {
        invoiceNumber: data.invoiceNumber,
        amountUsdc: data.amountUsdc,
        dueDate: document.dueDate,
        fingerprint: sealed.fingerprint,
        ciphertext: sealed.ciphertext,
        senderWrappedKey: sealed.wrappedKeys[0]!.wrappedKey,
        senderPublicKeyJwk: ownJwk,
        linkWrappedKey: sealed.linkWrappedKey,
        ownerLinkKey: sealed.ownerLinkKey,
        pin,
      },
    });
    queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
    setReadyLink({
      invoiceId: invoice.id,
      link: payLink(link.id, sealed.linkKey),
      pin,
      clientName,
      anchored: invoice.anchorStatus === 'anchored',
    });
    window.scrollTo({ top: 0 });
  };

  const values = form.watch();
  const amountPreview = /^\d+(\.\d{1,2})?$/.test(values.amountUsdc ?? '') ? formatUsdc(values.amountUsdc) : '0.00';
  const clientLabel = byLink
    ? values.clientName?.trim() || 'your client'
    : (resolvedClient?.displayName ?? inviteEmail ?? 'your client');
  const busy =
    isSealing || createInvoiceMutation.isPending || createInviteMutation.isPending || createLinkMutation.isPending;

  if (readyLink) {
    return (
      <div className="relative z-10 mx-auto w-full max-w-[560px] pb-20 font-plex animate-in fade-in slide-in-from-bottom-4 duration-700">
        <VaultBackground />
        <LinkReady ready={readyLink} />
      </div>
    );
  }

  if (sentInvite) {
    return (
      <div className="relative z-10 mx-auto w-full max-w-[620px] space-y-6 pb-20 font-plex animate-in fade-in slide-in-from-bottom-4 duration-700">
        <VaultBackground />
        <InviteLinkCard link={sentInvite.link} email={sentInvite.email} fresh />
        <Link href="/dashboard" className={`${ghostButton} h-11 w-full`} data-testid="button-invite-done">
          Done
        </Link>
      </div>
    );
  }

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1060px] space-y-6 pb-20 font-plex animate-in fade-in slide-in-from-bottom-4 duration-700 lg:space-y-3 lg:pb-0">
      <VaultBackground />
      <Link href="/dashboard" className="inline-flex items-center gap-2 text-sm text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]">
        <ArrowLeft className="h-4 w-4" /> Back to dashboard
      </Link>

      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(requestApproval)}
          className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]"
        >
          {/* ── The form ─────────────────────────────────────────── */}
          {/* Desktop (lg+) is tightened so the whole form and Seal fit one screen at 100% zoom; phones keep the roomier layout. */}
          <section className="vault-card p-6 sm:p-9 lg:p-7" aria-labelledby="new-invoice-heading">
            <p className="vault-eyebrow lg:hidden">New invoice</p>
            <h1 id="new-invoice-heading" className="mt-3 font-serif text-[30px] font-semibold leading-[1.12] tracking-[-0.01em] sm:text-[34px] lg:mt-0 lg:text-[28px]">
              New sealed invoice
              <span className="block vault-accent">{byLink ? 'behind one private link.' : "for your client's eyes only."}</span>
            </h1>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-[var(--v-muted)] lg:hidden">
              The invoice body is encrypted in your browser before it is saved.
            </p>

            <div className="mt-8 space-y-6 lg:mt-5 lg:space-y-4">
              {mainnetEnabled && (
                <div
                  className={`space-y-2.5 ${showTestnet ? '' : 'lg:flex lg:flex-wrap lg:items-center lg:gap-x-4 lg:gap-y-2 lg:space-y-0'}`}
                  data-testid="network-selector"
                >
                  <p className={labelClass}>Network</p>
                  {!showTestnet && (
                    <p className="vault-soft flex items-center gap-2 rounded-xl px-3.5 py-3 text-sm lg:py-2" data-testid="text-network-mainnet-only">
                      <Globe className="h-4 w-4 text-[var(--v-ok)]" /> Arc Mainnet · real USDC
                    </p>
                  )}
                  {showTestnet && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <NetworkOption
                        selected={liveSelected}
                        onSelect={() => setNetwork('mainnet')}
                        icon={<Globe className="h-4 w-4 text-[var(--v-ok)]" />}
                        title="Mainnet"
                        testId="button-network-mainnet"
                      >
                        Arc Mainnet, real USDC. Your client pays from their own wallet straight to your payout wallet.
                      </NetworkOption>
                      <NetworkOption
                        selected={!liveSelected}
                        onSelect={() => setNetwork('testnet')}
                        icon={<FlaskConical className="h-4 w-4 text-[var(--v-icon)]" />}
                        title="Testnet"
                        testId="button-network-testnet"
                      >
                        Arc Testnet, free test USDC. Your built-in wallet pays the anchor fee.
                      </NetworkOption>
                    </div>
                  )}
                  {/* Only the blocking case shows here; the payout wallet itself is named in the preview's step 3. */}
                  {payoutMissing && (
                    <p className="w-full text-xs leading-relaxed text-[var(--v-warn)]" data-testid="text-network-live-note">
                      Mainnet invoices are paid straight to your own wallet, so{' '}
                      <Link href="/wallet" className="underline">
                        link a payout wallet
                      </Link>{' '}
                      before creating one.
                    </p>
                  )}
                </div>
              )}

              {(mainnetEnabled || !chainStatus.data) && (
                <div
                  className="space-y-2.5 lg:flex lg:flex-wrap lg:items-center lg:gap-x-4 lg:gap-y-2 lg:space-y-0"
                  role="group"
                  aria-labelledby="send-with-label"
                >
                  <p id="send-with-label" className={`${labelClass} shrink-0`}>Send with</p>
                  <div className="vault-tabs grid grid-cols-2 gap-1 rounded-xl p-1 text-[13px] font-medium lg:w-[210px] lg:shrink-0">
                    <SendTab active={byLink} disabled={!linkPossible || busy} onSelect={() => pickSendWith('link')} testId="tab-send-link">
                      <Link2 className="h-4 w-4" /> Link
                    </SendTab>
                    <SendTab active={!byLink} disabled={busy} onSelect={() => pickSendWith('email')} testId="tab-send-email">
                      <Mail className="h-4 w-4" /> Email
                    </SendTab>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--v-muted)]" data-testid="text-send-with">
                    {!linkPossible
                      ? 'Links work on Arc Mainnet only.'
                      : byLink
                        ? 'Your client opens it and pays, no account.'
                        : 'Your client opens it in their Envelo account.'}
                  </p>
                </div>
              )}

              <div className="grid gap-5 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="invoiceNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={labelClass}>Invoice Number</FormLabel>
                      <FormControl>
                        <Input {...field} className={`${fieldClass} font-plexmono lg:h-10`} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {byLink ? (
                <FormField
                  key="client-name"
                  control={form.control}
                  name="clientName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={labelClass}>Client Name</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="Who it's for"
                          autoComplete="off"
                          className={`${fieldClass} lg:h-10`}
                          data-testid="input-client-name"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                ) : (
                <FormField
                  key="client-account"
                  control={form.control}
                  name="clientId"
                  render={() => (
                    <FormItem>
                      <FormLabel className={labelClass}>Client</FormLabel>
                      {inviteEmail ? (
                        <div
                          className="flex h-11 items-center justify-between rounded-xl border border-[var(--v-line2)] bg-[var(--v-soft)] px-3.5 lg:h-10"
                          data-testid="text-client-invite"
                        >
                          <span className="flex min-w-0 items-center gap-2 text-sm">
                            <Mail className="h-4 w-4 shrink-0 text-[var(--v-icon)]" />
                            <span className="truncate">
                              Invite · <span className="font-medium">{inviteEmail}</span>
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={clearClient}
                            aria-label="Change client"
                            className="text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : resolvedClient ? (
                        <div
                          className="flex h-11 items-center justify-between rounded-xl border border-[color-mix(in_srgb,var(--v-ok)_40%,transparent)] bg-[color-mix(in_srgb,var(--v-ok)_8%,transparent)] px-3.5 lg:h-10"
                          data-testid="text-client-resolved"
                        >
                          <span className="flex min-w-0 items-center gap-2 text-sm">
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--v-ok)]" />
                            <span className="truncate font-medium">{resolvedClient.displayName}</span>
                          </span>
                          <button
                            type="button"
                            onClick={clearClient}
                            aria-label="Change client"
                            data-testid="button-client-clear"
                            className="text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <FormControl>
                            <Input
                              value={clientQuery}
                              onChange={(e) => setClientQuery(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  runLookup();
                                }
                              }}
                              placeholder="Email or 0x… address"
                              className={`${fieldClass} lg:h-10`}
                              data-testid="input-client-query"
                            />
                          </FormControl>
                          <button
                            type="button"
                            onClick={runLookup}
                            disabled={lookupMutation.isPending}
                            aria-label="Find client"
                            data-testid="button-client-lookup"
                            className={`${ghostButton} h-11 w-11 !px-0 lg:h-10 lg:w-10`}
                          >
                            {lookupMutation.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Search className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      )}
                      {lookupNote && (
                        <p
                          className="text-xs leading-relaxed text-[var(--v-muted)]"
                          data-testid="text-client-lookup-note"
                        >
                          {lookupNote}
                        </p>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />
                )}
              </div>

              {!byLink && offerInvite && !inviteEmail && (
                <div
                  className="vault-soft -mt-2 flex flex-col gap-3 rounded-xl px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between lg:-mt-3 lg:py-2"
                  data-testid="text-client-invite-offer"
                >
                  <p className="text-xs leading-relaxed text-[var(--v-muted)]">
                    No Envelo account for <span className="text-[var(--v-ink)]">{offerInvite}</span> yet. Send them a private link
                    instead; they open it after signing up with this email.
                  </p>
                  <button
                    type="button"
                    onClick={startInvite}
                    className={`${ghostButton} h-9 shrink-0 text-xs lg:h-8`}
                    data-testid="button-client-invite"
                  >
                    <Mail className="h-3.5 w-3.5" /> Invite
                  </button>
                </div>
              )}

              <FormField
                control={form.control}
                name="title"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className={labelClass}>Project / Title</FormLabel>
                    <FormControl>
                      <Input {...field} className={`${fieldClass} lg:h-10`} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_180px]">
                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={labelClass}>Line Item Description</FormLabel>
                      <FormControl>
                        <Input {...field} className={`${fieldClass} lg:h-10`} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="amountUsdc"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={labelClass}>Amount (USDC)</FormLabel>
                      <FormControl>
                        <Input {...field} inputMode="decimal" placeholder="0.00" className={`${fieldClass} text-right font-plexmono lg:h-10`} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className={labelClass}>Notes (Optional)</FormLabel>
                    <FormControl>
                      <Textarea {...field} rows={2} className={`${fieldClass} h-auto min-h-[96px] resize-none py-3 lg:min-h-[60px] lg:py-2`} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </section>

          {/* ── Live preview + send ──────────────────────────────── */}
          <aside className="space-y-6 lg:sticky lg:top-24">
            <section className="vault-card vault-pay p-6 sm:p-7 lg:p-6" aria-labelledby="preview-heading">
              <p id="preview-heading" className="vault-eyebrow">Preview · what {clientLabel} sees</p>
              <p className="mt-4 font-serif text-[24px] font-semibold leading-[1.15] lg:mt-3">
                {me?.displayName ?? 'You'}
                <span className="block vault-accent">requests a payment.</span>
              </p>
              <p className="mt-5 flex items-baseline gap-2 lg:mt-4">
                <span className="vault-amount font-serif text-[44px] font-light leading-none tracking-[-0.03em]" data-testid="text-preview-amount">
                  {amountPreview}
                </span>
                <span className="font-plexmono text-xs tracking-[0.14em] text-[var(--v-muted)]">USDC</span>
              </p>
              <p className="mt-3 truncate text-sm text-[var(--v-muted)]">
                <span className="font-plexmono">{values.invoiceNumber}</span>
                {values.title ? ` · ${values.title}` : ''}
              </p>
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--v-line)] px-2.5 py-1 text-xs text-[var(--v-ink2)]">
                {liveSelected ? <Globe className="h-3 w-3 text-[var(--v-ok)]" /> : <FlaskConical className="h-3 w-3 text-[var(--v-icon)]" />}
                {liveSelected ? (liveChain?.name ?? 'Arc Mainnet') : 'Arc Testnet'}
              </p>

              <ol className="mt-6 space-y-3 border-t border-[var(--v-line)] pt-5 text-sm lg:mt-5 lg:space-y-2.5 lg:pt-4">
                <Step n={1} title="Sealed in this browser">
                  {byLink ? "Anyone with the link can read the details. Envelo can't." : <>Only you and {clientLabel} can open the details.</>}
                </Step>
                {byLink ? (
                  <Step n={2} title="Recorded on Arc">A fingerprint goes onchain now. Envelo pays the fee.</Step>
                ) : inviteEmail ? (
                  <Step n={2} title="Anchored on Arc when they open it">
                    You get a private link to send them. When they sign up and open it, the fingerprint goes onchain.{' '}
                    {liveSelected ? 'Envelo pays the anchor fee.' : 'Your wallet pays the Arc fee then.'}
                  </Step>
                ) : (
                  <Step n={2} title="Anchored on Arc">A fingerprint goes onchain as proof. {liveSelected ? 'Envelo pays the anchor fee.' : 'You approve the Arc fee.'}</Step>
                )}
                <Step n={3} title="Paid wallet to wallet">
                  {byLink ? 'In' : clientLabel === 'your client' ? 'Your client pays in' : `${clientLabel} pays in`} USDC, straight to{' '}
                  {liveSelected && me?.payoutAddress ? (
                    <span className="font-plexmono">{shortHash(me.payoutAddress)}</span>
                  ) : (
                    'you'
                  )}
                  .
                </Step>
              </ol>

              {byLink && (
                <div className="mt-4">
                  <PinRow pin={pin} onChange={setPin} disabled={busy} />
                </div>
              )}

              {sealError && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
                  data-testid="text-seal-error"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{sealError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !me || payoutMissing}
                data-testid="button-seal-send"
                className={`${ctaButton} h-12 w-full text-[15px] ${byLink ? 'mt-3' : 'mt-6 lg:mt-5'}`}
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {byLink ? 'Sealing and recording...' : inviteEmail ? 'Sealing...' : 'Sealing and anchoring...'}
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" /> {byLink || inviteEmail ? 'Seal & make link' : 'Seal & Send'}
                  </>
                )}
              </button>
              <p className="mt-3 text-center text-xs leading-relaxed text-[var(--v-muted)] lg:hidden">
                Only ciphertext and the payment details reach the server.
              </p>
            </section>
          </aside>
        </form>
        <AnchorApprovalDialog
          open={approvalOpen}
          onOpenChange={setApprovalOpen}
          network={liveSelected ? 'mainnet' : 'testnet'}
          onConfirm={() => {
            setApprovalOpen(false);
            if (pendingValues) void sealAndCreate(pendingValues);
          }}
        />
      </Form>
    </div>
  );
}

function SendTab({ active, disabled, onSelect, testId, children }: {
  active: boolean;
  disabled?: boolean;
  onSelect: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={active}
      data-testid={testId}
      className={`flex h-10 items-center justify-center gap-2 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed lg:h-8 ${
        active ? 'vault-cta' : 'text-[var(--v-muted)] hover:text-[var(--v-ink)] disabled:opacity-55'
      }`}
    >
      {children}
    </button>
  );
}

function NetworkOption({ selected, onSelect, icon, title, testId, children }: {
  selected: boolean;
  onSelect: () => void;
  icon: ReactNode;
  title: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`rounded-2xl border p-4 text-left transition-colors ${
        selected
          ? 'border-[var(--v-pay-border)] bg-[var(--v-soft)] shadow-[var(--v-pay-shadow)]'
          : 'border-[var(--v-line)] hover:bg-[var(--v-soft)]'
      }`}
      data-testid={testId}
    >
      <span className="flex items-center justify-between gap-2 text-sm font-medium">
        <span className="flex items-center gap-2">{icon} {title}</span>
        <span
          aria-hidden="true"
          className={`h-3.5 w-3.5 rounded-full border ${selected ? 'border-[4px] border-[var(--v-ink)]' : 'border-[var(--v-line2)]'}`}
        />
      </span>
      <span className="mt-1.5 block text-xs leading-relaxed text-[var(--v-muted)]">{children}</span>
    </button>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="vault-soft flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-plexmono text-[11px] text-[var(--v-ink2)]">
        {n}
      </span>
      <span>
        <span className="block font-medium text-[var(--v-ink)]">{title}</span>
        <span className="block text-xs leading-relaxed text-[var(--v-muted)]">{children}</span>
      </span>
    </li>
  );
}

export default NewInvoice;
