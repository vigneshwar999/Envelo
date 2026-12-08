import type { ReactNode } from 'react';

type Size = 'hero' | 'page' | 'section';

const titleSize: Record<Size, string> = {
  hero: 'text-[42px] sm:text-[64px] lg:text-[76px] leading-[1.02] tracking-[-0.025em]',
  page: 'text-[32px] sm:text-[44px] leading-[1.08] tracking-[-0.02em]',
  section: 'text-[30px] sm:text-[40px] leading-[1.1] tracking-[-0.015em]',
};

/**
 * The Night Vault heading: a spaced mono eyebrow, then an upright serif
 * title whose second line is the accent colour (silver in dark, Royal
 * Violet in light). Never italic.
 */
export function VaultHeading({
  eyebrow,
  title,
  accent,
  intro,
  as: Tag = 'h2',
  size = 'section',
  align = 'left',
  id,
  testId,
  className = '',
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  accent?: ReactNode;
  intro?: ReactNode;
  as?: 'h1' | 'h2';
  size?: Size;
  align?: 'left' | 'center';
  id?: string;
  testId?: string;
  className?: string;
}) {
  const centered = align === 'center';
  return (
    <div className={`${centered ? 'mx-auto text-center' : ''} ${className}`}>
      {eyebrow && <p className="vault-eyebrow mb-4">{eyebrow}</p>}
      <Tag id={id} data-testid={testId} className={`font-serif font-semibold text-balance ${titleSize[size]}`}>
        {title}
        {accent && <span className="block vault-accent">{accent}</span>}
      </Tag>
      {intro && (
        <p
          className={`mt-5 text-base leading-relaxed text-[var(--v-muted)] sm:text-lg text-balance ${
            centered ? 'mx-auto max-w-2xl' : 'max-w-xl'
          }`}
        >
          {intro}
        </p>
      )}
    </div>
  );
}
