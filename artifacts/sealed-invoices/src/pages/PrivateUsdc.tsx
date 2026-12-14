import { useEffect, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useMe } from '@/context/UserContext';
import { formatUsdcWei, useMainnetBalance } from '@/lib/mainnetBalance';
import { shortHash } from '@/lib/vaultFormat';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Shield, Lock, Eye, EyeOff, Info, ArrowRight } from 'lucide-react';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { VaultHeading } from '@/components/vault/VaultHeading';
import { fieldClass } from '@/lib/vaultStyles';
import { useThemedScreen } from '@/lib/theme';

/** A disabled call-to-action: shows where the button will be, does nothing. */
const soonButton =
  'vault-soft inline-flex h-12 w-full shrink-0 cursor-not-allowed items-center justify-center gap-2 rounded-full whitespace-nowrap px-6 text-sm font-medium text-[var(--v-faint)] sm:w-[270px]';

export default function PrivateUsdc() {
  // The public balance is your linked payout wallet on Arc Mainnet, read
  // straight from Arc's public RPC (the same reading as the Wallet page).
  const { me, isLoading: meLoading } = useMe();
  const payout = me?.payoutAddress ?? null;
  const balance = useMainnetBalance(payout);
  useThemedScreen();

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Shielded USDC - Coming Soon | Envelo';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  return (
    <div className="relative z-10 mx-auto w-full max-w-[880px] space-y-6 pb-20 font-plex animate-in fade-in duration-500">
      <VaultBackground />

      <header className="pb-2">
        <span
          className="vault-soft mb-7 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-plexmono text-[10.5px] uppercase tracking-[0.18em] text-[var(--v-ink2)]"
          data-testid="badge-private-usdc-coming-soon"
        >
          <Shield className="h-3.5 w-3.5 text-[var(--v-icon)]" />
          Coming Soon
        </span>
        <VaultHeading as="h1" size="page" title="Shielded USDC." accent="Not live yet." />
        <p className="mt-5 max-w-2xl text-base leading-relaxed text-[var(--v-muted)] sm:text-[17px]">
          Your invoice documents are already encrypted in the browser. Arc has described confidential
          transfers as a future capability; when official support becomes available, this page is
          intended to let you protect USDC before using it to settle an invoice.
        </p>
      </header>

      <div className="vault-soft flex items-start gap-3.5 rounded-2xl px-5 py-4">
        <Info className="mt-0.5 h-4.5 w-4.5 shrink-0 text-[var(--v-icon)]" />
        <p className="text-sm leading-relaxed text-[var(--v-muted)]">
          <strong className="font-semibold text-[var(--v-ink)]">Arc confidential transfers are not available yet.</strong> Current USDC balances and payments remain fully public onchain via the ArcScan explorer. The controls below are a visual preview of the planned shielding flow and do not move any funds.
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <BalanceCard
          icon={<Eye className="h-3.5 w-3.5" />}
          label="Public balance"
          note={
            payout
              ? `Your payout wallet ${shortHash(payout)} on Arc Mainnet. Visible to anyone on the Arc explorer.`
              : 'Your payout wallet on Arc Mainnet. Visible to anyone on the Arc explorer.'
          }
        >
          {meLoading || (payout && balance.isLoading) ? (
            <Skeleton className="h-10 w-40" />
          ) : !payout ? (
            <p className="flex flex-col gap-2" data-testid="text-public-balance">
              <span className="font-serif text-[28px] font-light leading-none text-[var(--v-faint)]">No wallet linked</span>
              <Link href="/wallet" className="text-sm text-[var(--v-ink2)] underline underline-offset-4" data-testid="link-public-balance-wallet">
                Link your wallet to see its balance
              </Link>
            </p>
          ) : (
            <p className="flex items-baseline gap-2" data-testid="text-public-balance">
              {balance.data != null ? (
                <>
                  <span className="vault-amount font-serif text-[40px] font-light leading-none tracking-[-0.02em]">
                    {formatUsdcWei(balance.data)}
                  </span>
                  <span className="font-plexmono text-xs tracking-[0.12em] text-[var(--v-muted)]"> USDC</span>
                </>
              ) : (
                <span className="font-serif text-[28px] font-light leading-none text-[var(--v-faint)]">Unavailable right now</span>
              )}
            </p>
          )}
        </BalanceCard>

        <BalanceCard
          icon={<EyeOff className="h-3.5 w-3.5" />}
          label="Shielded balance"
          note="Planned protected balance. Not active on Arc today."
        >
          <p className="flex items-center gap-2.5" data-testid="text-private-balance">
            <Lock className="h-5 w-5 text-[var(--v-faint)]" aria-hidden="true" />
            <span className="font-serif text-[28px] font-light leading-none text-[var(--v-faint)]">Not available</span>
          </p>
        </BalanceCard>
      </div>

      <PlannedStep
        n={1}
        title="Shield USDC"
        description="The planned flow will let you move public USDC from your own wallet into a protected balance after Arc releases official confidential-transfer support. Privacy guarantees will follow Arc's published implementation."
      >
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-plexmono text-[11px] tracking-[0.16em] text-[var(--v-faint)]">
            USDC
          </span>
          <Input
            className={`${fieldClass} h-12 rounded-full pl-[4.25rem] font-plexmono text-sm disabled:opacity-70`}
            placeholder="0.00 (Coming Soon)"
            aria-label="Amount to shield"
            disabled
            data-testid="input-shield-amount"
          />
        </div>
        <button type="button" disabled className={soonButton} data-testid="button-shield-submit">
          <Lock className="h-4 w-4" />
          Shield USDC (Soon)
        </button>
      </PlannedStep>

      <PlannedStep
        n={2}
        title="Pay from Shielded Balance"
        description="The planned invoice flow will let you select Shielded USDC as the payment source. The exact information disclosed to the receiver and public ledger will follow Arc's official privacy model."
      >
        <div className="flex h-12 min-w-0 flex-1 items-center justify-between gap-3 rounded-full border border-[var(--v-line2)] bg-[var(--v-soft)] px-5 opacity-70">
          <span className="text-sm text-[var(--v-muted)]">Invoice payment</span>
          <span className="shrink-0 font-plexmono text-[10.5px] uppercase tracking-[0.16em] text-[var(--v-faint)]">Unavailable</span>
        </div>
        <button type="button" disabled className={soonButton} data-testid="button-pay-private">
          <ArrowRight className="h-4 w-4" />
          Pay with Shielded USDC (Soon)
        </button>
      </PlannedStep>
    </div>
  );
}

function BalanceCard({
  icon,
  label,
  note,
  children,
}: {
  icon: ReactNode;
  label: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <section className="vault-card flex flex-col p-6 sm:p-7">
      <p className="vault-eyebrow flex items-center gap-2 text-[10px]">
        {icon} {label}
      </p>
      <div className="mt-6 flex min-h-[40px] items-end">{children}</div>
      <p className="mt-4 border-t border-[var(--v-line)] pt-4 text-[13px] text-[var(--v-muted)]">{note}</p>
    </section>
  );
}

function PlannedStep({
  n,
  title,
  description,
  children,
}: {
  n: number;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="vault-card p-6 sm:p-8">
      <div className="flex items-center gap-3.5">
        <span className="vault-soft flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-plexmono text-xs text-[var(--v-ink2)]">
          {n}
        </span>
        <h2 className="font-serif text-[22px] font-semibold leading-tight tracking-[-0.01em] sm:text-[24px]">{title}</h2>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-[var(--v-muted)] sm:pl-[46px]">{description}</p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:pl-[46px]">{children}</div>
    </section>
  );
}
