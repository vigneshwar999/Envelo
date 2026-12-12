import { isClaimKeyShaped } from '@/lib/crypto';

// The claim key lives after the # of an invite link. Browsers never send
// that part to any server, so Envelo never sees it. Signing up can take the
// person away from the page (email verification, Google sign-in), so the
// key is parked in this browser's localStorage under the invite id until the
// claim succeeds, then removed.

const storageKey = (inviteId: string) => `envelo.claimKey.${inviteId}`;

export function inviteLink(inviteId: string, claimKey: string): string {
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/claim/${inviteId}#${claimKey}`;
}

/** Move a key from the URL fragment into storage and drop it from the address bar. */
export function captureClaimKeyFromUrl(inviteId: string): void {
  const fragment = window.location.hash.replace(/^#/, '');
  if (!fragment) return;
  if (isClaimKeyShaped(fragment)) {
    try {
      localStorage.setItem(storageKey(inviteId), fragment);
    } catch {
      // Storage blocked (private mode): the key stays readable from the URL below.
      return;
    }
  }
  history.replaceState(null, '', window.location.pathname + window.location.search);
}

export function readClaimKey(inviteId: string): string | null {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(storageKey(inviteId));
  } catch {
    stored = null;
  }
  if (stored && isClaimKeyShaped(stored)) return stored;
  const fragment = window.location.hash.replace(/^#/, '');
  return isClaimKeyShaped(fragment) ? fragment : null;
}

export function forgetClaimKey(inviteId: string): void {
  try {
    localStorage.removeItem(storageKey(inviteId));
  } catch {
    // nothing to clear
  }
}
