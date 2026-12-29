import { useState } from 'react';
import { Link } from 'wouter';
import { useClerk, useUser } from '@clerk/react';
import { useGetMyWallet, getGetMyWalletQueryKey } from '@workspace/api-client-react';
import { useMe } from '@/context/UserContext';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ArrowDownToLine,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  LogOut,
  SlidersHorizontal,
} from 'lucide-react';
import { DepositWithdrawDialog } from './DepositWithdrawDialog';
import { formatUsdcWei, useMainnetBalance } from '@/lib/mainnetBalance';
import { useTestnetVisibility } from '@/lib/testnetVisibility';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function shorten(address: string) {
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

/**
 * The signed-in account menu: who you are, what your wallet holds, your
 * address, and the way into Deposit & withdraw - plus wallet settings and
 * log out. The balance is fetched only while the menu (or the dialog) is
 * open, so ordinary browsing never polls the chain.
 */
export function WalletMenu() {
  const { user } = useUser();
  const { signOut } = useClerk();
  const { me } = useMe();
  const [open, setOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const displayName = me?.displayName || user?.fullName || user?.username || 'You';
  const address = me?.walletAddress ?? null;

  const { showTestnet } = useTestnetVisibility();
  const walletQuery = useGetMyWallet({
    query: { enabled: showTestnet && (open || dialogOpen), queryKey: getGetMyWalletQueryKey() },
  });
  const wallet = walletQuery.data;
  const payout = me?.payoutAddress ?? null;
  // Read-only balance from Arc Mainnet's public RPC, only while the menu is open.
  const mainnetBalance = useMainnetBalance(payout, open);

  const copyAddress = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied; the address stays selectable text.
    }
  };

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="h-[38px] w-[38px] rounded-full p-0"
            aria-label={`Account menu, ${displayName}`}
            data-testid="button-wallet-menu"
          >
            <Avatar className="h-8 w-8">
              <AvatarFallback className="bg-primary text-[13px] font-semibold text-primary-foreground">
                {displayName.charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={12} className="w-72 rounded-2xl border-white/10 bg-card/95 p-1.5 shadow-2xl backdrop-blur-xl">
          <p className="truncate px-3 pb-1.5 pt-2 text-sm font-semibold" data-testid="text-menu-name">
            {displayName}
          </p>
          <DropdownMenuSeparator />
          <div className="px-3 pt-2.5 pb-2.5" data-testid="menu-mainnet-wallet">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">Mainnet payout wallet</span>
              {payout ? (
                mainnetBalance.isLoading ? (
                  <Skeleton className="h-4 w-20" />
                ) : (
                  <span className="text-sm font-semibold text-emerald-300" data-testid="text-menu-mainnet-balance">
                    {mainnetBalance.data != null
                      ? `${formatUsdcWei(mainnetBalance.data)} USDC`
                      : 'Balance unavailable'}
                  </span>
                )
              ) : null}
            </div>
            {payout ? (
              <p className="mt-1 font-mono text-xs text-muted-foreground" title={payout}>
                {shorten(payout)} · Arc Mainnet
              </p>
            ) : (
              <Link
                href="/wallet"
                className="mt-1 block text-xs text-amber-300 underline"
                onClick={() => setOpen(false)}
                data-testid="link-menu-link-payout"
              >
                Link your own wallet to receive mainnet payments
              </Link>
            )}
          </div>
          {showTestnet && (
          <>
          <DropdownMenuSeparator />
          <div className="flex items-baseline justify-between px-3 pt-2.5 pb-1.5">
            <span className="text-sm text-muted-foreground">Testnet wallet</span>
            {walletQuery.isLoading ? (
              <Skeleton className="h-4 w-24" />
            ) : (
              <span className="text-sm font-semibold" data-testid="text-menu-balance">
                {wallet?.balanceUsdc != null
                  ? `${wallet.balanceUsdc} test USDC`
                  : 'Balance unavailable'}
              </span>
            )}
          </div>
          {address ? (
            <div className="px-3 pb-2.5">
              <div className="flex items-center gap-1.5 rounded-md border border-white/5 bg-white/[0.02] px-2.5 py-1.5">
                <span
                  className="flex-1 truncate font-mono text-xs"
                  data-testid="text-menu-address"
                >
                  {shorten(address)}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={copyAddress}
                  aria-label="Copy wallet address"
                  data-testid="button-copy-menu-address"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
              </div>
              <Button
                className="mt-2 w-full"
                onClick={() => {
                  setOpen(false);
                  setDialogOpen(true);
                }}
                data-testid="button-menu-deposit"
              >
                <ArrowDownToLine className="mr-1.5 h-4 w-4" />
                Deposit
              </Button>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                Your built-in wallet holds test USDC on Arc Testnet. Mainnet
                invoices on Arc Mainnet are paid from your own wallet.
              </p>
            </div>
          ) : (
            <p className="px-3 pb-2.5 text-xs text-muted-foreground">
              Your wallet is still being set up - it appears here right after
              sign-in finishes.
            </p>
          )}
          </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link
              href="/wallet"
              className="flex w-full cursor-pointer items-center"
              data-testid="link-menu-wallet-settings"
            >
              <SlidersHorizontal className="mr-2 h-4 w-4 text-muted-foreground" />
              Wallet settings
              <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground" />
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link
              href="/how-it-works"
              className="flex w-full cursor-pointer items-center"
              data-testid="link-menu-how-it-works"
            >
              <BookOpen className="mr-2 h-4 w-4 text-muted-foreground" />
              How it works
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="cursor-pointer text-muted-foreground"
            onSelect={() => void signOut({ redirectUrl: basePath || '/' })}
            data-testid="button-menu-logout"
          >
            <LogOut className="mr-2 h-4 w-4" />
            Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DepositWithdrawDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </>
  );
}
