import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  approvePayoutChange,
  cancelPayoutChange,
  getGetMeQueryKey,
  getGetMyWalletQueryKey,
  getGetPayoutChangeQueryKey,
  requestPayoutChange,
  useGetPayoutChange,
  type PayoutChange,
} from '@workspace/api-client-react';
import { Clock, Loader2, ShieldAlert } from 'lucide-react';
import { format } from 'date-fns';
import { Input } from '@/components/ui/input';
import { useMe } from '@/context/UserContext';
import { useToast } from '@/hooks/use-toast';
import { WalletError, connectWallet, hasBrowserWallet, signTextWithOneOf } from '@/lib/wallet';
import { ctaButton, fieldClass, ghostButton } from '@/lib/vaultStyles';
import { shortHash } from '@/lib/vaultFormat';

// Moving payouts away from a linked wallet. Someone who only gets into the
// account must not be able to redirect the money, so the wallet being
// replaced signs the change, or it waits 48 hours where the owner can see it
// and cancel. The server enforces this (api-server lib/payoutChange).

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const when = (iso: string) => format(new Date(iso), "d MMM 'at' HH:mm");

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof WalletError) return err.message;
  const data = (err as { data?: { error?: unknown } } | null)?.data;
  return typeof data?.error === 'string' ? data.error : fallback;
}

function useRefreshPayout() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [getGetMeQueryKey(), getGetMyWalletQueryKey(), getGetPayoutChangeQueryKey()].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

/** Shown in place of the change buttons, and on top of the dashboard. */
function PendingChange({ change, compact }: { change: PayoutChange; compact?: boolean }) {
  const refresh = useRefreshPayout();
  const { toast } = useToast();
  const [busy, setBusy] = useState<'sign' | 'cancel' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (kind: 'sign' | 'cancel', work: () => Promise<string>) => {
    setBusy(kind);
    setProblem(null);
    try {
      const title = await work();
      toast({ title });
    } catch (err) {
      setProblem(messageOf(err, 'That did not go through. Reload the page and try again.'));
    }
    // Either way the server knows best: the request may be gone by now.
    await refresh();
    setBusy(null);
  };
  const approve = () =>
    run('sign', async () => {
      const { signature } = await signTextWithOneOf([change.fromAddress], change.message);
      await approvePayoutChange({ id: change.id, signature });
      return change.toAddress ? 'Payout wallet changed' : 'Payout wallet unlinked';
    });
  const cancel = () =>
    run('cancel', async () => {
      await cancelPayoutChange();
      return 'Request cancelled';
    });

  return (
    <div
      className="rounded-2xl border border-[color-mix(in_srgb,var(--v-warn)_45%,transparent)] bg-[color-mix(in_srgb,var(--v-warn)_10%,transparent)] p-4 sm:p-5"
      data-testid="card-payout-change"
    >
      <p className="flex items-center gap-2 text-[15px] font-semibold text-[var(--v-warn)]">
        {compact ? <ShieldAlert className="h-4.5 w-4.5 shrink-0" /> : <Clock className="h-4.5 w-4.5 shrink-0" />}
        {change.toAddress ? 'Your payout wallet is set to change' : 'Your payout wallet is set to be unlinked'}
      </p>
      <p className="mt-2 text-sm leading-relaxed text-[var(--v-ink2)]">
        {change.toAddress ? (
          <>
            From <Mono>{shortHash(change.fromAddress)}</Mono> to <Mono>{shortHash(change.toAddress)}</Mono> on{' '}
            {when(change.effectiveAt)}.
          </>
        ) : (
          <>
            <Mono>{shortHash(change.fromAddress)}</Mono> is unlinked on {when(change.effectiveAt)}.
          </>
        )}{' '}
        Until then nothing changes. If this wasn&apos;t you, cancel it: someone else may be in your account.
      </p>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button
          type="button"
          className={ghostButton}
          onClick={() => void cancel()}
          disabled={busy !== null}
          data-testid="button-cancel-payout-change"
        >
          {busy === 'cancel' ? 'Cancelling…' : 'Cancel the change'}
        </button>
        {compact ? (
          <Link href="/wallet" className={ghostButton}>
            Open Wallet
          </Link>
        ) : (
          hasBrowserWallet() && (
            <button
              type="button"
              className={ctaButton}
              onClick={() => void approve()}
              disabled={busy !== null}
              data-testid="button-approve-payout-change"
            >
              {busy === 'sign' && <Loader2 className="h-4 w-4 animate-spin" />}
              {change.toAddress ? 'Sign and change now' : 'Sign and unlink now'}
            </button>
          )
        )}
      </div>
      {!compact && (
        <p className="mt-3 text-xs leading-relaxed text-[var(--v-muted)]">
          Doing it now takes a free signature from <Mono>{shortHash(change.fromAddress)}</Mono>. It moves no money.
        </p>
      )}
      {problem && (
        <p className="mt-3 text-sm text-destructive" role="alert" data-testid="text-payout-change-error">
          {problem}
        </p>
      )}
    </div>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return <span className="font-plexmono text-[13px]">{children}</span>;
}

/** On the wallet page, under the linked wallet: change it, unlink it, or see what's waiting. */
export function PayoutChangeControls({ linked }: { linked: string }) {
  const { data } = useGetPayoutChange();
  const refresh = useRefreshPayout();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (data?.pending) return <PendingChange change={data.pending} />;

  const request = async (address: string | null) => {
    setBusy(true);
    setProblem(null);
    try {
      await requestPayoutChange({ address });
      await refresh();
      setEditing(false);
      setDraft('');
    } catch (err) {
      setProblem(messageOf(err, 'That could not be saved. Try again.'));
    }
    setBusy(false);
  };
  const fill = async () => {
    setProblem(null);
    try {
      setDraft(await connectWallet());
    } catch (err) {
      setProblem(messageOf(err, 'The wallet did not answer. Paste the address instead.'));
    }
  };
  const address = draft.trim();
  const same = address.toLowerCase() === linked.toLowerCase();

  return (
    <div className="space-y-3">
      {editing ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void request(address);
          }}
        >
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="0x… the new wallet's address"
            aria-label="New payout wallet address"
            autoComplete="off"
            spellCheck={false}
            className={`${fieldClass} font-plexmono text-sm`}
            data-testid="input-new-payout"
          />
          {same && <p className="text-sm text-[var(--v-muted)]">That&apos;s the wallet linked now.</p>}
          <div className="flex flex-wrap gap-2.5">
            <button
              type="submit"
              className={ctaButton}
              disabled={busy || !ADDRESS.test(address) || same}
              data-testid="button-request-payout-change"
            >
              {busy ? 'Saving…' : 'Request the change'}
            </button>
            {hasBrowserWallet() && !address && (
              <button type="button" className={ghostButton} onClick={() => void fill()}>
                Use my wallet
              </button>
            )}
            <button
              type="button"
              className={ghostButton}
              onClick={() => {
                setEditing(false);
                setDraft('');
                setProblem(null);
              }}
            >
              Keep it
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className={ghostButton} onClick={() => setEditing(true)} disabled={busy} data-testid="button-change-payout">
            Change wallet
          </button>
          <button
            type="button"
            className={ghostButton}
            onClick={() => void request(null)}
            disabled={busy}
            data-testid="button-unlink-payout"
          >
            Unlink
          </button>
        </div>
      )}
      <p className="text-xs leading-relaxed text-[var(--v-muted)]">
        Changing or unlinking takes a free signature from this wallet, or a 48-hour wait. If someone else gets into
        your account, that gives you time to cancel their change.
      </p>
      {problem && (
        <p className="text-sm text-destructive" role="alert" data-testid="text-payout-change-error">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Top of the dashboard while a change is waiting, so its owner can't miss it. */
export function PayoutChangeBanner() {
  const { me } = useMe();
  const { data } = useGetPayoutChange({
    query: { enabled: !!me?.payoutAddress, queryKey: getGetPayoutChangeQueryKey() },
  });
  return data?.pending ? <PendingChange change={data.pending} compact /> : null;
}
