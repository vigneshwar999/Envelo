import { useEffect } from "react";
import { FaXTwitter } from "react-icons/fa6";
import { Link } from "wouter";
import { ArrowUpRight } from "lucide-react";
import { trackEvent } from "@/lib/analytics";

type FooterLink = {
  label: string;
  href?: string;
  external?: boolean;
  testId?: string;
  onClick?: () => void;
};

const footerGroups: Array<{ title: string; links: FooterLink[] }> = [
  {
    title: "Product",
    links: [
      {
        label: "Explore",
        href: "/explore",
        testId: "link-footer-explore",
      },
      {
        label: "How it works",
        href: "/how-it-works",
        testId: "link-footer-how-it-works",
      },
      {
        label: "Interactive demo",
        href: "/demo-video/",
        external: true,
        testId: "link-footer-demo",
        onClick: () =>
          trackEvent("explore_demo_opened", {
            location: "footer",
            action: "new_tab",
          }),
      },
    ],
  },
  {
    title: "Learn",
    links: [
      { label: "Learn hub", href: "/how-it-works" },
      { label: "Blog" },
    ],
  },
  {
    title: "Developers",
    links: [
      {
        label: "Docs",
        href: "https://docs.envelo.in",
        external: true,
        testId: "link-footer-docs",
      },
      { label: "Whitepaper" },
    ],
  },
  {
    title: "Company",
    links: [
      {
        label: "Terms of service",
        href: "/terms",
        testId: "link-footer-terms",
      },
      {
        label: "Privacy policy",
        href: "/privacy",
        testId: "link-footer-privacy",
      },
    ],
  },
];

function FooterNavLink({ link }: { link: FooterLink }) {
  const className =
    "group inline-flex items-center gap-1.5 text-sm text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]";

  if (!link.href) {
    return (
      <span
        className="inline-flex cursor-default items-center gap-2 text-sm text-[var(--v-faint)]"
        aria-disabled="true"
        title="Coming soon"
      >
        {link.label}
        <span className="rounded-full border border-[var(--v-line)] px-1.5 py-0.5 font-plexmono text-[8.5px] uppercase tracking-[0.14em] text-[var(--v-muted)]">
          Soon
        </span>
      </span>
    );
  }

  if (link.external) {
    return (
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        data-testid={link.testId}
        onClick={link.onClick}
      >
        {link.label}
        <ArrowUpRight className="h-3.5 w-3.5 opacity-45 transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:opacity-100" />
      </a>
    );
  }

  return (
    <Link
      href={link.href}
      className={className}
      data-testid={link.testId}
      onClick={link.onClick}
    >
      {link.label}
    </Link>
  );
}

export function SiteFooter() {
  useEffect(() => {
    if (window.location.hash !== "#site-footer") return;

    const frame = window.requestAnimationFrame(() => {
      document.getElementById("site-footer")?.scrollIntoView({
        block: "start",
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, []);

  return (
    <footer
      id="site-footer"
      className="relative z-10 scroll-mt-8 overflow-hidden border-t border-[var(--v-line)] bg-background px-4 py-14 font-plex text-[var(--v-ink)] sm:py-16"
    >
      <div className="vault-glow pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />

      <div className="relative z-10 mx-auto max-w-[1120px]">
        <div className="grid gap-12 md:grid-cols-2 lg:grid-cols-[1.45fr_repeat(4,minmax(0,1fr))] lg:gap-8">
          <div>
            <Link
              href="/"
              className="vault-pill inline-flex items-center gap-2 rounded-full py-1.5 pl-2 pr-3.5 text-[15px] font-bold tracking-tight"
              data-testid="link-footer-home"
            >
              <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" className="h-5 w-5" />
              Envelo
            </Link>

            <h2 className="mt-8 max-w-xs font-serif text-[30px] font-semibold leading-[1.1] tracking-[-0.015em]">
              Come say hi.
              <span className="block vault-accent">We are on X.</span>
            </h2>

            <p className="vault-eyebrow mt-7 text-[10px]">
              Connect
            </p>
            <a
              href="https://x.com/enveloarc"
              target="_blank"
              rel="noopener noreferrer"
              className="group mt-3 inline-flex items-center gap-2.5 text-sm font-medium text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
              aria-label="Follow Envelo on X"
              data-testid="link-footer-x"
            >
              <FaXTwitter className="h-4 w-4" aria-hidden="true" />
              <span>X / @enveloarc</span>
              <ArrowUpRight className="h-3.5 w-3.5 opacity-45 transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:opacity-100" />
            </a>
          </div>

          {footerGroups.map((group) => (
            <nav key={group.title} aria-label={`${group.title} footer links`}>
              <h2 className="vault-eyebrow text-[10.5px]">
                {group.title}
              </h2>
              <div className="mt-4 h-px w-full bg-[var(--v-line)]">
                <div className="h-px w-7 bg-[var(--v-icon)]" />
              </div>
              <ul className="mt-5 space-y-3">
                {group.links.map((link) => (
                  <li key={link.label}>
                    <FooterNavLink link={link} />
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-14 flex flex-col gap-4 border-t border-[var(--v-line)] pt-6 text-xs leading-relaxed text-[var(--v-muted)]">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} Envelo. All rights reserved.</p>
            <span className="inline-flex w-fit items-center gap-2 rounded-full bg-[color-mix(in_srgb,var(--v-ok)_12%,transparent)] px-3 py-1.5 text-[10px] font-semibold text-[var(--v-ok)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--v-ok)] animate-status-pulse" />
              All systems operational
            </span>
          </div>
          <p className="max-w-2xl">
            Invoices use real USDC on Arc Mainnet, paid from the client&apos;s
            own wallet to the sender&apos;s own wallet. Envelo pays the small
            anchor fee and never holds the funds. Payment records are public
            onchain. A testnet sandbox with free test USDC is available in
            Wallet settings.
          </p>
        </div>
      </div>
    </footer>
  );
}
