import { useEffect, useRef, type ReactNode } from 'react';
import { Eye } from 'lucide-react';

// Small pieces shared by the screens an Envelo Link can show.

export function Tile({ children }: { children: ReactNode }) {
  return (
    <div className="vault-sealed mx-auto flex h-[76px] w-[76px] items-center justify-center rounded-[22px] text-[var(--v-icon)]" aria-hidden="true">
      {children}
    </div>
  );
}

/**
 * A heading that takes focus when the button someone just used gave way to this
 * screen. Without it, keyboard and screen reader users are left at the top.
 */
export function useArrivalFocus(arrived: boolean) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (arrived) heading.current?.focus({ preventScroll: true });
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return heading;
}

export function Row({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5">
      <dt className="text-[var(--v-muted)]">{label}</dt>
      <dd className="text-right text-[var(--v-ink2)]" data-testid={testId}>{children}</dd>
    </div>
  );
}

/** Said on every screen that names the sender, before and after the PIN. */
export function OpenedNote({ sender }: { sender: string }) {
  return (
    <p className="text-balance px-2 text-center text-xs leading-relaxed text-[var(--v-muted)] [overflow-wrap:anywhere]" data-testid="text-opened-note">
      <Eye className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
      {sender} can see when this link is opened. Envelo hasn&apos;t checked who {sender} is.
    </p>
  );
}

/** One centred card: every state where there is no invoice to show. */
export function LinkMessage({
  icon,
  title,
  children,
  testId,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section className="vault-card mx-auto max-w-[460px] p-7 text-center sm:p-9" data-testid={testId}>
      <Tile>{icon}</Tile>
      <h1 className="mt-5 font-serif text-[26px] font-semibold leading-[1.15] tracking-[-0.01em]">{title}</h1>
      <div className="mt-3 space-y-4 text-sm leading-relaxed text-[var(--v-muted)] [overflow-wrap:anywhere]">{children}</div>
    </section>
  );
}
