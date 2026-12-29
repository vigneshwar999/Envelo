import { integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

// Envelo Check: a payment page its owner shares as one private link.
//
// The name and the wallets are sealed in the owner's browser with a page key
// that travels only in the link's #fragment. These tables hold ciphertext,
// the hash of each version and when it arrived, so Envelo can't read which
// wallets belong to whom, and can't swap one: visitors check the signatures
// and the chain of hashes in their own browser.
export const checkPagesTable = pgTable("check_pages", {
  // Made in the owner's browser, because it is inside the signed content.
  id: uuid("id").primaryKey(),
  // One page per person for now.
  ownerId: text("owner_id")
    .notNull()
    .unique()
    .references(() => usersTable.id),
  // The page key wrapped for the owner's own envelope key, so they can open
  // and update the page on any device that holds it.
  ownerWrappedKey: text("owner_wrapped_key").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Append-only. Taking the page down deletes the page and all of these.
export const checkVersionsTable = pgTable(
  "check_versions",
  {
    pageId: uuid("page_id")
      .notNull()
      .references(() => checkPagesTable.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    // SHA-256 of the version's content. The content holds a random nonce, so
    // the hash can't be used to guess the wallets.
    hash: text("hash").notNull(),
    // Base64 iv + AES-GCM of the content and its signatures.
    sealed: text("sealed").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.pageId, t.number] })],
);

export type CheckPageRow = typeof checkPagesTable.$inferSelect;
export type CheckVersionRow = typeof checkVersionsTable.$inferSelect;
