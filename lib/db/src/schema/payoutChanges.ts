import { sql } from "drizzle-orm";
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

// Requests to move payouts away from a wallet that is already linked.
//
// A stolen session must not be enough to redirect someone's money. So a
// change to a linked wallet (a different wallet, or none) is written here
// first and only reaches users.payout_address in one of two ways: the wallet
// being replaced signs the request, or 48 hours pass without a cancel.
// Linking a wallet when nothing is linked needs no row.
//
// The row id is part of the signed text, so a signature works for exactly
// one request and can't be replayed after it was applied or cancelled.
export const payoutChangesTable = pgTable(
  "payout_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id),
    fromAddress: text("from_address").notNull(),
    // Null means "unlink".
    toAddress: text("to_address"),
    effectiveAt: timestamp("effective_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    appliedAt: timestamp("applied_at"),
    // old_wallet | waited
    appliedBy: text("applied_by"),
    cancelledAt: timestamp("cancelled_at"),
  },
  (t) => [
    index("payout_changes_user_idx").on(t.userId),
    // At most one open request per person.
    uniqueIndex("payout_changes_one_open_idx")
      .on(t.userId)
      .where(sql`${t.appliedAt} is null and ${t.cancelledAt} is null`),
  ],
);

export type PayoutChangeRow = typeof payoutChangesTable.$inferSelect;
