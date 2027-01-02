import { Link } from "wouter";
import { useState, type ReactNode } from "react";
import { useUser } from "@clerk/react";
import {
  Anchor,
  ArrowRight,
  Coins,
  Database,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Play,
  Shield,
  Wallet,
} from "lucide-react";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { ScrollReveal } from "@/components/marketing/ScrollReveal";
import {
  HiddenAmount,
  LiveActivity,
  LiveNetworkStats,
  usePublicMetrics,
} from "@/components/marketing/LiveArcStats";
import { VaultBackground } from "@/components/vault/VaultBackground";
import { VaultHeading } from "@/components/vault/VaultHeading";
import { ctaButton, ghostButton } from "@/lib/vaultStyles";
import { useThemedScreen } from "@/lib/theme";
import {
  rememberExploreSignupIntent,
  trackEvent,
} from "@/lib/analytics";

const section = "relative z-10 px-4";
const container = "mx-auto w-full max-w-[1120px]";

export default function Explore() {
  const { isSignedIn } = useUser();
  const [demoStarted, setDemoStarted] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const metrics = usePublicMetrics();
  useThemedScreen();

  return (
    <div className="relative font-plex">
      <VaultBackground />

      {/* 1. HERO */}
      <section className={`${section} pt-32 pb-20 sm:pt-40`}>
        <div className={`${container} flex flex-col items-center`}>
          <ScrollReveal className="flex flex-col items-center text-center">
            <span className="vault-soft mb-8 inline-flex items-center gap-2.5 rounded-full px-3.5 py-1.5 text-xs text-[var(--v-ink2)]">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--v-ok)] opacity-60" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[var(--v-ok)]" />
              </span>
              Envelo is live on Arc Mainnet.
            </span>

            <VaultHeading
              as="h1"
              size="hero"
              align="center"
              title="Private paperwork."
              accent="Public proof."
            />

            <p className="mx-auto mt-7 max-w-xl text-base leading-relaxed text-[var(--v-muted)] sm:text-lg">
              Envelo seals sensitive invoice details in your browser, anchors
              proof on Arc Mainnet, and lets clients pay in USDC straight to your wallet.
            </p>

            <div className="mt-10">
              {isSignedIn ? (
                <Link
                  href="/dashboard"
                  className={`${ctaButton} h-12 px-7`}
                  data-testid="button-hero-dashboard"
                  onClick={() =>
                    trackEvent("explore_cta_clicked", {
                      location: "hero",
                      action: "open_dashboard",
                    })
                  }
                >
                  Open your dashboard <ArrowRight className="h-4 w-4" />
                </Link>
              ) : (
                <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-center">
                  <Link
                    href="/sign-up"
                    className={`${ctaButton} h-12 px-7`}
                    data-testid="button-hero-signup"
                    onClick={() => {
                      rememberExploreSignupIntent("hero");
                      trackEvent("explore_cta_clicked", {
                        location: "hero",
                        action: "sign_up",
                      });
                    }}
                  >
                    Create your account <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    href="/sign-in"
                    className={`${ghostButton} h-12 px-6 text-sm`}
                    data-testid="button-hero-signin"
                    onClick={() =>
                      trackEvent("explore_cta_clicked", {
                        location: "hero",
                        action: "sign_in",
                      })
                    }
                  >
                    Sign in
                  </Link>
                </div>
              )}
            </div>
          </ScrollReveal>

          <ScrollReveal delay={0.15} className="mt-16 w-full sm:mt-20">
            <div className="mx-auto grid w-full max-w-[500px] gap-5 lg:max-w-none lg:grid-cols-2 lg:items-stretch">
              <SampleInvoice />
              <SampleShielded />
            </div>
            <p className="mt-5 text-center text-xs text-[var(--v-faint)]">
              Both cards are samples. Shielded USDC is not live yet.
            </p>
          </ScrollReveal>
        </div>
      </section>

      {/* 2. HOW IT WORKS LINK */}
      <section className={`${section} pb-20`}>
        <div className={container}>
          <ScrollReveal className="flex flex-col items-center gap-4 text-center">
            <p className="vault-eyebrow">Live on Arc Mainnet</p>
            <Link
              href="/how-it-works"
              className="group inline-flex items-center gap-2 text-sm text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
            >
              Read how it works
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
            </Link>
          </ScrollReveal>
        </div>
      </section>

      {/* 3. SEALED IN YOUR BROWSER */}
      <section className={`${section} py-12`}>
        <div className={container}>
          <ScrollReveal>
            <div className="vault-card grid grid-cols-[minmax(0,1fr)] items-center gap-12 p-7 sm:p-12 lg:grid-cols-2 lg:p-14">
              <div>
                <VaultHeading
                  eyebrow="01 · Seal"
                  title="Sealed shut"
                  accent="in your browser."
                />
                <p className="mt-6 text-base leading-relaxed text-[var(--v-muted)]">
                  Envelo encrypts locally using{" "}
                  <strong className="font-medium text-[var(--v-ink)]">
                    browser-side AES-256-GCM sealing
                  </strong>
                  . The sealed invoice body is locked before it ever leaves
                  your device.
                </p>
                <ul className="mt-8 space-y-5 border-t border-[var(--v-line)] pt-8">
                  <Point icon={<Database className="h-4 w-4" />}>
                    The invoice body reaches our server as ciphertext. Line
                    items, notes, and other sealed details remain unreadable to
                    Envelo.
                  </Point>
                  <Point icon={<KeyRound className="h-4 w-4" />}>
                    Envelope keys are generated locally and wrapped for each
                    authorized viewer. Limited workflow metadata stays visible
                    so the invoice can be routed and settled.
                  </Point>
                </ul>
              </div>

              <div className="relative">
                <div className="overflow-hidden rounded-2xl border border-[var(--v-line)] bg-[#08080a] shadow-[var(--v-card-shadow)]">
                  <div className="flex items-center gap-1.5 border-b border-white/[0.06] px-4 py-3">
                    <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
                    <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
                    <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
                    <span className="ml-3 font-plexmono text-[10px] uppercase tracking-[0.2em] text-white/40">
                      seal.ts
                    </span>
                  </div>
                  <pre className="overflow-x-auto p-5 font-plexmono text-[11px] leading-[1.9] text-white/60 sm:text-xs">
                    <code>
                      <span className="text-white/30">{"// seal before it leaves the device"}</span>
                      {"\n"}
                      <span className="text-white/85">const</span>
                      {" { sealed, fingerprint } = "}
                      <span className="text-white/85">await</span>
                      {" envelo."}
                      <span className="text-[#b9b1ff]">seal</span>
                      {"({\n  invoice: draft,\n  cipher: "}
                      <span className="text-emerald-300/80">&quot;AES-256-GCM&quot;</span>
                      {",\n});\n\n"}
                      <span className="text-white/85">await</span>
                      {" arc."}
                      <span className="text-[#b9b1ff]">anchor</span>
                      {"(fingerprint); "}
                      <span className="text-white/30">{"// SHA-256 → Arc"}</span>
                      {"\n"}
                      <span className="text-white/85">await</span>
                      {" envelo."}
                      <span className="text-[#b9b1ff]">send</span>
                      {"(sealed); "}
                      <span className="text-white/30">{"// ciphertext only"}</span>
                    </code>
                  </pre>
                </div>

                <div className="vault-card mt-4 p-5 sm:ml-auto sm:w-[300px]">
                  <p className="vault-eyebrow mb-3 text-[9.5px]">Envelope status</p>
                  <dl className="space-y-2.5 text-xs">
                    <StatusRow label="Sealed body" value="AES-256-GCM" />
                    <StatusRow label="Arc anchor" value="SHA-256 · on Arc" />
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-[var(--v-muted)]">Settlement</dt>
                      <dd className="rounded-full bg-[color-mix(in_srgb,var(--v-ok)_14%,transparent)] px-2 py-0.5 text-[10px] font-medium text-[var(--v-ok)]">
                        USDC on Arc
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* 4. PROOF + SETTLEMENT */}
      <section className={`${section} py-12`}>
        <div className={`${container} grid gap-6 lg:grid-cols-2`}>
          <ScrollReveal delay={0.05} className="h-full">
            <article className="vault-card flex h-full flex-col p-7 sm:p-10">
              <div className="relative mb-10 flex h-44 items-center justify-center">
                <div className="absolute h-40 w-40 rounded-full border border-[var(--v-line)]" />
                <div className="absolute h-28 w-28 rounded-full border border-[var(--v-line2)]" />
                <div className="absolute h-40 w-40 animate-[spin_24s_linear_infinite]">
                  <span className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-[var(--v-icon)]" />
                </div>
                <div className="vault-status-tile flex h-16 w-16 items-center justify-center rounded-2xl">
                  <Fingerprint className="h-7 w-7 text-[var(--v-icon)]" />
                </div>
              </div>
              <VaultHeading eyebrow="02 · Anchor" title="The digital" accent="wax seal." />
              <p className="mt-5 text-sm leading-relaxed text-[var(--v-muted)]">
                How do you prove a private document wasn&apos;t altered? Before
                encryption, Envelo generates a{" "}
                <strong className="font-medium text-[var(--v-ink)]">SHA-256 fingerprint</strong>{" "}
                of the plaintext invoice and anchors it directly on the Arc
                blockchain.
              </p>
              <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
                Before payment, Envelo checks that Arc holds the same
                fingerprint as the sealed invoice record. After an authorized
                viewer opens and decrypts the invoice, the separate Verify
                action recomputes its fingerprint against both records.
              </p>
              <div className="mt-auto pt-8">
                <span className="vault-soft inline-flex items-center gap-2 rounded-full px-3 py-1.5 font-plexmono text-[10px] text-[var(--v-muted)]">
                  0x8f3a9b2e4c…
                  <span className="uppercase tracking-[0.2em] text-[var(--v-icon)]">SHA-256</span>
                </span>
              </div>
            </article>
          </ScrollReveal>

          <ScrollReveal delay={0.15} className="h-full">
            <article className="vault-card flex h-full flex-col p-7 sm:p-10">
              <div className="relative mb-10 flex h-44 items-center justify-center">
                <div className="w-full max-w-[290px] space-y-3">
                  <div className="vault-soft flex items-center justify-between rounded-xl px-4 py-3">
                    <span className="flex items-center gap-2.5 text-xs text-[var(--v-muted)]">
                      <Coins className="h-4 w-4 text-[var(--v-icon)]" />
                      Invoice settled
                    </span>
                    <span className="font-plexmono text-xs text-[var(--v-ink)]">12.50 USDC</span>
                  </div>
                  <div className="vault-soft ml-8 flex items-center justify-between rounded-xl px-4 py-3">
                    <span className="flex items-center gap-2.5 text-xs text-[var(--v-muted)]">
                      <Anchor className="h-4 w-4 text-[var(--v-icon)]" />
                      Anchor fee
                    </span>
                    <span className="font-plexmono text-xs text-[var(--v-ink)]">paid by Envelo</span>
                  </div>
                </div>
              </div>
              <VaultHeading eyebrow="03 · Settle" title="Transparent" accent="settlement." />
              <p className="mt-5 text-sm leading-relaxed text-[var(--v-muted)]">
                Payments settle in{" "}
                <strong className="font-medium text-[var(--v-ink)]">real USDC</strong>{" "}
                on Arc Mainnet, sent from the client&apos;s own wallet straight
                to the sender&apos;s linked payout wallet.
              </p>
              <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
                Envelo pays the small anchor fee and never holds the payment
                funds. Want to try it first? Turn on testnet in Wallet settings
                and use free test USDC.
              </p>
              <div className="mt-auto pt-8">
                <Link
                  href="/how-it-works"
                  className="group inline-flex items-center gap-1.5 text-sm font-medium text-[var(--v-icon)] transition-colors hover:text-[var(--v-ink)]"
                >
                  See the gas economics
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                </Link>
              </div>
            </article>
          </ScrollReveal>
        </div>
      </section>

      {/* 5. LIVE ON ARC */}
      <section className={`${section} py-24`}>
        <div className={container}>
          <ScrollReveal>
            <div className="mb-12 grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
              <VaultHeading
                eyebrow="Live numbers"
                title="Privacy for the details."
                accent="Proof for everyone."
              />
              <p className="max-w-xs text-sm leading-relaxed text-[var(--v-muted)] lg:pb-2">
                Every sealed invoice keeps its details private while its
                integrity stays publicly checkable on Arc.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)]">
            <ScrollReveal delay={0.05}>
              <div className="vault-card vault-pay p-7 sm:p-9">
                <p className="vault-eyebrow">Paid on Arc Mainnet</p>
                <p
                  className="vault-amount mt-5 font-serif text-[52px] font-light leading-none tracking-[-0.03em] sm:text-[64px]"
                  data-testid="text-invoices-paid"
                >
                  {metrics.data ? metrics.data.totals.invoicesPaid.toLocaleString("en-US") : "—"}
                </p>
                <p className="mt-3 text-sm text-[var(--v-muted)]">Invoices paid in USDC through Envelo, all time.</p>
                <dl className="mt-8 grid grid-cols-2 gap-3 border-t border-[var(--v-line)] pt-6">
                  <BigStat
                    label="Invoices anchored"
                    value={metrics.data ? metrics.data.totals.invoicesAnchored.toLocaleString("en-US") : "—"}
                  />
                  <BigStat
                    label="Total USDC"
                    value={<span className="inline-block translate-y-[0.2em]"><HiddenAmount /></span>}
                  />
                </dl>
                <div className="mt-8 flex flex-wrap gap-2">
                  {["AES-256-GCM", "SHA-256", "USDC", "Arc Mainnet", "Chain 5042"].map((chip) => (
                    <span
                      key={chip}
                      className="rounded-full border border-[var(--v-line)] px-3 py-1 font-plexmono text-[10px] text-[var(--v-muted)]"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              </div>
            </ScrollReveal>

            <div className="space-y-6">
              <ScrollReveal delay={0.12}>
                <div className="vault-card p-7">
                  <LiveNetworkStats data={metrics.data} isError={metrics.isError} />
                  <Link
                    href="/how-it-works"
                    className={`${ghostButton} w-full`}
                  >
                    View how anchoring works
                    <ArrowRight className="ml-2 h-3.5 w-3.5" />
                  </Link>
                </div>
              </ScrollReveal>
              <ScrollReveal delay={0.2}>
                <div className="vault-card p-7">
                  <LiveActivity data={metrics.data} isError={metrics.isError} />
                </div>
              </ScrollReveal>
            </div>
          </div>
        </div>
      </section>

      {/* 6. DEMO */}
      <section className={`${section} py-20`}>
        <div className={`${container} space-y-10`}>
          <ScrollReveal>
            <VaultHeading
              align="center"
              eyebrow="60-second walkthrough"
              title="See Envelo"
              accent="in action."
              intro="Press play for a 60-second walkthrough of the complete invoice and payment flow."
            />
          </ScrollReveal>

          <ScrollReveal delay={0.15}>
            <div className="vault-card group p-2">
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[18px] border border-[var(--v-line)] bg-[#050505] sm:aspect-video">
                {!demoStarted ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDemoStarted(true);
                      trackEvent("explore_demo_opened", {
                        location: "demo_section",
                        action: "play_inline",
                      });
                    }}
                    aria-label="Play the Envelo demo video"
                    data-testid="button-demo-play"
                    className="absolute inset-0 z-10 flex h-full w-full flex-col items-center justify-center gap-6"
                  >
                    <span className="vault-cta relative flex h-20 w-20 items-center justify-center rounded-full transition-transform duration-300 group-hover:scale-105">
                      <Play className="h-8 w-8 translate-x-0.5" fill="currentColor" />
                    </span>
                    <span className="relative space-y-1.5 text-center">
                      <span className="block font-serif text-2xl font-semibold text-white">Watch the demo</span>
                      <span className="block text-sm text-white/60">
                        Seal, anchor, pay, share, and verify - in 60 seconds.
                      </span>
                    </span>
                  </button>
                ) : (
                  <>
                    {!iframeLoaded && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/60 border-r-transparent" />
                      </div>
                    )}
                    <iframe
                      src="/demo-video/"
                      title="Envelo Interactive Demo"
                      className={`absolute inset-0 z-10 h-full w-full border-0 transition-opacity duration-500 ${
                        iframeLoaded ? "opacity-100" : "opacity-0"
                      }`}
                      allow="autoplay; clipboard-write"
                      onLoad={() => setIframeLoaded(true)}
                      data-testid="iframe-demo"
                    />
                  </>
                )}
              </div>
            </div>

            <div className="mt-6 flex justify-center">
              <a
                href="/demo-video/"
                target="_blank"
                rel="noopener noreferrer"
                className="group inline-flex items-center gap-2 text-sm text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
                data-testid="link-demo-new-tab"
                onClick={() =>
                  trackEvent("explore_demo_opened", {
                    location: "demo_section",
                    action: "new_tab",
                  })
                }
              >
                Open demo in new tab
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </a>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* 7. TRUST BOUNDARY */}
      <section className={`${section} py-20`}>
        <div className={`${container} space-y-12`}>
          <ScrollReveal className="mx-auto max-w-2xl text-center">
            <p className="vault-eyebrow mb-4">Who sees what</p>
            <h2 className="font-serif text-[30px] font-semibold leading-[1.1] tracking-[-0.015em] sm:text-[40px]">
              The Trust Boundary
            </h2>
            <p className="mt-5 text-base leading-relaxed text-[var(--v-muted)] sm:text-lg">
              No one layer has the full picture. Your privacy relies on strict
              separation of concerns between your device, our servers, and the
              Arc blockchain.
            </p>
          </ScrollReveal>

          <div className="grid gap-6 lg:grid-cols-3">
            <TrustCard n="01" icon={<KeyRound className="h-5 w-5" />} title="Your Browser" delay={0.05}>
              Authorized browsers are where the sealed document is opened
              and private envelope keys live. We provide a
              passphrase-locked, browser-generated download for backup. If
              you lose the backup and passphrase, they cannot be reset.
              After a key reset, someone who can still open an old invoice
              must re-share it with your new key.
            </TrustCard>
            <TrustCard n="02" icon={<Database className="h-5 w-5" />} title="Our Server" delay={0.12}>
              Stores the encrypted invoice body and wrapped keys, plus the
              invoice number, amount, due date, parties, status, and
              fingerprint needed to run the workflow. It cannot read sealed
              fields such as line items or notes. You can grant and revoke
              viewers, though revocation cannot erase data already read.
            </TrustCard>
            <TrustCard n="03" icon={<Fingerprint className="h-5 w-5" />} title="Arc networks" delay={0.2}>
              Records the fingerprint and anchor time, then wallet
              addresses, payment status, and amount when settled. Invoices
              live on Arc Mainnet, Chain ID 5042. Envelo pays the small anchor
              fee, and clients pay USDC from their own wallet straight to the
              sender&apos;s linked payout wallet. An optional testnet sandbox
              (Arc Testnet, Chain ID 5042002, free test USDC) is there for
              trying Envelo out.
            </TrustCard>
          </div>
        </div>
      </section>

      {/* 8. SHIELDED USDC */}
      <section className={`${section} py-12`}>
        <ScrollReveal>
          <div className={`${container} vault-card relative overflow-hidden p-8 sm:p-14`}>
            <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[var(--v-glow)] opacity-70 blur-3xl" />
            <div className="relative grid gap-10 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
              <div className="max-w-2xl">
                <span className="vault-soft mb-6 inline-flex items-center gap-2 rounded-full px-3 py-1.5 font-plexmono text-[10px] uppercase tracking-[0.2em] text-[var(--v-ink2)]">
                  <EyeOff className="h-3.5 w-3.5" />
                  Coming soon
                </span>
                <h2 className="font-serif text-[30px] font-semibold leading-[1.1] tracking-[-0.015em] sm:text-[40px]">
                  Shielded USDC.
                  <span className="block vault-accent">Not live yet.</span>
                </h2>
                <p className="mt-5 text-base leading-relaxed text-[var(--v-muted)] sm:text-lg">
                  Sealed invoice-body details such as line items and notes remain
                  private to authorized viewers, while the settlement stays
                  visible on the invoice&apos;s block explorer. Shielded USDC is
                  coming soon, pending
                  Arc&apos;s official support for confidential transfers.
                </p>
              </div>
              <div className="vault-status-tile hidden h-28 w-28 items-center justify-center rounded-3xl lg:flex">
                <Lock className="h-10 w-10 text-[var(--v-icon)]" />
              </div>
            </div>
          </div>
        </ScrollReveal>
      </section>

      {/* 9. FINAL CTA */}
      <section className={`${section} py-28`}>
        <ScrollReveal className="mx-auto max-w-2xl text-center">
          <VaultHeading
            align="center"
            title="Ready to seal"
            accent="your first invoice?"
            intro="Send a private invoice with public proof on Arc Mainnet."
          />
          {isSignedIn ? (
            <div className="mt-10 flex justify-center">
              <Link
                href="/dashboard"
                className={`${ctaButton} h-13 px-8 py-3.5`}
                data-testid="button-cta-dashboard"
                onClick={() =>
                  trackEvent("explore_cta_clicked", {
                    location: "final",
                    action: "open_dashboard",
                  })
                }
              >
                Open your dashboard
              </Link>
            </div>
          ) : (
            <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/sign-up"
                className={`${ctaButton} w-full px-8 py-3.5 sm:w-auto`}
                data-testid="button-cta-signup"
                onClick={() => {
                  rememberExploreSignupIntent("final");
                  trackEvent("explore_cta_clicked", {
                    location: "final",
                    action: "sign_up",
                  });
                }}
              >
                Create your account
              </Link>
              <Link
                href="/sign-in"
                className={`${ghostButton} w-full px-7 py-3.5 text-sm sm:w-auto`}
                data-testid="button-cta-signin"
                onClick={() =>
                  trackEvent("explore_cta_clicked", {
                    location: "final",
                    action: "sign_in",
                  })
                }
              >
                Sign in
              </Link>
            </div>
          )}
        </ScrollReveal>
      </section>

      <SiteFooter />
    </div>
  );
}

/** A sample of the real invoice screen, as decoration: nothing here is clickable. */
function SampleInvoice() {
  return (
    <div className="relative h-full w-full" aria-hidden="true">
      <div className="vault-card flex h-full flex-col p-6 sm:p-7">
        <div className="flex items-start justify-between gap-3">
          <p className="vault-eyebrow text-[10px]">Sealed invoice · Live on Arc</p>
          <span className="vault-soft shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] text-[var(--v-ink2)]">Awaiting Payment</span>
        </div>
        <p className="mt-4 font-serif text-[26px] font-semibold leading-[1.12]">
          Nila Studio
          <span className="block vault-accent">requests a payment.</span>
        </p>
        <p className="mt-5 flex items-baseline gap-2">
          <span className="vault-amount font-serif text-[52px] font-light leading-none tracking-[-0.03em]">1,500.00</span>
          <span className="font-plexmono text-xs tracking-[0.14em] text-[var(--v-muted)]">USDC</span>
        </p>
        <div className="vault-sealed mt-6 flex items-center gap-3 rounded-2xl p-3.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--v-line)] bg-[var(--v-card)] text-[var(--v-icon)]">
            <Lock className="h-4 w-4" />
          </span>
          <span className="text-[13px] text-[var(--v-ink2)]">
            Line items and notes are sealed
            <span className="block text-xs text-[var(--v-muted)]">Only Nila Studio and Coral Labs can open them.</span>
          </span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[
            ["Sealed", "0x8f3a…c42a"],
            ["Anchored", "tx 0x3c91…7b19"],
          ].map(([t, s]) => (
            <span key={t} className="vault-soft rounded-xl px-3 py-2.5">
              <span className="flex items-center gap-1.5 text-xs font-medium">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--v-ok)]" /> {t}
              </span>
              <span className="mt-0.5 block truncate font-plexmono text-[10px] text-[var(--v-muted)]">{s}</span>
            </span>
          ))}
          <span className="vault-pending rounded-xl px-3 py-2.5">
            <span className="flex items-center gap-1.5 text-xs font-medium">
              <span className="vault-pending-dot h-1.5 w-1.5 rounded-full border border-[var(--v-muted)]" /> Paid
            </span>
            <span className="mt-0.5 block font-plexmono text-[10px] text-[var(--v-muted)]">waiting</span>
          </span>
        </div>

        <div className="flex-1" />
        <div className="mt-6 border-t border-[var(--v-line)] pt-6">
        <div className="flex items-center gap-3">
          <span className="vault-status-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
            <Wallet className="h-4.5 w-4.5 text-[var(--v-icon)]" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Pay from your wallet</p>
            <p className="text-xs text-[var(--v-muted)]">Straight to Nila Studio · Arc gas from your wallet</p>
          </div>
        </div>
        <span className="vault-cta mt-4 flex h-12 items-center justify-center rounded-full text-sm font-semibold">
          Review &amp; pay 1,500.00 USDC
        </span>
        </div>
      </div>
    </div>
  );
}

/** A preview of the planned Shielded USDC flow, as decoration: not live, nothing here is clickable. */
function SampleShielded() {
  return (
    <div className="relative h-full w-full" aria-hidden="true">
      <div className="vault-card flex h-full flex-col p-6 sm:p-7">
        <div className="flex items-start justify-between gap-3">
          <p className="vault-eyebrow text-[10px]">Shielded USDC · Coming soon</p>
          <span className="vault-soft shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] text-[var(--v-ink2)]">Not live yet</span>
        </div>
        <p className="mt-4 font-serif text-[26px] font-semibold leading-[1.12]">
          Pay from a
          <span className="block vault-accent">shielded balance.</span>
        </p>
        <p className="mt-5 flex items-center gap-3">
          <Lock className="h-7 w-7 text-[var(--v-faint)]" />
          <span className="font-serif text-[40px] font-light leading-[52px] tracking-[-0.02em] text-[var(--v-faint)]">Not available</span>
        </p>
        <div className="vault-sealed mt-6 flex items-center gap-3 rounded-2xl p-3.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--v-line)] bg-[var(--v-card)] text-[var(--v-icon)]">
            <EyeOff className="h-4 w-4" />
          </span>
          <span className="text-[13px] text-[var(--v-ink2)]">
            Waiting on Arc confidential transfers
            <span className="block text-xs text-[var(--v-muted)]">Arc has described them as a future capability. Balances are public today.</span>
          </span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[
            ["Shield", "planned"],
            ["Pay", "planned"],
            ["On Arc", "not yet"],
          ].map(([t, s]) => (
            <span key={t} className="vault-pending rounded-xl px-3 py-2.5">
              <span className="flex items-center gap-1.5 text-xs font-medium">
                <span className="vault-pending-dot h-1.5 w-1.5 rounded-full border border-[var(--v-muted)]" /> {t}
              </span>
              <span className="mt-0.5 block font-plexmono text-[10px] text-[var(--v-muted)]">{s}</span>
            </span>
          ))}
        </div>

        <div className="flex-1" />
        <div className="mt-6 border-t border-[var(--v-line)] pt-6">
          <div className="flex items-center gap-3">
            <span className="vault-status-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
              <Shield className="h-4.5 w-4.5 text-[var(--v-icon)]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Shield USDC from your wallet</p>
              <p className="text-xs text-[var(--v-muted)]">When Arc releases official support · moves no funds today</p>
            </div>
          </div>
          <span className="vault-soft mt-4 flex h-12 items-center justify-center gap-2 rounded-full text-sm font-medium text-[var(--v-faint)]">
            <Lock className="h-4 w-4" /> Shield USDC (Soon)
          </span>
        </div>
      </div>
    </div>
  );
}

function Point({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-4">
      <span className="vault-soft mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--v-icon)]">
        {icon}
      </span>
      <span className="text-sm leading-relaxed text-[var(--v-muted)]">{children}</span>
    </li>
  );
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-[var(--v-muted)]">{label}</dt>
      <dd className="font-plexmono text-[10px] text-[var(--v-ink2)]">{value}</dd>
    </div>
  );
}

function BigStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="vault-soft flex flex-col rounded-2xl p-4">
      <dt className="vault-eyebrow text-[9.5px]">{label}</dt>
      <dd className="mt-auto pt-2 font-serif text-3xl font-light">{value}</dd>
    </div>
  );
}

function TrustCard({
  n,
  icon,
  title,
  delay,
  children,
}: {
  n: string;
  icon: ReactNode;
  title: string;
  delay: number;
  children: ReactNode;
}) {
  return (
    <ScrollReveal delay={delay} className="h-full">
      <article className="vault-card h-full p-7 sm:p-8">
        <div className="flex items-center justify-between">
          <span className="vault-status-tile flex h-11 w-11 items-center justify-center rounded-xl text-[var(--v-icon)]">
            {icon}
          </span>
          <span className="font-plexmono text-xs tracking-[0.3em] text-[var(--v-faint)]">{n}</span>
        </div>
        <h3 className="mt-6 font-serif text-xl font-semibold">{title}</h3>
        <p className="mt-3 text-sm leading-relaxed text-[var(--v-muted)]">{children}</p>
      </article>
    </ScrollReveal>
  );
}
