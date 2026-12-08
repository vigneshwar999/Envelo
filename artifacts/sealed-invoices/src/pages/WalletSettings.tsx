import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useSetPayoutAddress,
  getGetMeQueryKey,
  useGetMyWallet,
  getGetMyWalletQueryKey,
  useTransferMyBalance,
  useListMyTransfers,
  getListMyTransfersQueryKey,
  useGetChainStatus,
} from '@workspace/api-client-react';
import { useMe } from '@/context/UserContext';
import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { VaultHeading } from '@/components/vault/VaultHeading';
import { ctaButton, fieldClass, ghostButton } from '@/lib/vaultStyles';
import { useThemedScreen } from '@/lib/theme';
import { useToast } from '@/hooks/use-toast';
import {
  Link2,
  Unlink,
  PlugZap,
  ArrowRight,
  ExternalLink,
  ReceiptText,
  FlaskConical,
} from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import {
  setShowTestnetPreference,
  useTestnetVisibility,
} from '@/lib/testnetVisibility';
import { connectWallet, hasBrowserWallet } from '@/lib/wallet';
import { WalletSafetyNote } from '@/components/wallet/WalletSafetyNote';
import { formatUsdcWei, useMainnetBalance } from '@/lib/mainnetBalance';

const ADDRESS_SHAPE = /^0x[0-9a-fA-F]{40}$/;

function shorten(address: string) {
  return `${address.slice(0, 8)}\u2026${address.slice(-6)}`;
}

export default function WalletSettings() {
  const { me, isLoading } = useMe();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const setPayout = useSetPayoutAddress();
  const walletQuery = useGetMyWallet();
  const transfer = useTransferMyBalance();
  const transfersQuery = useListMyTransfers();
  const { data: chainStatus } = useGetChainStatus();
  const {
    showTestnet,
    preference: testnetPreference,
    mainnetEnabled,
  } = useTestnetVisibility();
  const [draft, setDraft] = useState('');
  const [connecting, setConnecting] = useState(false);
  useThemedScreen();

  const linked = me?.payoutAddress ?? null;
  const mainnetBalance = useMainnetBalance(linked);
  const draftValid = ADDRESS_SHAPE.test(draft.trim());
  const hasExtension = hasBrowserWallet();

  const save = (address: string | null) => {
    setPayout.mutate(
      { data: { address } },
      {
        onSuccess: async () => {
          // canTransfer on the wallet endpoint depends on whether a payout
          // wallet is linked, so refresh BOTH queries or the "move balance"
          // button works from stale data.
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() }),
            queryClient.invalidateQueries({
              queryKey: getGetMyWalletQueryKey(),
            }),
          ]);
          setDraft('');
          toast({
            title: address ? 'Wallet linked' : 'Back to the app-managed wallet',
            description: address
              ? showTestnet
                ? 'Testnet payouts can now land in your own wallet. Mainnet payments also use it when mainnet invoicing is on.'
                : 'Mainnet payments now land in this wallet.'
              : showTestnet
                ? 'Testnet payments will collect in your built-in wallet again. A linked wallet is required for mainnet invoices.'
                : 'Link a wallet again before creating your next mainnet invoice.',
          });
        },
      },
    );
  };

  const connectExtension = async () => {
    if (!hasBrowserWallet()) return;
    setConnecting(true);
    try {
      setDraft(await connectWallet());
    } catch {
      toast({
        title: 'Could not read the wallet',
        description:
          'The connection was declined or the extension did not respond. You can paste the address instead.',
        variant: 'destructive',
      });
    } finally {
      setConnecting(false);
    }
  };

  // Errors from the generated client carry the server's plain-language
  // message on err.data.error; keep it visible inline, not in a toast.
  const saveError = setPayout.isError
    ? ((setPayout.error as { data?: { error?: string } } | null)?.data?.error ??
      'Something went wrong saving your wallet address.')
    : null;

  const wallet = walletQuery.data;

  const moveBalance = () => {
    transfer.mutate(undefined, {
      onSuccess: async () => {
        // Re-read the live balance AND the receipts list, so the new
        // transfer shows up in "Past transfers" without a reload.
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: getGetMyWalletQueryKey(),
          }),
          queryClient.invalidateQueries({
            queryKey: getListMyTransfersQueryKey(),
          }),
        ]);
      },
    });
  };

  // Transfers move real (test) money - failures must stay readable inline,
  // not flash by in a toast.
  const transferError = transfer.isError
    ? ((transfer.error as { data?: { error?: string } } | null)?.data?.error ??
      'The transfer could not be completed. Check the balance and try again in a moment.')
    : null;

  // Money already sitting here before a wallet was linked (or before one is
  // linked) - the reason the move button exists at all.
  const idleBalance =
    wallet?.transferableUsdc != null && Number(wallet.transferableUsdc) > 0;

  if (isLoading || !me) {
    return (
      <div className="relative z-10 mx-auto max-w-[760px] space-y-6 py-8">
        <VaultBackground />
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full rounded-3xl" />
      </div>
    );
  }

  return (
    <div className="relative z-10 mx-auto w-full max-w-[760px] space-y-6 pb-20 font-plex animate-in fade-in slide-in-from-bottom-4 duration-700">
      <VaultBackground />
      <VaultHeading
        as="h1"
        size="page"
        eyebrow="Wallet"
        title="Payout wallet."
        accent="Where your money lands."
        intro="Choose where the money lands when one of your invoices is paid."
        className="pb-2"
      />

      <VaultSection
        testId="card-own-wallet"
        eyebrow="Arc Mainnet"
        title="Your payout wallet"
        description={
          <>
            Link a wallet only you control.
            {showTestnet && ' Testnet payouts can land there directly.'}
            {chainStatus?.mainnetEnabled &&
              ' Mainnet payments on Arc Mainnet also land here, and a payout wallet is required before you create a mainnet invoice.'}
          </>
        }
      >
        {linked ? (
          <>
            <div className="vault-soft flex items-center justify-between gap-4 rounded-2xl px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <Link2 className="h-4.5 w-4.5 shrink-0 text-[var(--v-icon)]" />
                <span
                  className="truncate font-plexmono text-sm text-[var(--v-ink)]"
                  data-testid="text-linked-address"
                  title={linked}
                >
                  {shorten(linked)}
                </span>
              </div>
              <button
                type="button"
                className={`${ghostButton} gap-1.5`}
                onClick={() => save(null)}
                disabled={setPayout.isPending}
                data-testid="button-unlink-payout"
              >
                <Unlink className="h-4 w-4" />
                Unlink
              </button>
            </div>
            <div className="vault-pay rounded-2xl px-5 py-4" data-testid="card-mainnet-balance">
              <p className="vault-eyebrow text-[10px]">Balance on Arc Mainnet</p>
              <p className="vault-amount mt-2 font-plexmono text-[26px] leading-none" data-testid="text-mainnet-balance">
                {mainnetBalance.isLoading
                  ? '…'
                  : mainnetBalance.data != null
                    ? `${formatUsdcWei(mainnetBalance.data)} USDC`
                    : 'Unavailable right now'}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-[var(--v-muted)]">
                Read directly from Arc Mainnet. Envelo can see this balance but can never move it.
              </p>
            </div>
            <p className="text-sm leading-relaxed text-[var(--v-muted)]">
              Mainnet payments land here, straight from your client&apos;s wallet.
              {showTestnet && ' Testnet payouts go here too.'} To use a different wallet, unlink first.
            </p>
          </>
        ) : (
          <>
            <WalletSafetyNote context="link" />
            {hasExtension && (
              <button
                type="button"
                className={`${ghostButton} h-10 gap-1.5 px-4`}
                onClick={connectExtension}
                disabled={connecting}
                data-testid="button-connect-extension"
              >
                <PlugZap className="h-4 w-4" />
                {connecting
                  ? 'Waiting for your wallet\u2026'
                  : 'Connect wallet extension'}
              </button>
            )}
            <div className="space-y-3">
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="0x… paste your wallet address"
                aria-label="Payout wallet address"
                className={`${fieldClass} font-plexmono text-sm`}
                data-testid="input-payout-address"
              />
              {draft.trim() !== '' && !draftValid && (
                <p className="text-sm text-[var(--v-muted)]">
                  A wallet address starts with 0x followed by 40 letters and
                  numbers.
                </p>
              )}
              <button
                type="button"
                className={`${ctaButton} h-11 px-6 disabled:cursor-not-allowed disabled:opacity-50`}
                onClick={() => save(draft.trim())}
                disabled={!draftValid || setPayout.isPending}
                data-testid="button-save-payout"
              >
                {setPayout.isPending ? 'Linking\u2026' : 'Link this wallet'}
              </button>
            </div>
          </>
        )}
        {saveError && (
          <p className="text-sm text-destructive" data-testid="text-payout-error">
            {saveError}
          </p>
        )}
        <p className="border-t border-[var(--v-line)] pt-4 text-xs leading-relaxed text-[var(--v-faint)]">
          {showTestnet && 'Your built-in wallet uses test USDC on Arc Testnet. '}
          Double-check the address before linking - funds sent to a wrong
          address cannot be recovered. After an invoice is paid, the
          explorer link on its timeline shows the payment.
          {chainStatus?.mainnetEnabled &&
            ' Mainnet invoices use real USDC on Arc Mainnet. Clients pay from their own wallet straight to this linked payout wallet. Envelo never holds those funds.'}
        </p>
      </VaultSection>

      {showTestnet && (
        <VaultSection
          testId="card-managed-wallet"
          eyebrow="Arc Testnet"
          title="Built-in testnet wallet"
          description="Your built-in testnet wallet, created automatically at sign-up. It holds test USDC on Arc Testnet, and the app holds its keys."
        >
          <p
            className="break-all font-plexmono text-sm text-[var(--v-ink2)]"
            data-testid="text-managed-address"
          >
            {me.walletAddress ?? 'Being created\u2026'}
          </p>

          <div className="vault-soft rounded-2xl px-5 py-4">
            <p className="vault-eyebrow text-[10px]">Balance</p>
            {walletQuery.isLoading ? (
              <Skeleton className="mt-2 h-6 w-36" />
            ) : (
              <p className="mt-2 font-plexmono text-[22px] leading-none text-[var(--v-ink)]" data-testid="text-managed-balance">
                {wallet?.balanceUsdc != null
                  ? `${wallet.balanceUsdc} test USDC`
                  : 'Unavailable right now'}
              </p>
            )}
            {!walletQuery.isLoading && wallet?.balanceUsdc == null && (
              <p className="mt-2 text-xs text-[var(--v-muted)]">
                The Arc test network cannot be reached at the moment, so the
                balance cannot be read. Try again shortly.
              </p>
            )}
          </div>

          {linked && wallet && (
            <div className="space-y-3">
              {wallet.canTransfer ? (
                <>
                  <button
                    type="button"
                    className={`${ctaButton} h-11 px-6 disabled:cursor-not-allowed disabled:opacity-50`}
                    onClick={moveBalance}
                    disabled={transfer.isPending}
                    data-testid="button-transfer-balance"
                  >
                    <ArrowRight className="h-4 w-4" />
                    {transfer.isPending
                      ? 'Moving\u2026'
                      : `Move ${wallet.transferableUsdc} test USDC to your wallet`}
                  </button>
                  <p className="text-xs leading-relaxed text-[var(--v-muted)]">
                    Money that arrived before you linked your wallet stays here
                    until you move it. About {wallet.reserveUsdc} USDC stays
                    behind to cover the network fee.
                  </p>
                </>
              ) : (
                wallet.balanceUsdc != null &&
                !transfer.isSuccess && (
                  <p
                    className="text-sm text-[var(--v-muted)]"
                    data-testid="text-nothing-to-move"
                  >
                    Nothing to move right now - new testnet payments already land
                    in your own linked wallet.
                  </p>
                )
              )}

              {transfer.isSuccess && transfer.data && (
                <div
                  className="vault-pay space-y-1.5 rounded-2xl px-4 py-3 text-sm"
                  data-testid="block-transfer-success"
                >
                  <p className="text-[var(--v-ink)]">
                    Moved {transfer.data.amountUsdc} test USDC to your linked
                    wallet ({shorten(transfer.data.toAddress)}).
                  </p>
                  <a
                    href={transfer.data.explorerTxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-plexmono text-xs text-[var(--v-ink2)] underline-offset-4 hover:underline"
                    data-testid="link-transfer-tx"
                  >
                    See the transaction on Arc Testnet
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}

              {transferError && (
                <p
                  className="text-sm text-destructive"
                  data-testid="text-transfer-error"
                >
                  {transferError}
                </p>
              )}
            </div>
          )}

          {!linked && (
            <p className="text-sm text-[var(--v-muted)]">
              This is where your payments currently arrive.
              {idleBalance &&
                ' Link your own wallet above and a button appears here to move this balance there.'}
            </p>
          )}
        </VaultSection>
      )}

      {showTestnet && transfersQuery.data && transfersQuery.data.length > 0 && (
        <VaultSection
          testId="card-transfer-history"
          eyebrow="Receipts"
          title="Past transfers"
          icon={<ReceiptText className="h-4.5 w-4.5 text-[var(--v-icon)]" />}
          description="Your receipts. Every time you moved money out of the app is listed here, each with a link to the real transaction on the Arc Testnet explorer."
        >
          <ul className="divide-y divide-[var(--v-line)]">
            {transfersQuery.data.map((receipt) => (
              <li
                key={receipt.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3.5 first:pt-0 last:pb-0"
                data-testid={`row-transfer-${receipt.id}`}
              >
                <div className="min-w-0">
                  <p className="text-sm text-[var(--v-ink2)]">
                    <span className="font-medium text-[var(--v-ink)]">
                      {receipt.amountUsdc} test USDC
                    </span>{' '}
                    to{' '}
                    <span className="font-plexmono" title={receipt.toAddress}>
                      {shorten(receipt.toAddress)}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--v-faint)]">
                    {new Date(receipt.createdAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </p>
                </div>
                <a
                  href={receipt.explorerTxUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-xs text-[var(--v-ink2)] underline-offset-4 hover:underline"
                  data-testid={`link-transfer-receipt-${receipt.id}`}
                >
                  See it on Arc Testnet
                  <ExternalLink className="h-3 w-3" />
                </a>
              </li>
            ))}
          </ul>
        </VaultSection>
      )}

      {mainnetEnabled && (
        <section className="vault-card flex items-start justify-between gap-4 p-6 sm:p-7" data-testid="card-testnet-switch">
          <div>
            <label htmlFor="switch-show-testnet" className="flex items-center gap-2 text-sm font-medium text-[var(--v-ink)]">
              <FlaskConical className="h-4 w-4 text-[var(--v-icon)]" />
              Show testnet
            </label>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--v-muted)]">
              For trying Envelo with free test USDC on Arc Testnet. Turns on
              the network choice for new invoices and your built-in testnet
              wallet. Test invoices stay labelled Testnet everywhere. This
              setting is saved in this browser only.
            </p>
          </div>
          <Switch
            id="switch-show-testnet"
            checked={testnetPreference}
            onCheckedChange={setShowTestnetPreference}
            data-testid="switch-show-testnet"
          />
        </section>
      )}
    </div>
  );
}

/** One Night Vault card: eyebrow, serif title, description, then content. */
function VaultSection({
  testId,
  eyebrow,
  title,
  icon,
  description,
  children,
}: {
  testId: string;
  eyebrow: string;
  title: string;
  icon?: ReactNode;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="vault-card p-6 sm:p-8" data-testid={testId}>
      <p className="vault-eyebrow text-[10px]">{eyebrow}</p>
      <h2 className="mt-2.5 flex items-center gap-2 font-serif text-[24px] font-semibold leading-tight tracking-[-0.01em]">
        {icon}
        {title}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--v-muted)]">{description}</p>
      <div className="mt-6 space-y-4">{children}</div>
    </section>
  );
}
