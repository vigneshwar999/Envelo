import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useMe } from '@/context/UserContext';
import {
  useGetDashboardSummary,
  useListInvoices,
  Invoice,
  type InvoiceEventKind,
} from '@workspace/api-client-react';
import { Skeleton } from '@/components/ui/skeleton';
import { EnvelopeKeyCard } from '@/components/keys/EnvelopeKeyCard';
import { OpenInvitesCard } from '@/components/invoices/OpenInvitesCard';
import { BackupReminderBanner } from '@/components/keys/BackupReminderBanner';
import { ReshareNeededBanner } from '@/components/keys/ReshareNeededBanner';
import { EditDisplayNameDialog } from '@/components/profile/EditDisplayNameDialog';
import { PayoutChangeBanner } from '@/components/wallet/PayoutChange';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { useThemedScreen } from '@/lib/theme';
import { formatUsdc } from '@/lib/vaultFormat';
import { ctaButton, ghostButton, statusPillClass } from '@/lib/vaultStyles';
import {
  Plus, FileText, CheckCircle2, ShieldCheck, Activity, KeyRound, Lock,
  Key, ShieldAlert, Unlock, BadgeCheck, Share2, ChevronRight,
} from 'lucide-react';
import { format } from 'date-fns';

const RECENT_COUNT = 5;

export function Dashboard() {
  const { me } = useMe();
  const { data: summary, isLoading: isLoadingSummary } = useGetDashboardSummary();
  const { data: invoices, isLoading: isLoadingInvoices } = useListInvoices();
  const [showAll, setShowAll] = useState(false);
  useThemedScreen();

  const visibleInvoices = showAll ? invoices : invoices?.slice(0, RECENT_COUNT);

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1060px] space-y-6 pb-20 font-plex animate-in fade-in slide-in-from-bottom-4 duration-700">
      <VaultBackground />

      {/* ── Greeting ─────────────────────────────────────────────── */}
      <header className="flex flex-col gap-5 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="vault-eyebrow">Dashboard</p>
          <h1 className="mt-3 flex items-center gap-1.5 font-serif text-[30px] font-semibold leading-[1.12] tracking-[-0.01em] sm:text-[36px]">
            <span>Welcome back{me ? `, ${me.displayName}` : ''}</span>
            {me && <EditDisplayNameDialog />}
          </h1>
          <p className="mt-1 font-serif text-[22px] font-semibold leading-snug tracking-[-0.005em] vault-accent sm:text-[26px]">
            Your invoices, sealed and on record.
          </p>
        </div>
        <Link href="/invoices/new" className={`${ctaButton} self-start sm:self-auto`}>
          <Plus className="h-4 w-4" />
          New invoice
        </Link>
      </header>

      {/* Money first: a waiting wallet change may be somebody else's doing. */}
      <PayoutChangeBanner />
      {/* Someone else being locked out ranks above our own backup nudge. */}
      <ReshareNeededBanner />
      <BackupReminderBanner placement="dashboard" />

      {/* ── Totals ───────────────────────────────────────────────── */}
      <section className="vault-card grid grid-cols-2 lg:grid-cols-4" aria-label="Totals">
        <Stat label="Outstanding" value={summary ? formatUsdc(summary.totalOutstandingUsdc) : null} unit="USDC" />
        <Stat label="Paid" value={summary ? formatUsdc(summary.totalPaidUsdc) : null} unit="USDC" />
        <Stat label="Anchored on Arc" value={summary ? String(summary.anchoredCount) : null} />
        <Stat label="Active grants" value={summary ? String(summary.activeGrants) : null} />
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          {/* ── Invoices ─────────────────────────────────────────── */}
          <section className="vault-card p-5 sm:p-7" aria-labelledby="invoices-heading">
            <div className="flex items-baseline justify-between gap-4">
              <h2 id="invoices-heading" className="font-serif text-xl font-semibold">
                {showAll ? 'All invoices' : 'Recent invoices'}
              </h2>
              {invoices && invoices.length > 0 && (
                <span className="font-plexmono text-xs text-[var(--v-muted)]">
                  {invoices.length} total
                </span>
              )}
            </div>

            <div className="mt-5">
              {isLoadingInvoices ? (
                <div className="space-y-3">
                  {[1, 2, 3].map(i => <Skeleton key={i} className="h-[72px] w-full rounded-2xl" />)}
                </div>
              ) : invoices?.length === 0 ? (
                <div className="vault-sealed rounded-2xl px-6 py-12 text-center">
                  <FileText className="mx-auto mb-3 h-8 w-8 text-[var(--v-icon)] opacity-60" />
                  <h3 className="font-serif text-lg font-semibold">No invoices yet</h3>
                  <p className="mx-auto mt-1 mb-5 max-w-xs text-sm text-[var(--v-muted)]">
                    Seal your first invoice, or ask someone to send you one.
                  </p>
                  <Link href="/invoices/new" className={ghostButton}>Create invoice</Link>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {visibleInvoices?.map(invoice => (
                    <li key={invoice.id}>
                      <InvoiceRow invoice={invoice} currentUserId={me?.id ?? ''} />
                    </li>
                  ))}
                </ul>
              )}
              {invoices && invoices.length > RECENT_COUNT && (
                <div className="pt-5 text-center">
                  <button type="button" className={ghostButton} onClick={() => setShowAll(v => !v)} data-testid="button-toggle-all-invoices">
                    {showAll ? 'Show recent only' : `View all ${invoices.length} invoices`}
                  </button>
                </div>
              )}
            </div>
          </section>

          <OpenInvitesCard />

          {/* ── Activity ─────────────────────────────────────────── */}
          <section className="vault-card p-5 sm:p-7" data-testid="card-recent-activity" aria-labelledby="activity-heading">
            <h2 id="activity-heading" className="flex items-center gap-2 font-serif text-xl font-semibold">
              <Activity className="h-5 w-5 text-[var(--v-icon)]" /> Recent activity
            </h2>
            <p className="mt-1 text-sm text-[var(--v-muted)]">Invoice, payment and access events.</p>

            <div className="mt-5">
              {isLoadingSummary ? (
                <div className="space-y-3">
                  {[1, 2, 3].map(i => <Skeleton key={i} className="h-10 w-full" />)}
                </div>
              ) : summary?.recentEvents.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--v-muted)]">No recent activity yet.</p>
              ) : (
                <ul>
                  {summary?.recentEvents.map(event => (
                    <li
                      key={event.id}
                      data-testid={`row-activity-${event.id}`}
                      className="flex flex-col gap-1 border-b border-[var(--v-line)] py-3.5 first:pt-0 last:border-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <span className="vault-soft flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
                          {getEventIcon(event.kind)}
                        </span>
                        <p className="min-w-0 text-sm leading-relaxed text-[var(--v-ink2)] [overflow-wrap:anywhere]">{event.detail}</p>
                      </div>
                      <time
                        dateTime={event.createdAt}
                        className="shrink-0 pl-[46px] font-plexmono text-xs text-[var(--v-muted)] sm:pl-0 sm:text-right"
                      >
                        {format(new Date(event.createdAt), 'MMM d, yyyy · h:mm a')}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>

        <div className="min-w-0 space-y-6">
          <EnvelopeKeyCard />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string | null; unit?: string }) {
  return (
    <div className="border-[var(--v-line)] p-5 sm:p-6 [&:nth-child(odd)]:border-r lg:border-r lg:last:border-r-0 [&:nth-child(-n+2)]:border-b lg:[&:nth-child(-n+2)]:border-b-0">
      <p className="vault-eyebrow text-[10px]">{label}</p>
      <div className="mt-3 flex items-baseline gap-1.5">
        {value === null ? (
          <Skeleton className="h-8 w-24" />
        ) : (
          <>
            <span className="vault-amount font-serif text-[28px] font-light leading-none tracking-[-0.02em] sm:text-[32px]">
              {value}
            </span>
            {unit && <span className="font-plexmono text-[11px] tracking-[0.12em] text-[var(--v-muted)]">{unit}</span>}
          </>
        )}
      </div>
    </div>
  );
}

function InvoiceRow({ invoice, currentUserId }: { invoice: Invoice; currentUserId: string }) {
  const isCreator = invoice.freelancerId === currentUserId;
  const isClient = invoice.clientId === currentUserId;
  const paid = invoice.status === 'paid';

  let roleLabel = 'Shared';
  let counterparty: string;
  if (isCreator) {
    roleLabel = 'Sent';
    // Sent by link: Envelo isn't told who the client is.
    counterparty = invoice.clientId === null ? 'By link' : `To ${invoice.clientName}`;
  } else if (isClient) {
    roleLabel = 'Received';
    counterparty = `From ${invoice.freelancerName}`;
  } else {
    counterparty =
      invoice.clientId === null
        ? `From ${invoice.freelancerName}, by link`
        : `${invoice.freelancerName} to ${invoice.clientName}`;
  }

  return (
    <Link
      href={`/invoices/${invoice.id}`}
      className="vault-soft group flex items-center gap-3 rounded-2xl p-4 transition-colors hover:border-[var(--v-line2)]"
      data-testid={`row-invoice-${invoice.id}`}
    >
      <div className="min-w-0 flex-1">
        {/* Line 1: number and tags, amount on the right */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-plexmono text-[13px] font-medium tracking-[0.04em]">{invoice.invoiceNumber}</span>
            <span className="rounded-full border border-[var(--v-line)] px-2 py-[1px] font-plexmono text-[9.5px] uppercase tracking-[0.14em] text-[var(--v-muted)]">
              {roleLabel}
            </span>
            <span
              className={`rounded-full px-2 py-[1px] font-plexmono text-[9.5px] uppercase tracking-[0.14em] ${
                invoice.networkMode === 'live'
                  ? 'bg-[color-mix(in_srgb,var(--v-ok)_12%,transparent)] text-[var(--v-ok)]'
                  : 'border border-[var(--v-line)] text-[var(--v-muted)]'
              }`}
            >
              {invoice.networkMode === 'live' ? 'Mainnet' : 'Testnet'}
            </span>
          </div>
          <span className="flex shrink-0 items-baseline gap-1">
            <span className="font-serif text-lg leading-none">{formatUsdc(invoice.amountUsdc)}</span>
            <span className="font-plexmono text-[10px] tracking-[0.12em] text-[var(--v-muted)]">USDC</span>
          </span>
        </div>

        {/* Line 2: who and when, status badges on the right */}
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <p className="min-w-0 truncate text-sm text-[var(--v-muted)]">
            {counterparty} · {format(new Date(invoice.createdAt), 'd MMM yyyy')}
          </p>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:justify-end">
            {/* Lost-key states: my own copy is gone (locked) vs. the other
                party's is (they need me to re-share). Both come straight from
                the server's wrapped-key bookkeeping. */}
            {invoice.myCopyLocked && (
              <Chip testId={`badge-locked-${invoice.id}`} icon={<Lock className="h-3 w-3" />}>Locked</Chip>
            )}
            {invoice.counterpartyNeedsRekey && (
              <Chip testId={`badge-reshare-${invoice.id}`} icon={<KeyRound className="h-3 w-3" />} warn>Re-share needed</Chip>
            )}
            {invoice.anchorStatus === 'anchored' && (
              <Chip testId={`badge-anchored-${invoice.id}`} icon={<ShieldCheck className="h-3 w-3" />}>Anchored</Chip>
            )}
            <span className={statusPillClass(paid)} data-testid={`badge-status-${invoice.id}`}>
              {paid ? 'Paid' : 'Awaiting Payment'}
            </span>
          </div>
        </div>
      </div>
      <ChevronRight className="hidden h-4 w-4 shrink-0 text-[var(--v-faint)] transition-transform group-hover:translate-x-0.5 sm:block" />
    </Link>
  );
}

function Chip({ children, icon, testId, warn }: { children: ReactNode; icon: ReactNode; testId: string; warn?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${
        warn
          ? 'border-amber-500/40 bg-amber-500/10 text-[var(--v-warn)]'
          : 'border-[var(--v-line)] text-[var(--v-ink2)]'
      }`}
      data-testid={testId}
    >
      {icon}
      {children}
    </span>
  );
}

function getEventIcon(kind: InvoiceEventKind) {
  const cls = 'h-4 w-4';
  switch (kind) {
    case 'created': return <FileText className={`${cls} text-[var(--v-icon)]`} />;
    case 'anchored': return <ShieldCheck className={`${cls} text-[var(--v-icon)]`} />;
    case 'paid': return <CheckCircle2 className={`${cls} text-[var(--v-ok)]`} />;
    case 'grant_issued': return <Key className={`${cls} text-[var(--v-warn)]`} />;
    case 'grant_revoked': return <ShieldAlert className={`${cls} text-destructive`} />;
    case 'envelope_opened': return <Unlock className={`${cls} text-[var(--v-icon)]`} />;
    case 'verified': return <BadgeCheck className={`${cls} text-[var(--v-ok)]`} />;
    case 'key_reshared': return <Share2 className={`${cls} text-[var(--v-warn)]`} />;
    default: return <Activity className={`${cls} text-[var(--v-muted)]`} />;
  }
}

export default Dashboard;
