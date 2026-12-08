import { Link } from "wouter";
import { useUser } from "@clerk/react";
import { ShieldCheck } from "lucide-react";
import { VaultHeading } from "@/components/vault/VaultHeading";
import { ctaButton, ghostButton } from "@/lib/vaultStyles";
import { ScrollReveal } from "@/components/marketing/ScrollReveal";
import {
  LegalPageLayout,
  type LegalSection,
} from "@/components/marketing/LegalPageLayout";
import { trackEvent } from "@/lib/analytics";

const linkClass =
  "font-medium text-foreground underline-offset-4 hover:underline transition-colors";

const sections: LegalSection[] = [
  {
    heading: "Seal the invoice",
    body: (
      <>
        <p>
          When you create an invoice, the sensitive fields - line items,
          descriptions, and notes - are encrypted{" "}
          <strong>inside your browser</strong> with AES-256-GCM before anything
          is sent to us.
        </p>
        <p>
          What Envelo receives is the sealed ciphertext plus the workflow
          details needed to run the invoice: its number, amount, due date,
          parties, status, and fingerprint.{" "}
          <strong>The server cannot read the sealed fields.</strong> Not
          &ldquo;does not&rdquo; - cannot.
        </p>
      </>
    ),
  },
  {
    heading: "Share it privately",
    body: (
      <>
        <p>
          Every invoice has its own document key. To share the invoice, Envelo
          wraps that key separately for each approved viewer using the
          viewer&rsquo;s public key. Only a browser holding the matching
          private key can unseal the contents.
        </p>
        <p>
          Your private envelope key lives in your browser and nowhere else. To
          use a second device, you download a passphrase-protected backup from
          the Dashboard and restore it there.{" "}
          <strong>
            Envelo never receives your private key or your backup passphrase
          </strong>{" "}
          - which also means we cannot recover them for you if both are
          lost.
        </p>
      </>
    ),
  },
  {
    heading: "Anchor the fingerprint",
    body: (
      <>
        <p>
          Before sealing, Envelo computes a SHA-256 fingerprint of the invoice
          - a digital wax stamp. Change one character in the document and
          the fingerprint changes completely.
        </p>
        <p>
          That fingerprint is anchored in our registry contract on the Arc
          network the invoice was created on: <strong>Arc Mainnet</strong>,
          or <strong>Arc Testnet</strong> for test invoices. An approved viewer
          can unseal the invoice, recompute the fingerprint locally, and
          compare it with the onchain record. If they match, the document is
          exactly what was sealed - no trust in Envelo required.
        </p>
      </>
    ),
  },
  {
    heading: "Settle in USDC",
    body: (
      <>
        <p>
          Payments use real USDC on Arc Mainnet. The client pays from their
          own browser wallet straight to the sender&apos;s linked payout
          wallet. Envelo pays the small anchor fee and never holds the funds.
          Both sides can check settlement on the invoice&apos;s block
          explorer.
        </p>
        <ul>
          <li>
            <strong>Want to try it first?</strong> Turn on{" "}
            <strong>Show testnet</strong> in Wallet settings to create test invoices
            on Arc Testnet with free test USDC and a built-in wallet. Test
            USDC has no real-world value.
          </li>
          <li>
            Payment amounts and wallet addresses are public onchain.
          </li>
          <li>
            Shielded transfers are not available yet - making the payment
            itself confidential requires official network support, and we will
            adopt it when it exists.
          </li>
        </ul>
      </>
    ),
  },
  {
    heading: "What's private, what's public",
    body: (
      <>
        <p>One honest picture of where every piece of data sits:</p>
        <ul>
          <li>
            <strong>Private to key holders:</strong> the sealed fields -
            line items, descriptions, and notes. Readable only by you and the
            viewers you approve.
          </li>
          <li>
            <strong>Visible to Envelo and counterparties:</strong> workflow
            details - invoice number, amount, due date, parties, and
            status. We need these to run the service.
          </li>
          <li>
            <strong>Visible to everyone:</strong> the onchain records -
            fingerprints, paid status, and the payment transactions with
            wallet addresses and amounts.
          </li>
        </ul>
        <p>
          The{" "}
          <Link href="/terms" className={linkClass}>
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className={linkClass}>
            Privacy Policy
          </Link>{" "}
          spell out the same picture in more detail.
        </p>
      </>
    ),
  },
];

export default function HowItWorks() {
  const { isSignedIn } = useUser();

  return (
    <LegalPageLayout
      badgeIcon={ShieldCheck}
      badgeLabel="The Mechanics of Trust"
      title="How Envelo works."
      accent="Sealed, anchored, settled."
      titleTestId="text-how-it-works-title"
      intro="Envelo encrypts sensitive invoice details in your browser, then anchors a verifiable fingerprint on Arc Mainnet. The document stays sealed; the proof remains public."
      lastUpdated="September 1, 2026"
      summaryItems={[
        <>
          Sensitive fields are <strong>encrypted in your browser</strong>{" "}
          before anything is sent. Envelo stores ciphertext it cannot read.
        </>,
        <>
          Your envelope key stays with you. Sharing an invoice wraps its key
          for each approved viewer -{" "}
          <strong>we never see private keys</strong>.
        </>,
        <>
          A SHA-256 fingerprint of every invoice is{" "}
          <strong>anchored on its selected Arc network</strong>, so anyone can verify the
          document never changed.
        </>,
        <>
          Payments are public USDC transactions on Arc Mainnet. Amounts and
          addresses are{" "}
          <strong>visible onchain</strong>.
        </>,
      ]}
      sections={sections}
      afterSections={
        <section className="relative z-10 px-4 pb-24 sm:pb-28">
          <ScrollReveal className="vault-card mx-auto max-w-3xl rounded-[26px] px-6 py-12 text-center sm:px-12 sm:py-14">
            <VaultHeading
              align="center"
              size="section"
              title="Ready to seal"
              accent="your first invoice?"
              intro="Keep sensitive billing details private while preserving a verifiable onchain trail."
            />

            {isSignedIn ? (
              <div className="mt-9 flex justify-center">
                <Link
                  href="/dashboard"
                  className={`${ctaButton} h-12 px-7`}
                  data-testid="button-cta-dashboard"
                  onClick={() =>
                    trackEvent("how_it_works_cta_clicked", {
                      action: "open_dashboard",
                    })
                  }
                >
                  Open your dashboard
                </Link>
              </div>
            ) : (
              <div className="mt-9 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
                <Link
                  href="/sign-up"
                  className={`${ctaButton} h-12 px-7`}
                  data-testid="button-cta-signup"
                  onClick={() => {
                    trackEvent("how_it_works_cta_clicked", {
                      action: "sign_up",
                    });
                  }}
                >
                  Create your account
                </Link>
                <Link
                  href="/sign-in"
                  className={`${ghostButton} h-12 px-6 text-sm`}
                  data-testid="button-cta-signin"
                  onClick={() =>
                    trackEvent("how_it_works_cta_clicked", {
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
      }
    />
  );
}
