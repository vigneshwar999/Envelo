import { sql } from "drizzle-orm";
import { integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { invoicesTable } from "./invoices";

// Envelo Link: an invoice a client opens and pays without an account.
//
// The sender's browser wraps the invoice's AES key with a LINK KEY that
// travels only in the link's #fragment, which browsers never send. So this
// row alone can't open the invoice, and Envelo can't show the link again;
// the sender's own browser can, from `owner_link_key`.
export const invoiceLinksTable = pgTable(
  "invoice_links",
  {
    // The id in the address. Separate from the invoice id, and a new link gets
    // a new one, so a link that was turned off never works again.
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoicesTable.id, { onDelete: "cascade" }),
    // AES key wrapped with the link key (base64 iv + AES-GCM). Deleted when the
    // link is turned off.
    linkWrappedKey: text("link_wrapped_key"),
    // The link key sealed with the invoice's AES key, same lifetime.
    ownerLinkKey: text("owner_link_key"),
    // Handed out once the PIN is right (or straight away without one), and
    // asked for by every later call. A new PIN replaces it.
    accessToken: text("access_token").notNull(),
    // scrypt of the optional 6-digit PIN. Null = no PIN.
    pinHash: text("pin_hash"),
    pinSalt: text("pin_salt"),
    // Wrong tries since the last right one. The link locks at the limit.
    pinFails: integer("pin_fails").notNull().default(0),
    // When someone first opened it. A time, nothing about the person.
    openedAt: timestamp("opened_at"),
    turnedOffAt: timestamp("turned_off_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    // One working link per invoice.
    uniqueIndex("invoice_links_one_open_idx")
      .on(t.invoiceId)
      .where(sql`${t.turnedOffAt} is null`),
  ],
);

export type InvoiceLinkRow = typeof invoiceLinksTable.$inferSelect;
