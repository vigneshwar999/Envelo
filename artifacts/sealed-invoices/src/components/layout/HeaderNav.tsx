import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  BookOpen,
  Compass,
  LayoutGrid,
  Lock,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface NavItem {
  href: string;
  label: string;
  /** Used in test ids: link-desktop-<slug> and link-mobile-<slug>. */
  slug: string;
  icon: LucideIcon;
  soon?: boolean;
}

const explore: NavItem = { href: "/explore", label: "Explore", slug: "explore", icon: Compass };
const howItWorks: NavItem = {
  href: "/how-it-works",
  label: "How it works",
  slug: "how-it-works",
  icon: BookOpen,
};

/** Signed in. "How it works" moves to the account menu (WalletMenu) and the phone menu. */
export const APP_NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", slug: "dashboard", icon: LayoutGrid },
  { href: "/wallet", label: "Wallet", slug: "wallet", icon: Wallet },
  { href: "/check", label: "Check", slug: "check", icon: ShieldCheck },
  { href: "/private-usdc", label: "Shielded USDC", slug: "shielded-usdc", icon: Lock, soon: true },
  explore,
];

/** Signed out: the pages that explain Envelo. */
export const PUBLIC_NAV: NavItem[] = [explore, howItWorks];

/** The phone menu has room for every page. */
export const APP_PHONE_NAV: NavItem[] = [...APP_NAV, howItWorks];

/** The home page is Explore, and invoices belong to the dashboard. A
 *  /check/<id> link is someone else's page, so it marks nothing. */
export function isCurrent(href: string, location: string): boolean {
  if (href === "/explore" && location === "/") return true;
  if (href === "/dashboard" && location.startsWith("/invoices/")) return true;
  return location === href;
}

export function SoonTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "rounded-[6px] border border-current px-1.5 py-px text-[10px] font-semibold leading-[1.35] opacity-60",
        className,
      )}
    >
      Soon
    </span>
  );
}

const itemClass = "flex h-[38px] items-center gap-2 whitespace-nowrap rounded-[11px] px-3.5 text-[13.5px] font-medium xl:px-4";

/**
 * The middle piece of the header. The current page is a filled block that
 * slides to the next one: a second, filled copy of the row lies on top and is
 * clipped to the current link, so the text changes colour exactly at the edge.
 */
export function HeaderNav({ items, location }: { items: NavItem[]; location: string }) {
  const nav = useRef<HTMLElement>(null);
  const [clip, setClip] = useState<string | null>(null);
  const current = items.find((item) => isCurrent(item.href, location))?.href;

  useLayoutEffect(() => {
    const row = nav.current;
    if (!row) return;
    const measure = () => {
      const link = row.querySelector<HTMLElement>('[aria-current="page"]');
      // Zero width: the row is hidden on small screens.
      if (!link || !link.offsetWidth) return setClip(null);
      const right = row.clientWidth - link.offsetLeft - link.offsetWidth;
      const bottom = row.clientHeight - link.offsetTop - link.offsetHeight;
      setClip(`inset(${link.offsetTop}px ${right}px ${bottom}px ${link.offsetLeft}px round 11px)`);
    };
    measure();
    // Late fonts and screen changes move the links.
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [current, items]);

  return (
    <nav
      ref={nav}
      aria-label="Main navigation"
      className="header-piece relative hidden px-[5px] lg:flex"
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.href === current ? "page" : undefined}
          className={cn(
            itemClass,
            "text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )}
          data-testid={`link-desktop-${item.slug}`}
        >
          {item.label}
          {item.soon && <SoonTag />}
        </Link>
      ))}
      {clip && (
        <div
          aria-hidden="true"
          className="header-highlight pointer-events-none absolute inset-0 flex items-center px-[5px]"
          style={{ clipPath: clip }}
        >
          {items.map((item) => (
            <span key={item.href} className={itemClass}>
              {item.label}
              {item.soon && <SoonTag />}
            </span>
          ))}
        </div>
      )}
    </nav>
  );
}
