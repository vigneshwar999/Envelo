import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useListMyInvites,
  useRelinkInvite,
  useRevokeInvite,
  getListMyInvitesQueryKey,
  type Invite,
} from '@workspace/api-client-react';
import { format } from 'date-fns';
import { Loader2, Mail } from 'lucide-react';
import { useMe } from '@/context/UserContext';
import { newClaimKeyForInvite } from '@/lib/crypto';
import { inviteLink } from '@/lib/inviteLinks';
import { formatUsdc } from '@/lib/vaultFormat';
import { ghostButton } from '@/lib/vaultStyles';
import { InviteLinkCard } from './InviteLinkCard';

/**
 * Invoices sealed for people who haven't opened them yet. Hidden when there
 * are none. Claimed invites leave this list (they are normal invoices now).
 */
export function OpenInvitesCard() {
  const { data } = useListMyInvites();
  const [newLink, setNewLink] = useState<{ link: string; email: string } | null>(null);
  const waiting = (data ?? []).filter((invite) => invite.status === 'open' || invite.status === 'expired');
  if (waiting.length === 0 && !newLink) return null;

  return (
    <section className="vault-card p-5 sm:p-7" aria-labelledby="invites-heading" data-testid="card-open-invites">
      <h2 id="invites-heading" className="flex items-center gap-2 font-serif text-xl font-semibold">
        <Mail className="h-4 w-4 text-[var(--v-icon)]" /> Invited, not opened yet
      </h2>
      {newLink && (
        <div className="mt-5">
          <InviteLinkCard link={newLink.link} email={newLink.email} />
        </div>
      )}
      <ul className="mt-5 space-y-2.5">
        {waiting.map((invite) => (
          <li key={invite.id}>
            <InviteRow invite={invite} onNewLink={setNewLink} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function InviteRow({
  invite,
  onNewLink,
}: {
  invite: Invite;
  onNewLink: (value: { link: string; email: string }) => void;
}) {
  const { me } = useMe();
  const queryClient = useQueryClient();
  const revoke = useRevokeInvite();
  const relink = useRelinkInvite();
  const [problem, setProblem] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const busy = making || revoke.isPending || relink.isPending;
  const refresh = () => queryClient.invalidateQueries({ queryKey: getListMyInvitesQueryKey() });

  const makeNewLink = async () => {
    if (!me) return;
    setMaking(true);
    setProblem(null);
    try {
      const fresh = await newClaimKeyForInvite(invite.senderWrappedKey, me.id);
      await relink.mutateAsync({ inviteId: invite.id, data: { claimWrappedKey: fresh.claimWrappedKey } });
      onNewLink({ link: inviteLink(invite.id, fresh.claimKey), email: invite.email });
      await refresh();
    } catch (err: any) {
      setProblem(err?.data?.error || err?.message || "Couldn't make a new link.");
    } finally {
      setMaking(false);
    }
  };

  const withdraw = async () => {
    if (!window.confirm(`Withdraw the invoice for ${invite.email}? The link stops working. This can't be undone.`)) return;
    setProblem(null);
    try {
      await revoke.mutateAsync({ inviteId: invite.id });
      await refresh();
    } catch (err: any) {
      setProblem(err?.data?.error || "Couldn't withdraw it.");
    }
  };

  const expired = invite.status === 'expired';
  return (
    <div className="rounded-2xl border border-[var(--v-line)] px-4 py-3.5" data-testid={`row-invite-${invite.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{invite.email}</p>
          <p className="mt-0.5 text-xs text-[var(--v-muted)]">
            <span className="font-plexmono">{invite.invoiceNumber}</span> · {formatUsdc(invite.amountUsdc)} USDC ·{' '}
            {expired ? 'link expired' : `link works until ${format(new Date(invite.expiresAt), 'd MMM')}`}
          </p>
        </div>
        <span className="vault-soft shrink-0 rounded-full px-3 py-1 text-xs text-[var(--v-ink2)]">
          {expired ? 'Expired' : 'Waiting'}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void makeNewLink()} disabled={busy} className={`${ghostButton} h-8 text-xs`}>
          {making ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} New link
        </button>
        <button type="button" onClick={() => void withdraw()} disabled={busy} className={`${ghostButton} h-8 text-xs`}>
          Withdraw
        </button>
      </div>
      {problem && <p className="mt-2 text-xs text-destructive">{problem}</p>}
    </div>
  );
}
