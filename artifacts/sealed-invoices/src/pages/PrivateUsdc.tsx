import { useEffect, type ReactNode } from 'react';
import { useGetMyWallet } from '@workspace/api-client-react';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Shield, Lock, Eye, EyeOff, Info, ArrowRight } from 'lucide-react';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { VaultHeading } from '@/components/vault/VaultHeading';
import { fieldClass } from '@/lib/vaultStyles';
import { useThemedScreen } from '@/lib/theme';

/** A disabled call-to-action: shows where the button will be, does nothing. */
const soonButton =
  'inline-flex h-12 shrink-0 cursor-not-allowed items-center justify-center gap-2 rounded-full border border-dashed border-[var(--v-line2)] px-6 text-sm font-medium text-[var(--v-faint)]';

export default function PrivateUsdc() {
  const { data: wallet, isLoading } = useGetMyWallet();
  useThemedScreen();

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Shielded USDC - Coming Soon | Envelo';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  return (
    <div className="relative z-10 mx-auto w-full max-w-[880px] space-y-8 pb-20 font-plex animate-in fade-in duration-500">
      <VaultBackground />

      <div>
        <span
          className="vault-soft mb-7 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-plexmono text-[10.5px] uppercase tracking-[0.18em] text-[var(--v-ink2)]"
          data-testid="badge-private-usdc-coming-soon"
        >
          <Shield className="h-3.5 w-3.5 text-[var(--v-icon)]" />
          Coming Soon
        </span>
        <VaultHeading
          as="h1"
          size="page"
          title="Shielded USDC."
          accent="Not live yet."
          intro="Your invoice documents are already encrypted in the browser. Arc has described confidential transfers as a future capability; when official support becomes available, this page is intended to let you protect USDC before using it to settle an invoice."
        />
        <div className="vault-soft mt-8 flex items-start gap-3.5 rounded-2xl px-5 py-4">
          <Info className="mt-0.5 h-4.5 w-4.5 shrink-0 text-[var(--v-icon)]" />
          <p className="text-sm leading-relaxed text-[var(--v-muted)]">
            <strong className="font-semibold text-[var(--v-ink)]">Arc confidential transfers are not available yet.</strong> Current USDC balances and payments remain fully public onchain via the ArcScan explorer. The controls below are a visual preview of the planned shielding flow and do not move any funds.
          </p>
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <section className="vault-card p-6 sm:p-7">
          <p className="vault-eyebrow flex items-center gap-2 text-[10px]">
            <Eye className="h-3.5 w-3.5" /> Public balance
          </p>
          <p className="mt-1.5 text-sm text-[var(--v-muted)]">Visible to anyone on the ArcScan explorer.</p>
          {isLoading ? (
            <Skeleton className="mt-6 h-8 w-32" />
          ) : (
            <p className="mt-6 font-plexmono text-[26px] leading-none text-[var(--v-ink)]" data-testid="text-public-balance">
              {wallet?.balanceUsdc != null ? `${wallet.balanceUsdc} test USDC` : 'Unavailable'}
            </p>
          )}
        </section>

        <section className="vault-card relative overflow-hidden border-dashed p-6 sm:p-7">
          <p className="vault-eyebrow flex items-center gap-2 text-[10px]">
            <EyeOff className="h-3.5 w-3.5" /> Shielded balance
          </p>
          <p className="mt-1.5 text-sm text-[var(--v-muted)]">Planned protected balance. Not active on Arc today.</p>
          <p className="mt-6 font-plexmono text-[26px] leading-none text-[var(--v-faint)]" data-testid="text-private-balance">
            Not available
          </p>
        </section>
      </div>

      <PlannedStep
        n="01"
        title="Shield test USDC"
        description="The planned flow will let you move public test USDC into a protected balance from your built-in testnet wallet on Arc Testnet after Arc releases official confidential-transfer support. Mainnet invoices on Arc Mainnet are paid from your own wallet. Privacy guarantees will follow Arc's published implementation."
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-plexmono text-xs uppercase tracking-[0.18em] text-[var(--v-faint)]">
              USDC
            </span>
            <Input
              className={`${fieldClass} h-12 pl-20 font-plexmono disabled:opacity-60`}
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
        </div>
      </PlannedStep>

      <PlannedStep
        n="02"
        title="Pay from Shielded Balance"
        description="The planned invoice flow will let you select Shielded USDC as the payment source. The exact information disclosed to the receiver and public ledger will follow Arc's official privacy model."
      >
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <div className="vault-soft flex h-12 min-w-0 flex-1 items-center justify-between gap-3 rounded-xl px-4">
            <span className="text-sm text-[var(--v-muted)]">Invoice payment</span>
            <span className="shrink-0 font-plexmono text-[11px] uppercase tracking-[0.18em] text-[var(--v-faint)]">Unavailable</span>
          </div>
          <button type="button" disabled className={soonButton} data-testid="button-pay-private">
            <ArrowRight className="h-4 w-4" />
            Pay with Shielded USDC (Soon)
          </button>
        </div>
      </PlannedStep>
    </div>
  );
}

function PlannedStep({
  n,
  title,
  description,
  children,
}: {
  n: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="vault-card p-6 sm:p-8">
      <div className="flex items-baseline gap-4">
        <span className="font-plexmono text-xs tracking-[0.14em] text-[var(--v-faint)]">{n}</span>
        <h2 className="font-serif text-[24px] font-semibold leading-tight tracking-[-0.01em]">{title}</h2>
      </div>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--v-muted)]">{description}</p>
      <div className="mt-6">{children}</div>
    </section>
  );
}
