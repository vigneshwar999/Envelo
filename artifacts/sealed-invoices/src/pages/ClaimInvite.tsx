import { useEffect, useMemo, useRef, useState } from 'react';
import { useUser } from '@clerk/react';
import { Link, useLocation, useParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  useClaimInvite,
  useGetInviteClaim,
  useGetInvitePreview,
  getGetInviteClaimQueryKey,
  getGetInvitePreviewQueryKey,
  getListInvoicesQueryKey,
  getGetDashboardSummaryQueryKey,
} from '@workspace/api-client-react';
import { AlertCircle, Loader2, Lock, MailOpen } from 'lucide-react';
import { useMe } from '@/context/UserContext';
import { claimCopyForSelf } from '@/lib/crypto';
import { captureClaimKeyFromUrl, forgetClaimKey, readClaimKey } from '@/lib/inviteLinks';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { useThemedScreen } from '@/lib/theme';
import { ctaButton, ghostButton } from '@/lib/vaultStyles';

// The page an invite link opens: envelo.in/claim/<id>#<claim key>.
// Signed out: who sent it and which address it was sent to, then sign up.
// Signed in with that (verified) address: one click unwraps the invoice key
// with the claim key, wraps it for this account's own key, and the invoice
// is created and recorded on Arc.

export default function ClaimInvite() {
  const { id = '' } = useParams<{ id: string }>();
  const { isLoaded, isSignedIn } = useUser();
  useThemedScreen();
  // Before anything renders: park the key and clear it from the address bar.
  useMemo(() => captureClaimKeyFromUrl(id), [id]);

  return (
    <div className="relative z-10 mx-auto flex w-full max-w-[560px] flex-col items-center pb-20 pt-6 font-plex">
      <VaultBackground />
      <section className="vault-card w-full p-7 sm:p-9" data-testid="claim-invite">
        {!isLoaded ? (
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-[var(--v-muted)]" />
        ) : isSignedIn ? (
          <SignedInClaim inviteId={id} />
        ) : (
          <SignedOutClaim inviteId={id} />
        )}
      </section>
    </div>
  );
}

function errorText(err: unknown, fallback: string): string {
  const data = (err as { data?: { error?: string } } | null)?.data;
  return data?.error || fallback;
}

function Heading({ sender }: { sender: string }) {
  return (
    <>
      <p className="vault-eyebrow flex items-center gap-2">
        <MailOpen className="h-3.5 w-3.5" /> Sealed invoice
      </p>
      <h1 className="mt-3 font-serif text-[28px] font-semibold leading-[1.15] tracking-[-0.01em]">
        {sender}
        <span className="block vault-accent">sent you a private invoice.</span>
      </h1>
    </>
  );
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="mt-5 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
      data-testid="text-claim-error"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function SignedOutClaim({ inviteId }: { inviteId: string }) {
  const preview = useGetInvitePreview(inviteId, {
    query: { retry: false, queryKey: getGetInvitePreviewQueryKey(inviteId) },
  });
  const hasKey = readClaimKey(inviteId) !== null;
  // Never the full href: if storage was blocked the key may still be in the
  // #fragment, and it must not travel in a query string.
  const back = encodeURIComponent(window.location.origin + window.location.pathname);
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');

  if (preview.isLoading) return <Loader2 className="mx-auto h-5 w-5 animate-spin text-[var(--v-muted)]" />;
  if (preview.isError || !preview.data) {
    return (
      <>
        <p className="vault-eyebrow">Invite</p>
        <Problem>{errorText(preview.error, "This invite isn't available.")}</Problem>
      </>
    );
  }
  return (
    <>
      <Heading sender={preview.data.senderName} />
      <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
        It was sent to <span className="font-plexmono text-[var(--v-ink)]">{preview.data.emailHint}</span>. Create a free Envelo
        account with that email address to open it. Your account gets its own private key in this browser, and only you and the
        sender can read the invoice.
      </p>
      {!hasKey && (
        <Problem>
          This link is missing its key (the part after #). Open the full link you were sent, exactly as it is.
        </Problem>
      )}
      <div className="mt-7 flex flex-col gap-3 sm:flex-row">
        <a href={`${base}/sign-up?redirect_url=${back}`} className={`${ctaButton} h-11 flex-1`} data-testid="button-claim-signup">
          Create account
        </a>
        <a href={`${base}/sign-in?redirect_url=${back}`} className={`${ghostButton} h-11 flex-1`} data-testid="button-claim-signin">
          I have an account
        </a>
      </div>
      <p className="mt-5 text-xs leading-relaxed text-[var(--v-muted)]">
        Envelo never receives the key in this link. Keep the link to yourself.
      </p>
    </>
  );
}

function SignedInClaim({ inviteId }: { inviteId: string }) {
  const { me, keyStatus } = useMe();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const claim = useGetInviteClaim(inviteId, {
    query: { retry: false, enabled: !!me, queryKey: getGetInviteClaimQueryKey(inviteId) },
  });
  const claimMutation = useClaimInvite();
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busyRef = useRef(false);
  const claimKey = readClaimKey(inviteId);

  // Opened again after claiming: go straight to the invoice.
  useEffect(() => {
    if (claim.data?.status === 'claimed' && claim.data.invoiceId) {
      forgetClaimKey(inviteId);
      setLocation(`/invoices/${claim.data.invoiceId}`);
    }
  }, [claim.data, inviteId, setLocation]);

  const open = async () => {
    if (busyRef.current || !me || !claim.data?.claimWrappedKey || !claimKey) return;
    if (!me.publicKeyJwk) {
      setProblem('Your account is still setting up its key. Wait a moment and try again.');
      return;
    }
    busyRef.current = true;
    setWorking(true);
    setProblem(null);
    try {
      const clientWrappedKey = await claimCopyForSelf(claim.data.claimWrappedKey, claimKey, me.publicKeyJwk);
      const result = await claimMutation.mutateAsync({
        inviteId,
        data: { clientWrappedKey, clientPublicKeyJwk: me.publicKeyJwk },
      });
      forgetClaimKey(inviteId);
      queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      setLocation(`/invoices/${result.invoiceId}`);
    } catch (err) {
      setProblem(errorText(err, err instanceof Error ? err.message : "The invoice couldn't be opened. Try again."));
      busyRef.current = false;
    } finally {
      setWorking(false);
    }
  };

  if (!me || claim.isLoading || keyStatus === 'checking') {
    return <Loader2 className="mx-auto h-5 w-5 animate-spin text-[var(--v-muted)]" />;
  }
  if (claim.isError || !claim.data) {
    return (
      <>
        <p className="vault-eyebrow">Invite</p>
        <Problem>{errorText(claim.error, "This invite isn't available.")}</Problem>
        <Link href="/dashboard" className={`${ghostButton} mt-6 h-11 w-full`}>
          Go to dashboard
        </Link>
      </>
    );
  }
  if (claim.data.status === 'claimed') {
    return <Loader2 className="mx-auto h-5 w-5 animate-spin text-[var(--v-muted)]" />;
  }
  return (
    <>
      <Heading sender={claim.data.senderName} />
      <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
        Opening it gives this account its own copy of the invoice key, made in this browser. The invoice then appears in your
        list, and its fingerprint is recorded on Arc as proof.
      </p>
      {keyStatus === 'needs-restore' && (
        <Problem>
          This browser doesn't hold your envelope key. Restore it from your key backup (Dashboard, Envelope Key) and open the link
          again.
        </Problem>
      )}
      {!claimKey && (
        <Problem>
          This browser doesn't have the key from the invite link. Open the full link you were sent (with the part after #) in this
          browser.
        </Problem>
      )}
      {problem && <Problem>{problem}</Problem>}
      <button
        type="button"
        onClick={() => void open()}
        disabled={working || !claimKey || keyStatus !== 'ready'}
        className={`${ctaButton} mt-7 h-12 w-full text-[15px]`}
        data-testid="button-claim-open"
      >
        {working ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Opening...
          </>
        ) : (
          <>
            <Lock className="h-4 w-4" /> Open the invoice
          </>
        )}
      </button>
    </>
  );
}
