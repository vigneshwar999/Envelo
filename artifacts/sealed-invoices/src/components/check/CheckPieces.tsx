import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { format } from 'date-fns';
import type { VerifiedVersion } from '@/lib/checkPage';
import { ghostButton } from '@/lib/vaultStyles';
import { shortHash } from '@/lib/vaultFormat';

export const day = (iso: string) => format(new Date(iso), 'd MMM yyyy');

/** The server's own words when it sent some, otherwise the fallback. */
export function errorText(err: unknown, fallback: string): string {
  const data = (err as { data?: { error?: unknown } } | null)?.data;
  return typeof data?.error === 'string' ? data.error : fallback;
}

/**
 * A whole address, never shortened: comparing only the ends is what address
 * poisoning counts on. Set in groups of four so it can be read out. With
 * `unlike`, the characters that differ from that address are marked.
 */
export function FullAddress({ address, unlike, testId }: { address: string; unlike?: string; testId?: string }) {
  const groups = address.slice(2).match(/.{1,4}/g) ?? [];
  const other = unlike?.toLowerCase();
  return (
    <span
      className="flex flex-wrap gap-x-[0.55em] gap-y-1 font-plexmono text-[13.5px] leading-relaxed text-[var(--v-ink)] sm:text-[14.5px]"
      aria-label={address}
      data-testid={testId}
    >
      {groups.map((group, g) => (
        <span key={g} className="whitespace-nowrap" aria-hidden="true">
          {g === 0 && <span className="text-[var(--v-muted)]">0x</span>}
          {[...group].map((char, c) => {
            const differs = other !== undefined && other[2 + g * 4 + c] !== char.toLowerCase();
            return (
              <span key={c} className={differs ? 'rounded-[3px] bg-destructive/15 font-semibold text-destructive' : undefined}>
                {char}
              </span>
            );
          })}
        </span>
      ))}
    </span>
  );
}

export function CopyButton({
  text,
  label,
  testId,
  className = `${ghostButton} gap-1.5 !px-3 !py-1.5`,
}: {
  text: string;
  label: string;
  testId?: string;
  className?: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 2000);
  };
  return (
    <button type="button" onClick={() => void copy()} className={className} data-testid={testId}>
      {state === 'copied' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy by hand' : label}</span>
    </button>
  );
}

type Tone = 'ok' | 'plain' | 'warn' | 'stop';

const TONES: Record<Tone, { color: string; box: string }> = {
  ok: {
    color: 'text-[var(--v-ok)]',
    box: 'border-[color-mix(in_srgb,var(--v-ok)_35%,transparent)] bg-[color-mix(in_srgb,var(--v-ok)_8%,transparent)]',
  },
  plain: { color: 'text-[var(--v-icon)]', box: 'border-[var(--v-line2)] bg-[var(--v-soft)]' },
  warn: {
    color: 'text-[var(--v-warn)]',
    box: 'border-[color-mix(in_srgb,var(--v-warn)_45%,transparent)] bg-[color-mix(in_srgb,var(--v-warn)_10%,transparent)]',
  },
  stop: { color: 'text-destructive', box: 'border-destructive/50 bg-destructive/10' },
};

export function Notice({
  tone,
  icon,
  title,
  children,
  testId,
}: {
  tone: Tone;
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      className={`flex items-start gap-3.5 rounded-2xl border p-4 sm:p-5 ${TONES[tone].box}`}
      role={tone === 'stop' ? 'alert' : 'status'}
      data-testid={testId}
      data-tone={tone}
    >
      <span className={`mt-0.5 shrink-0 ${TONES[tone].color}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className={`text-[15.5px] font-semibold leading-snug ${tone === 'plain' ? 'text-[var(--v-ink)]' : TONES[tone].color}`}>
          {title}
        </p>
        {children && <div className="mt-1.5 space-y-2 text-sm leading-relaxed text-[var(--v-ink2)]">{children}</div>}
      </div>
    </div>
  );
}

/** What happened to the page, newest first. */
export function VersionHistory({ versions }: { versions: VerifiedVersion[] }) {
  return (
    <ol className="space-y-3" data-testid="check-history">
      {[...versions].reverse().map((v) => (
        <li key={v.number} className="flex items-baseline gap-3 text-[13px] leading-relaxed">
          <span className="w-[92px] shrink-0 font-plexmono text-[11.5px] text-[var(--v-muted)]">{day(v.createdAt)}</span>
          <span className="min-w-0 text-[var(--v-ink2)]">
            {v.number === 1 ? (
              'Page made. Every wallet on it signed.'
            ) : v.approvedBy ? (
              <>
                Changed, approved by <span className="font-plexmono text-[12px]">{shortHash(v.approvedBy)}</span>
              </>
            ) : (
              <span className="text-destructive">Changed without approval from an earlier wallet</span>
            )}
            <span className="block text-[12px] text-[var(--v-muted)]">
              {v.content.wallets.map((w) => shortHash(w.address)).join(', ')}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}
