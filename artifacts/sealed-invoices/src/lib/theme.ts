import { useEffect, useSyncExternalStore } from 'react';

// Light mode is rolling out screen by screen with the "Night Vault"
// redesign. The preference is remembered in this browser, but it only
// takes effect on screens that have been redesigned for both themes
// (THEMED_ROUTES). Every other screen stays dark until it is converted,
// so nobody lands on a half-styled light page.

export type ThemePreference = 'dark' | 'light';

const KEY = 'envelo:theme';
const listeners = new Set<() => void>();

function readPreference(): ThemePreference {
  try {
    return window.localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function setThemePreference(theme: ThemePreference): void {
  try {
    if (theme === 'light') window.localStorage.setItem(KEY, 'light');
    else window.localStorage.removeItem(KEY);
    memoryFallback = null;
  } catch {
    // Storage can be blocked; the choice then lasts for this page only.
    memoryFallback = theme;
  }
  listeners.forEach((l) => l());
}

let memoryFallback: ThemePreference | null = null;

function snapshot(): ThemePreference {
  return memoryFallback ?? readPreference();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, snapshot, () => 'dark');
}

/** Screens redesigned for both themes: the dashboard, new invoice, and invoice pages. */
export function isThemedRoute(location: string): boolean {
  return /^\/dashboard\/?$/.test(location) || /^\/invoices\/[^/]+\/?$/.test(location);
}

/** Pure rule: light only when chosen AND the current screen supports it. */
export function decideLight(preference: ThemePreference, themed: boolean): boolean {
  return themed && preference === 'light';
}

/**
 * Mount on a redesigned screen: applies the chosen theme to <html> while the
 * screen is shown and puts the app back to dark when it unmounts.
 */
export function useThemedScreen(): ThemePreference {
  const preference = useThemePreference();
  useEffect(() => {
    const root = document.documentElement;
    const light = decideLight(preference, true);
    root.classList.toggle('light', light);
    root.style.colorScheme = light ? 'light' : 'dark';
    return () => {
      root.classList.remove('light');
      root.style.colorScheme = 'dark';
    };
  }, [preference]);
  return preference;
}
