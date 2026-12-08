import { useEffect, useSyncExternalStore } from 'react';

// Light mode for the "Night Vault" design. The preference is remembered in
// this browser. Each redesigned screen calls useThemedScreen() to apply it;
// the sign-in and sign-up pages are drawn by Clerk with a dark theme, so
// they stay dark and the header hides the toggle there.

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

/** Every screen supports both themes except Clerk's sign-in and sign-up pages. */
export function isThemedRoute(location: string): boolean {
  return !/^\/sign-(in|up)(\/|$)/.test(location);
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
