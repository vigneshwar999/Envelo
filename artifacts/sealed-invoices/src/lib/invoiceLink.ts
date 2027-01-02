import { isClaimKeyShaped } from '@/lib/crypto';

// Envelo Link addresses: envelo.in/pay/<id>#<key>. Browsers never send the
// part after the # to a server, so Envelo can't open what the link opens.

export function payLink(linkId: string, linkKey: string): string {
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/pay/${linkId}#${linkKey}`;
}

/** The key part of the address, or null when the link was cut off. */
export function linkKeyFrom(hash: string): string | null {
  const key = hash.replace(/^#/, '');
  return isClaimKeyShaped(key) ? key : null;
}

/** Six random digits, every combination equally likely. */
export function newPin(): string {
  const limit = 4_294_000_000; // the largest multiple of 1,000,000 that fits
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value);
  while (value[0]! >= limit);
  return String(value[0]! % 1_000_000).padStart(6, '0');
}

/** "418206" -> "418 206", easier to read out. */
export const spacedPin = (pin: string): string => `${pin.slice(0, 3)} ${pin.slice(3)}`;
