/**
 * Moving the envelope key from envelo.online to envelo.in.
 *
 * The key lives in localStorage, and localStorage belongs to one web origin.
 * When Envelo moves to a new address, the new site cannot read the key the
 * old site saved. Without help, every existing user would land on envelo.in
 * with "An envelope key is needed on this browser" and need a backup file.
 *
 * The handoff lets the old site pass the key to the new site in the same
 * browser, using window.postMessage between a popup and the page that
 * opened it. The browser enforces who can talk to whom:
 *
 *   envelo.in (signed in)                 envelo.online/key-handoff (popup)
 *   ---------------------                 ---------------------------------
 *   opens the popup            ------->
 *                              <-------   READY   (sent only to NEW_ORIGIN)
 *   REQUEST {userId}           ------->   (accepted only from NEW_ORIGIN,
 *                                          and only from its own opener)
 *                                         person clicks "Send my key"
 *                              <-------   KEY or NONE (sent only to NEW_ORIGIN)
 *   checks the key against the
 *   account's registered public
 *   key, then stores it
 *
 * Every postMessage names its exact target origin, and every listener checks
 * event.origin and event.source, so no other site can send or receive a key.
 * The receiver also refuses any key that is not the one the account's
 * envelopes were sealed for, so the handoff can never swap in a foreign key.
 *
 * This file is pure (no storage, no window) so it can be unit tested.
 */

export const OLD_ORIGIN = 'https://envelo.online';
export const NEW_ORIGIN = 'https://envelo.in';

/** Path of the popup page on the old site. Kept out of the old-site redirect in vercel.json. */
export const HANDOFF_PATH = '/key-handoff';

export const MSG_READY = 'envelo:key-handoff:ready';
export const MSG_REQUEST = 'envelo:key-handoff:request';
export const MSG_KEY = 'envelo:key-handoff:key';
export const MSG_NONE = 'envelo:key-handoff:none';

export interface HandoffKeyMessage {
  type: typeof MSG_KEY;
  userId: string;
  publicKeyJwk: string;
  privateKeyJwk: string;
}

export function isReadyMessage(data: unknown): boolean {
  return isRecord(data) && data.type === MSG_READY;
}

export function isNoneMessage(data: unknown): boolean {
  return isRecord(data) && data.type === MSG_NONE;
}

/** The new site's request, as the old site receives it. Returns the user id, or null. */
export function parseRequestMessage(data: unknown): string | null {
  if (!isRecord(data) || data.type !== MSG_REQUEST) return null;
  return typeof data.userId === 'string' && data.userId.length > 0 && data.userId.length < 200
    ? data.userId
    : null;
}

export type HandoffCheck =
  | { ok: true; publicKeyJwk: string; privateKeyJwk: string }
  | { ok: false; reason: string };

/**
 * Validate a KEY message on the new site before anything is stored:
 * - it is for the signed-in account;
 * - both halves are RSA keys and belong together;
 * - it is the key the account's envelopes were sealed for.
 * Reasons are plain language and safe to show.
 */
export function checkHandoffKey(
  data: unknown,
  expected: { userId: string; registeredPublicKeyJwk: string | null },
): HandoffCheck {
  if (
    !isRecord(data) ||
    data.type !== MSG_KEY ||
    typeof data.userId !== 'string' ||
    typeof data.publicKeyJwk !== 'string' ||
    typeof data.privateKeyJwk !== 'string'
  ) {
    return { ok: false, reason: "The old site sent something that isn't a key. Nothing was saved." };
  }
  if (data.userId !== expected.userId) {
    return {
      ok: false,
      reason: 'The old site holds a key for a different account. Sign in with the same account on both.',
    };
  }
  let pub: JsonWebKey;
  let priv: JsonWebKey;
  try {
    pub = JSON.parse(data.publicKeyJwk) as JsonWebKey;
    priv = JSON.parse(data.privateKeyJwk) as JsonWebKey;
  } catch {
    return { ok: false, reason: 'The key from the old site looks damaged. Nothing was saved.' };
  }
  if (
    pub.kty !== 'RSA' ||
    priv.kty !== 'RSA' ||
    typeof priv.d !== 'string' ||
    typeof pub.n !== 'string' ||
    priv.n !== pub.n ||
    priv.e !== pub.e
  ) {
    return { ok: false, reason: 'The key from the old site looks damaged. Nothing was saved.' };
  }
  if (!expected.registeredPublicKeyJwk) {
    // An account with no registered key has nothing sealed for it yet, so a
    // moved key could not open anything. Let the normal setup run instead.
    return { ok: false, reason: 'This account has no key yet, so there is nothing to move.' };
  }
  let registered: JsonWebKey;
  try {
    registered = JSON.parse(expected.registeredPublicKeyJwk) as JsonWebKey;
  } catch {
    return { ok: false, reason: "Couldn't read this account's key. Nothing was saved." };
  }
  if (registered.kty !== pub.kty || registered.n !== pub.n || registered.e !== pub.e) {
    return {
      ok: false,
      reason:
        "The key on the old site isn't the one your invoices were sealed for, so it wouldn't open them. Nothing was saved.",
    };
  }
  return { ok: true, publicKeyJwk: data.publicKeyJwk, privateKeyJwk: data.privateKeyJwk };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}
