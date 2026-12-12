import { index, integer, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { invoicesTable } from "./invoices";
import { usersTable } from "./users";

// An invoice sent to someone who has no Envelo account yet.
//
// The sender's browser seals the invoice exactly as usual, but the client's
// copy of the AES key is wrapped with a one-time CLAIM KEY instead of an RSA
// public key (there is no public key yet). The claim key travels only in the
// invite link's #fragment, which browsers never send to a server, so this
// row alone can never open the invoice.
//
// Nothing goes into `invoices` until the invite is claimed: the claimant's
// browser unwraps the claim copy, wraps the key for their own new public key,
// and the claim inserts a normal two-party invoice (and anchors it). Until
// then no existing invoice code ever sees a half-made invoice, and Envelo's
// operator wallet pays nothing for invites nobody opens.
export const invitesTable = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    senderId: text("sender_id")
      .notNull()
      .references(() => usersTable.id),
    // The address the sender typed, lowercased. The claim requires the
    // claimant to hold this address as a VERIFIED email in Clerk.
    email: text("email").notNull(),
    invoiceNumber: text("invoice_number").notNull(),
    amountUsdc: numeric("amount_usdc", { precision: 20, scale: 2 }).notNull(),
    dueDate: text("due_date"),
    fingerprint: text("fingerprint").notNull(),
    ciphertext: text("ciphertext").notNull(),
    chainId: integer("chain_id").notNull(),
    // The sender's own copy, plus the exact public key it was wrapped for
    // (re-checked under a row lock when the invoice is finally inserted).
    senderWrappedKey: text("sender_wrapped_key").notNull(),
    senderPublicKeyJwk: text("sender_public_key_jwk").notNull(),
    // AES key wrapped with the claim key (base64 iv + AES-GCM). Cleared when
    // the invite is claimed or revoked, so a leaked link stops working.
    claimWrappedKey: text("claim_wrapped_key"),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    claimedAt: timestamp("claimed_at"),
    claimedBy: text("claimed_by").references(() => usersTable.id),
    invoiceId: uuid("invoice_id").references(() => invoicesTable.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("invites_sender_idx").on(t.senderId)],
);

export type InviteRow = typeof invitesTable.$inferSelect;
