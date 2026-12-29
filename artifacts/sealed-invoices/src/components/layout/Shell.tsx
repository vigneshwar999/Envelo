import { lazy, Suspense } from "react";
import { Link, useLocation } from "wouter";
import { useUser } from "@clerk/react";
import { ArrowRight, LogIn, Menu, UserPlus } from "lucide-react";
import {
  getGetChainStatusQueryKey,
  useGetChainStatus,
} from "@workspace/api-client-react";
import { usePublicMetrics } from "@/components/marketing/LiveArcStats";
import { cn } from "@/lib/utils";
import { isThemedRoute } from "@/lib/theme";
import {
  APP_NAV,
  APP_PHONE_NAV,
  HeaderNav,
  PUBLIC_NAV,
  SoonTag,
  isCurrent,
} from "@/components/layout/HeaderNav";
import { ThemeToggle } from "@/components/vault/ThemeToggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const WalletMenu = lazy(() =>
  import("@/components/wallet/WalletMenu").then((mod) => ({
    default: mod.WalletMenu,
  })),
);

const menuItemClass =
  "flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm";

/** Pages that need an account. While the session loads, their header already
 *  shows the signed-in links, so nothing jumps once it arrives. */
const APP_ROUTE = /^\/(dashboard|wallet|private-usdc|check)$|^\/invoices\//;

export function Shell({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useUser();
  const signedIn = isSignedIn === true;
  // Chain status needs a session; signed-out visitors read the public
  // metrics instead, so the badge never falls back to a wrong "Testnet".
  const { data: chainStatus } = useGetChainStatus({
    query: { enabled: signedIn, queryKey: getGetChainStatusQueryKey() },
  });
  const { data: publicMetrics } = usePublicMetrics(isLoaded && !signedIn);
  const mainnetOn: boolean | undefined = signedIn
    ? chainStatus?.mainnetEnabled
    : publicMetrics?.network.mainnetEnabled;
  const [location] = useLocation();
  const expectAccount = !isLoaded && APP_ROUTE.test(location);
  const inApp = signedIn || expectAccount;
  const themedScreen = isThemedRoute(location);
  const isMarketingRoute = [
    "/",
    "/explore",
    "/how-it-works",
    "/terms",
    "/privacy",
  ].includes(location);

  return (
    <div className="min-h-screen bg-transparent font-sans flex flex-col">
      {/* Three floating pieces: logo, pages, account. */}
      <header className="site-header pointer-events-none fixed inset-x-0 top-0 z-40 grid grid-cols-[1fr_auto] items-center gap-3 px-3 pt-3 sm:px-5 sm:pt-4 lg:grid-cols-[1fr_auto_1fr] xl:px-7">
        <Link
          href="/"
          className="header-piece flex gap-2.5 justify-self-start pl-3.5 pr-[18px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="link-home"
        >
          <img
            src={`${import.meta.env.BASE_URL}logo.svg`}
            alt=""
            className="h-[22px] w-[22px]"
          />
          <span className="text-base font-bold tracking-[-0.02em]">Envelo</span>
        </Link>

        {/* The key starts a fresh row when the links change, so the filled block
            only slides between pages, never between two sets of links. */}
        <HeaderNav
          key={inApp ? "app" : "public"}
          items={inApp ? APP_NAV : PUBLIC_NAV}
          location={location}
        />

        <div className="header-piece flex gap-1.5 justify-self-end px-1.5">
          {mainnetOn !== undefined && (
            <span
              className="hidden items-center gap-2 pl-2.5 pr-1 text-[13px] font-medium text-[var(--v-ink2)] lg:inline-flex"
              data-testid="badge-header-network"
            >
              <span
                className={cn(
                  "h-[7px] w-[7px] rounded-full",
                  mainnetOn ? "bg-[var(--v-ok)]" : "bg-[var(--v-warn)]",
                )}
                aria-hidden="true"
              />
              {mainnetOn ? "Arc Mainnet" : "Arc Testnet"}
            </span>
          )}
          {themedScreen && <ThemeToggle />}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-[38px] w-[38px] rounded-full hover:bg-white/5 lg:hidden"
                data-testid="button-mobile-menu"
              >
                <Menu className="h-5 w-5" />
                <span className="sr-only">Toggle menu</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={12}
              className="w-60 rounded-2xl border-white/10 bg-[#0c0c0c]/95 p-1.5 backdrop-blur-xl"
            >
              {(inApp ? APP_PHONE_NAV : PUBLIC_NAV).map(({ href, label, slug, icon: Icon, soon }) => {
                const active = isCurrent(href, location);
                return (
                  <DropdownMenuItem key={href} asChild>
                    <Link
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        menuItemClass,
                        "focus:bg-white/5",
                        active ? "font-medium text-foreground" : "text-muted-foreground",
                      )}
                      data-testid={`link-mobile-${slug}`}
                    >
                      <Icon className="h-4 w-4" />
                      {label}
                      {soon && <SoonTag className="ml-auto" />}
                    </Link>
                  </DropdownMenuItem>
                );
              })}
              {isLoaded && !signedIn && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link
                      href="/sign-in"
                      className={cn(menuItemClass, "focus:bg-white/5")}
                      data-testid="link-mobile-signin"
                    >
                      <LogIn className="h-4 w-4" />
                      Sign in
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link
                      href="/sign-up"
                      className={cn(menuItemClass, "font-medium focus:bg-white/5")}
                      data-testid="link-mobile-signup"
                    >
                      <UserPlus className="h-4 w-4" />
                      Create account
                    </Link>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {signedIn ? (
            <Suspense fallback={<AccountPlaceholder />}>
              <WalletMenu />
            </Suspense>
          ) : expectAccount ? (
            <AccountPlaceholder />
          ) : isLoaded ? (
            <div className="hidden items-center gap-1 sm:flex">
              <Link
                href="/sign-in"
                className="rounded-[11px] px-3 py-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="link-header-signin"
              >
                Sign in
              </Link>
              <Link
                href="/sign-up"
                className="vault-cta flex h-[38px] items-center gap-1.5 whitespace-nowrap rounded-[11px] px-4 shadow-none! text-[13px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="link-header-signup"
              >
                Create account
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : null}
        </div>
      </header>

      <main
        className={cn(
          isMarketingRoute
            ? "w-full"
            : "container mx-auto px-4 pt-28 pb-10 max-w-7xl relative z-10 flex-1 flex flex-col",
        )}
      >
        {children}
      </main>
    </div>
  );
}

function AccountPlaceholder() {
  return (
    <div
      className="m-[3px] h-8 w-8 animate-pulse rounded-full bg-white/10"
      role="status"
      aria-label="Loading account menu"
    />
  );
}
