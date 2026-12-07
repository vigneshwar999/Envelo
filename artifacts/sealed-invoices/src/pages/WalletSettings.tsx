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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Background } from '@/components/marketing/Background';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import {
  Wallet,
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
      <div className="space-y-6 py-8">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-8 relative z-10 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <Background />
      <div>
        <h1 className="text-3xl font-light tracking-tight flex items-center gap-2">
          <Wallet className="h-6 w-6 text-primary" />
          Payout wallet
        </h1>
        <p className="text-muted-foreground/80 mt-2">
          Choose where the money lands when one of your invoices is paid.
        </p>
      </div>

      <Card className="bg-white/5 border-white/10 backdrop-blur-md shadow-xl animate-in fade-in slide-in-from-bottom-4 duration-700 delay-200 fill-mode-both" data-testid="card-own-wallet">
        <CardHeader>
          <CardTitle className="text-lg font-medium">Your payout wallet · Arc Mainnet</CardTitle>
          <CardDescription className="text-muted-foreground/80">
              Link a wallet only you control.
              {showTestnet && ' Testnet payouts can land there directly.'}
              {chainStatus?.mainnetEnabled &&
                ' Mainnet payments on Arc Mainnet also land here, and a payout wallet is required before you create a mainnet invoice.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {linked ? (
            <>
              <div className="flex items-center justify-between gap-4 rounded-lg border border-white/5 bg-white/[0.02] px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Link2 className="h-5 w-5 text-primary shrink-0" />
                  <span
                    className="font-mono text-sm truncate text-foreground/90"
                    data-testid="text-linked-address"
                    title={linked}
                  >
                    {shorten(linked)}
                  </span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => save(null)}
                  disabled={setPayout.isPending}
                  data-testid="button-unlink-payout"
                >
                  <Unlink className="h-4 w-4 mr-1.5" />
                  Unlink
                </Button>
              </div>
              <div
                className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05] px-4 py-3"
                data-testid="card-mainnet-balance"
              >
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Balance on Arc Mainnet</p>
                <p className="mt-1 font-mono text-2xl text-emerald-300" data-testid="text-mainnet-balance">
                  {mainnetBalance.isLoading
                    ? '…'
                    : mainnetBalance.data != null
                      ? `${formatUsdcWei(mainnetBalance.data)} USDC`
                      : 'Unavailable right now'}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Read directly from Arc Mainnet. Envelo can see this balance but can never move it.
                </p>
              </div>
              <p className="text-sm text-muted-foreground">
                Mainnet payments land here, straight from your client&apos;s wallet.
                {showTestnet && ' Testnet payouts go here too.'} To use a different wallet, unlink first.
              </p>
            </>
          ) : (
            <>
              <WalletSafetyNote context="link" />
              {hasExtension && (
                <Button
                  variant="outline"
                  onClick={connectExtension}
                  disabled={connecting}
                  data-testid="button-connect-extension"
                >
                  <PlugZap className="h-4 w-4 mr-1.5" />
                  {connecting
                    ? 'Waiting for your wallet\u2026'
                    : 'Connect wallet extension'}
                </Button>
              )}
              <div className="space-y-2">
                <Input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="0x… paste your wallet address"
                  className="font-mono"
                  data-testid="input-payout-address"
                />
                {draft.trim() !== '' && !draftValid && (
                  <p className="text-sm text-muted-foreground">
                    A wallet address starts with 0x followed by 40 letters and
                    numbers.
                  </p>
                )}
                <Button
                  onClick={() => save(draft.trim())}
                  disabled={!draftValid || setPayout.isPending}
                  data-testid="button-save-payout"
                >
                  {setPayout.isPending ? 'Linking\u2026' : 'Link this wallet'}
                </Button>
              </div>
            </>
          )}
          {saveError && (
            <p className="text-sm text-destructive" data-testid="text-payout-error">
              {saveError}
            </p>
          )}
          <p className="text-xs text-muted-foreground border-t pt-3">
            {showTestnet && 'Your built-in wallet uses test USDC on Arc Testnet. '}
            Double-check the address before linking - funds sent to a wrong
            address cannot be recovered. After an invoice is paid, the
            explorer link on its timeline shows the payment.
            {chainStatus?.mainnetEnabled &&
              ' Mainnet invoices use real USDC on Arc Mainnet. Clients pay from their own wallet straight to this linked payout wallet. Envelo never holds those funds.'}
          </p>
        </CardContent>
      </Card>

      {showTestnet && (
      <Card className="bg-white/5 border-white/10 backdrop-blur-md shadow-xl animate-in fade-in slide-in-from-bottom-4 duration-700 delay-100 fill-mode-both" data-testid="card-managed-wallet">
        <CardHeader>
            <CardTitle className="text-lg font-medium">Built-in testnet wallet</CardTitle>
          <CardDescription className="text-muted-foreground/80">
            Your built-in testnet wallet, created automatically at sign-up.
            It holds test USDC on Arc Testnet, and the app holds its keys.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p
            className="font-mono text-sm break-all"
            data-testid="text-managed-address"
          >
            {me.walletAddress ?? 'Being created\u2026'}
          </p>

          <div className="rounded-lg border border-white/5 bg-white/[0.02] px-4 py-3">
            <p className="text-xs uppercase tracking-widest text-muted-foreground/80">Balance</p>
            {walletQuery.isLoading ? (
              <Skeleton className="h-6 w-36 mt-1" />
            ) : (
              <p className="font-mono text-2xl font-light mt-1" data-testid="text-managed-balance">
                {wallet?.balanceUsdc != null
                  ? `${wallet.balanceUsdc} test USDC`
                  : 'Unavailable right now'}
              </p>
            )}
            {!walletQuery.isLoading && wallet?.balanceUsdc == null && (
              <p className="text-xs text-muted-foreground">
                The Arc test network cannot be reached at the moment, so the
                balance cannot be read. Try again shortly.
              </p>
            )}
          </div>

          {linked && wallet && (
            <div className="space-y-2">
              {wallet.canTransfer ? (
                <>
                  <Button
                    onClick={moveBalance}
                    disabled={transfer.isPending}
                    data-testid="button-transfer-balance"
                  >
                    <ArrowRight className="h-4 w-4 mr-1.5" />
                    {transfer.isPending
                      ? 'Moving\u2026'
                      : `Move ${wallet.transferableUsdc} test USDC to your wallet`}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Money that arrived before you linked your wallet stays here
                    until you move it. About {wallet.reserveUsdc} USDC stays
                    behind to cover the network fee.
                  </p>
                </>
              ) : (
                wallet.balanceUsdc != null &&
                !transfer.isSuccess && (
                  <p
                    className="text-sm text-muted-foreground"
                    data-testid="text-nothing-to-move"
                  >
                    Nothing to move right now - new testnet payments already land
                    in your own linked wallet.
                  </p>
                )
              )}

              {transfer.isSuccess && transfer.data && (
                <div
                  className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm space-y-1"
                  data-testid="block-transfer-success"
                >
                  <p>
                    Moved {transfer.data.amountUsdc} test USDC to your linked
                    wallet ({shorten(transfer.data.toAddress)}).
                  </p>
                  <a
                    href={transfer.data.explorerTxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary hover:underline font-mono text-xs inline-flex items-center gap-1"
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
            <p className="text-sm text-muted-foreground">
              This is where your payments currently arrive.
              {idleBalance &&
                ' Link your own wallet below and a button appears here to move this balance there.'}
            </p>
          )}
        </CardContent>
      </Card>
      )}

      {showTestnet && transfersQuery.data && transfersQuery.data.length > 0 && (
        <Card className="bg-white/5 border-white/10 backdrop-blur-md shadow-xl animate-in fade-in slide-in-from-bottom-4 duration-700 delay-300 fill-mode-both" data-testid="card-transfer-history">
          <CardHeader>
            <CardTitle className="text-lg font-medium flex items-center gap-2">
              <ReceiptText className="h-5 w-5 text-primary" />
              Past transfers
            </CardTitle>
            <CardDescription className="text-muted-foreground/80">
              Your receipts. Every time you moved money out of the app is
              listed here, each with a link to the real transaction on
              the Arc Testnet explorer.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {transfersQuery.data.map((receipt) => (
                <li
                  key={receipt.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-white/5 bg-white/[0.02] px-4 py-3"
                  data-testid={`row-transfer-${receipt.id}`}
                >
                  <div className="min-w-0">
                    <p className="text-sm">
                      <span className="font-medium text-foreground/90">
                        {receipt.amountUsdc} test USDC
                      </span>{' '}
                      to{' '}
                      <span className="font-mono" title={receipt.toAddress}>
                        {shorten(receipt.toAddress)}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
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
                    className="text-primary hover:underline text-xs inline-flex items-center gap-1 shrink-0"
                    data-testid={`link-transfer-receipt-${receipt.id}`}
                  >
                    See it on Arc Testnet
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {mainnetEnabled && (
        <Card className="bg-white/[0.03] border-white/10" data-testid="card-testnet-switch">
          <CardContent className="flex items-start justify-between gap-4 pt-6">
            <div>
              <label htmlFor="switch-show-testnet" className="text-sm font-medium flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-primary" />
                Show testnet
              </label>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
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
          </CardContent>
        </Card>
      )}
    </div>
  );
}
