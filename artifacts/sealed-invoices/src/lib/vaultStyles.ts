// Shared class strings for the Night Vault screens.

/** Outlined pill button: silver in dark, violet in light (.vault-ghost). */
export const ghostButton =
  'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-[var(--v-line2)] px-4 py-2 text-[13px] font-medium text-[var(--v-ink)] transition-colors hover:bg-[var(--v-soft)] disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring vault-ghost';

/** Filled call-to-action: silver gradient in dark, violet in light. */
export const ctaButton =
  'vault-cta inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Green "Paid" pill or neutral "Awaiting Payment" pill. */
export function statusPillClass(paid: boolean): string {
  return `shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
    paid ? 'bg-[color-mix(in_srgb,var(--v-ok)_14%,transparent)] text-[var(--v-ok)]' : 'vault-soft text-[var(--v-ink2)]'
  }`;
}
