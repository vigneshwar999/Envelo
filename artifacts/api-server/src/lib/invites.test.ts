import { describe, expect, it } from "vitest";
import {
  decideClaim,
  emailHint,
  inviteStatus,
  isClaimCopyShaped,
  isEmailShaped,
  normalizeEmail,
  INVITE_TTL_MS,
} from "./invites";

const now = new Date("2026-12-13T12:00:00Z");
const open = {
  senderId: "user_sender",
  email: "maya@northwind.studio",
  expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
  revokedAt: null as Date | null,
  claimedAt: null as Date | null,
  claimedBy: null as string | null,
  invoiceId: null as string | null,
};

describe("emails", () => {
  it("normalizes case and spaces", () => {
    expect(normalizeEmail("  Maya@NorthWind.Studio ")).toBe("maya@northwind.studio");
  });
  it("accepts plain addresses and rejects junk", () => {
    expect(isEmailShaped("maya@northwind.studio")).toBe(true);
    expect(isEmailShaped("maya@localhost")).toBe(false);
    expect(isEmailShaped("maya northwind@x.io")).toBe(false);
    expect(isEmailShaped("@x.io")).toBe(false);
  });
  it("hides most of the local part", () => {
    expect(emailHint("maya@northwind.studio")).toBe("ma…@northwind.studio");
    expect(emailHint("al@x.io")).toBe("a…@x.io");
    expect(emailHint("a@x.io")).toBe("a…@x.io");
  });
});

describe("claim copy shape", () => {
  it("is exactly iv + wrapped 32-byte key + tag in base64", () => {
    expect(isClaimCopyShaped("A".repeat(80))).toBe(true);
    expect(isClaimCopyShaped("A".repeat(79))).toBe(false);
    expect(isClaimCopyShaped("A".repeat(78) + "==")).toBe(false);
  });
});

describe("inviteStatus", () => {
  it("open until it expires", () => {
    expect(inviteStatus(open, now)).toBe("open");
    expect(inviteStatus(open, new Date(open.expiresAt.getTime()))).toBe("expired");
  });
  it("claimed and revoked win over expiry", () => {
    expect(inviteStatus({ ...open, claimedAt: now }, new Date(9e15))).toBe("claimed");
    expect(inviteStatus({ ...open, revokedAt: now }, now)).toBe("revoked");
  });
});

describe("decideClaim", () => {
  const base = { claimantId: "user_maya", verifiedEmails: ["maya@northwind.studio"], now };

  it("lets the invited, verified email claim", () => {
    expect(decideClaim({ ...base, invite: open })).toEqual({ ok: true });
  });
  it("matches emails case-insensitively", () => {
    expect(decideClaim({ ...base, verifiedEmails: ["MAYA@northwind.studio"], invite: open })).toEqual({ ok: true });
  });
  it("refuses a different or unverified email", () => {
    expect(decideClaim({ ...base, verifiedEmails: ["someone@else.io"], invite: open })).toEqual({
      ok: false,
      reason: "wrong_email",
    });
    expect(decideClaim({ ...base, verifiedEmails: [], invite: open })).toEqual({ ok: false, reason: "wrong_email" });
  });
  it("refuses the sender, even holding the invited email", () => {
    expect(decideClaim({ ...base, claimantId: "user_sender", invite: open })).toEqual({ ok: false, reason: "sender" });
  });
  it("answers the same for missing, expired, revoked and claimed by others", () => {
    const unavailable = { ok: false, reason: "unavailable" };
    expect(decideClaim({ ...base, invite: null })).toEqual(unavailable);
    expect(decideClaim({ ...base, invite: { ...open, expiresAt: now } })).toEqual(unavailable);
    expect(decideClaim({ ...base, invite: { ...open, revokedAt: now } })).toEqual(unavailable);
    expect(
      decideClaim({ ...base, invite: { ...open, claimedAt: now, claimedBy: "user_other", invoiceId: "inv1" } }),
    ).toEqual(unavailable);
  });
  it("sends the claimant back to their invoice on a second visit", () => {
    expect(
      decideClaim({ ...base, invite: { ...open, claimedAt: now, claimedBy: "user_maya", invoiceId: "inv1" } }),
    ).toEqual({ ok: false, reason: "claimed_by_you", invoiceId: "inv1" });
  });
});
