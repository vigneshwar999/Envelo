import { Moon, Sun } from 'lucide-react';
import { setThemePreference, useThemePreference } from '@/lib/theme';
import { cn } from '@/lib/utils';

/** Sun/moon switch shown in the header on redesigned screens. */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useThemePreference();
  const next = theme === 'light' ? 'dark' : 'light';
  return (
    <button
      type="button"
      onClick={() => setThemePreference(next)}
      className={cn(
        'inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-[var(--v-ink2)] transition-colors hover:bg-[var(--v-soft)] hover:text-[var(--v-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      data-testid="button-theme-toggle"
    >
      {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
    </button>
  );
}
