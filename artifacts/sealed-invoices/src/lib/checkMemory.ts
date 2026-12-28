import type { RememberedPage } from './checkPage';

// Payment pages this browser has opened, so the next visit can say "same as
// last time" or "changed". It stays in this browser: Envelo never learns who
// looked at which page.

const KEY = 'envelo:check:known';

function isRemembered(value: unknown): value is RememberedPage {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as RememberedPage;
  return (
    [r.pageId, r.name, r.hash, r.firstSeen, r.lastSeen].every((x) => typeof x === 'string') &&
    typeof r.number === 'number' &&
    Array.isArray(r.wallets) &&
    r.wallets.every((w) => typeof w === 'string')
  );
}

export function knownPages(): RememberedPage[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isRemembered) : [];
  } catch {
    return [];
  }
}

function store(pages: RememberedPage[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(pages));
    return true;
  } catch {
    return false; // storage blocked or full
  }
}

/** False when this browser won't keep it. */
export function rememberPage(page: RememberedPage): boolean {
  return store([...knownPages().filter((p) => p.pageId !== page.pageId), page]);
}

export function forgetPage(pageId: string): void {
  store(knownPages().filter((p) => p.pageId !== pageId));
}

// The owner's own page key, next to their envelope key. The server keeps a
// copy wrapped for that envelope key; this one means a key rotation or reset
// in this browser doesn't cut the owner off from their page.

const ownKey = (userId: string) => `envelo:check:own:${userId}`;

export function saveOwnPageKey(userId: string, pageId: string, key: string): void {
  try {
    localStorage.setItem(ownKey(userId), JSON.stringify({ pageId, key }));
  } catch {
    // The wrapped copy on the server still works.
  }
}

export function readOwnPageKey(userId: string, pageId: string): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(ownKey(userId)) ?? 'null') as {
      pageId?: unknown;
      key?: unknown;
    } | null;
    return saved?.pageId === pageId && typeof saved.key === 'string' ? saved.key : null;
  } catch {
    return null;
  }
}

export function forgetOwnPageKey(userId: string): void {
  try {
    localStorage.removeItem(ownKey(userId));
  } catch {
    // nothing to clear
  }
}
