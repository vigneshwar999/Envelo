// "You're paying a different wallet than last time."
//
// The payee's side is protected by lib/payoutChange. This is the payer's
// side: compare where this invoice pays with where the last invoice they
// paid to the same person went, and let the pay sheet say so. It never
// blocks a payment by itself, because people do move wallets.
import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { db, invoicesTable, type InvoiceRow } from "@workspace/db";
import { sameAddress } from "./payoutChange";

export interface PayeeHistory {
  status: "first" | "same" | "changed";
  lastAddress: string | null;
  lastPaidAt: string | null;
  lastInvoiceNumber: string | null;
}

export function comparePayee(
  payeeNow: string | null,
  last: { payeeAddress: string | null; paidAt: Date | null; invoiceNumber: string } | null,
): PayeeHistory {
  if (!payeeNow || !last?.payeeAddress) {
    return { status: "first", lastAddress: null, lastPaidAt: null, lastInvoiceNumber: null };
  }
  return {
    status: sameAddress(payeeNow, last.payeeAddress) ? "same" : "changed",
    lastAddress: last.payeeAddress,
    lastPaidAt: last.paidAt?.toISOString() ?? null,
    lastInvoiceNumber: last.invoiceNumber,
  };
}

/** Same sender, same client, same network, already paid - newest first. */
export async function payeeHistoryOf(
  invoice: InvoiceRow,
  payeeNow: string | null,
): Promise<PayeeHistory> {
  // Sent by link: Envelo doesn't know who the client is, so it has no history.
  // Their own browser keeps one instead.
  if (invoice.clientId === null) return comparePayee(payeeNow, null);
  const [last] = await db
    .select({
      payeeAddress: invoicesTable.payeeAddress,
      paidAt: invoicesTable.paidAt,
      invoiceNumber: invoicesTable.invoiceNumber,
    })
    .from(invoicesTable)
    .where(
      and(
        eq(invoicesTable.freelancerId, invoice.freelancerId),
        eq(invoicesTable.clientId, invoice.clientId),
        eq(invoicesTable.chainId, invoice.chainId),
        eq(invoicesTable.status, "paid"),
        isNotNull(invoicesTable.payeeAddress),
        ne(invoicesTable.id, invoice.id),
      ),
    )
    .orderBy(desc(invoicesTable.paidAt))
    .limit(1);
  return comparePayee(payeeNow, last ?? null);
}
