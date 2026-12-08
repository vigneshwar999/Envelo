import { useEffect, type ReactNode } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { ScrollReveal } from "@/components/marketing/ScrollReveal";
import { VaultBackground } from "@/components/vault/VaultBackground";
import { VaultHeading } from "@/components/vault/VaultHeading";
import { useThemedScreen } from "@/lib/theme";

export type LegalSection = {
  heading: string;
  body: ReactNode;
};

/**
 * Shared Night Vault scaffold for the long-form public pages (How it works,
 * Terms, Privacy): an eyebrow and upright serif title, a plain-language
 * summary card, numbered sections in one readable column, and the footer.
 */
export function LegalPageLayout({
  badgeIcon: BadgeIcon,
  badgeLabel,
  title,
  accent,
  titleTestId,
  intro,
  lastUpdated,
  summaryTitle = "The short version",
  summaryItems,
  sections,
  afterSections,
}: {
  badgeIcon: LucideIcon;
  badgeLabel: string;
  title: string;
  /** Optional second headline line, shown upright in the accent colour. */
  accent?: string;
  titleTestId: string;
  intro: string;
  lastUpdated: string;
  summaryTitle?: string;
  summaryItems: ReactNode[];
  sections: LegalSection[];
  afterSections?: ReactNode;
}) {
  useThemedScreen();

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} | Envelo`;
    return () => {
      document.title = previousTitle;
    };
  }, [title]);

  return (
    <div className="relative w-full font-plex">
      <VaultBackground />

      {/* HERO */}
      <section className="relative z-10 px-4 pb-14 pt-32 sm:pb-16 sm:pt-40">
        <ScrollReveal className="mx-auto max-w-3xl">
          <span className="vault-soft mb-8 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-plexmono text-[10.5px] uppercase tracking-[0.18em] text-[var(--v-ink2)]">
            <BadgeIcon className="h-3.5 w-3.5 text-[var(--v-icon)]" aria-hidden="true" />
            {badgeLabel}
          </span>
          <VaultHeading
            as="h1"
            size="page"
            title={title}
            accent={accent}
            testId={titleTestId}
          />
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-[var(--v-muted)] sm:text-lg">
            {intro}
          </p>
          <p className="vault-eyebrow mt-6 text-[10px]">Last updated {lastUpdated}</p>
        </ScrollReveal>
      </section>

      {/* SUMMARY CARD */}
      <section className="relative z-10 px-4">
        <ScrollReveal className="mx-auto max-w-3xl">
          <div className="vault-card rounded-[22px] p-6 sm:p-8">
            <h2 className="vault-eyebrow mb-6">{summaryTitle}</h2>
            <ul className="space-y-4">
              {summaryItems.map((item, index) => (
                <li key={index} className="flex items-start gap-3.5">
                  <span
                    className="vault-soft mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                    aria-hidden="true"
                  >
                    <Check className="h-3.5 w-3.5 text-[var(--v-ok)]" />
                  </span>
                  <span className="text-[15px] leading-relaxed text-[var(--v-ink2)] [&_strong]:font-semibold [&_strong]:text-[var(--v-ink)]">
                    {item}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-7 border-t border-[var(--v-line)] pt-5 text-sm leading-relaxed text-[var(--v-faint)]">
              The summary is here to help; the full text below is what applies.
            </p>
          </div>
        </ScrollReveal>
      </section>

      {/* SECTIONS */}
      <section className="relative z-10 px-4 pb-24 pt-16 sm:pb-28 sm:pt-20">
        <div className="mx-auto max-w-3xl space-y-14">
          {sections.map((section, index) => (
            <ScrollReveal key={section.heading}>
              <article>
                <div className="flex items-baseline gap-4 sm:gap-5">
                  <span className="font-plexmono text-xs tracking-[0.14em] text-[var(--v-faint)]">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h2 className="font-serif text-[26px] font-semibold leading-tight tracking-[-0.01em] text-[var(--v-ink)] sm:text-[30px]">
                    {section.heading}
                  </h2>
                </div>
                <div className="mt-5 space-y-4 border-l border-[var(--v-line)] pl-5 text-[15px] leading-relaxed text-[var(--v-muted)] sm:ml-[9px] sm:pl-[calc(1.25rem+9px)] sm:text-base [&_a]:text-[var(--v-ink)] [&_li]:leading-relaxed [&_strong]:font-semibold [&_strong]:text-[var(--v-ink)] [&_ul]:list-disc [&_ul]:space-y-3 [&_ul]:pl-5 [&_li]:marker:text-[var(--v-faint)]">
                  {section.body}
                </div>
              </article>
            </ScrollReveal>
          ))}
        </div>
      </section>

      {afterSections}

      <SiteFooter />
    </div>
  );
}
