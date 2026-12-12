// Pure rules for invites (invoices sent to someone without an account).
// No database or network here, so every decision is unit tested.

/** How long an invite link works. A new link restarts the clock. */
export const INVITE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** At most this many invites per sender per rolling 24 hours (spam brake). */
export const INVITE_DAILY_CAP = 20;

/** Base64 of iv(12) + AES-GCM(32-byte key) + tag(16) = 60 bytes -> 80 chars. */
const CLAIM_COPY = /^[A-Za-z0-9+/]{80}$/;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Deliberately simple: one @, something on both sides, a dot in the domain, no spaces. */
export function isEmailShaped(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export function isClaimCopyShaped(value: string): boolean {
  return CLAIM_COPY.test(value);
}

/** "maya@northwind.studio" -> "ma…@northwind.studio". */
export function emailHint(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "…";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const shown = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${shown}…@${domain}`;
}

export type InviteStatus = "open" | "claimed" | "revoked" | "expired";

export interface InviteStateFields {
  expiresAt: Date;
  revokedAt: Date | null;
  claimedAt: Date | null;
}

export function inviteStatus(invite: InviteStateFields, now: Date): InviteStatus {
  if (invite.claimedAt) return "claimed";
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt.getTime() <= now.getTime()) return "expired";
  return "open";
}

export type ClaimDecision =
  | { ok: true }
  | { ok: false; reason: "unavailable" }
  | { ok: false; reason: "claimed_by_you"; invoiceId: string | null }
  | { ok: false; reason: "sender" }
  | { ok: false; reason: "wrong_email" };

/**
 * May this signed-in person claim (or see the claim copy of) this invite?
 * `verifiedEmails` must come from Clerk on the server - never from the
 * request or from users.email, which the browser supplies.
 * Missing, expired, revoked and claimed-by-someone-else all answer
 * "unavailable", so the response never says which.
 */
export function decideClaim(input: {
  invite: (InviteStateFields & {
    senderId: string;
    email: string;
    claimedBy: string | null;
    invoiceId: string | null;
  }) | null;
  claimantId: string;
  verifiedEmails: string[];
  now: Date;
}): ClaimDecision {
  const { invite } = input;
  if (!invite) return { ok: false, reason: "unavailable" };
  const status = inviteStatus(invite, input.now);
  if (status === "claimed") {
    return invite.claimedBy === input.claimantId
      ? { ok: false, reason: "claimed_by_you", invoiceId: invite.invoiceId }
      : { ok: false, reason: "unavailable" };
  }
  if (status !== "open") return { ok: false, reason: "unavailable" };
  if (invite.senderId === input.claimantId) return { ok: false, reason: "sender" };
  const wanted = normalizeEmail(invite.email);
  const holds = input.verifiedEmails.some((e) => normalizeEmail(e) === wanted);
  if (!holds) return { ok: false, reason: "wrong_email" };
  return { ok: true };
}
