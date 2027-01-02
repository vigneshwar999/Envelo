// What Arc says about one invoice's payment. Shared by the signed-in invoice
// page and the page a client opens by link, so both give the same answer.
import { db, usersTable, type InvoiceRow } from "@workspace/db";
import {
  anchorFingerprintMatches,
  buildExternalPayment,
  isRpcConnected,
  mainnetSwitchedOn,
  networkForChainId,
  paymentTermsOf,
  readAnchor,
  reconcileExternalPayment,
  recordInvoicePaid,
  recoverPaymentTx,
} from "../chain/arc";
import { fmt2 } from "./serializers";

export async function namesById(): Promise<Map<string, string>> {
  const rows = await db.select().from(usersTable);
  return new Map(rows.map((row) => [row.id, row.displayName]));
}

// A payment sent from the client's own wallet can land while the app is not
// watching (tab closed before the confirmation call). The chain is the source
// of truth, so a detail read of an unpaid, anchored, commitment-backed
// invoice checks the registry - at most once every 15 seconds per invoice. A
// paid invoice whose transaction could not be found is looked up again, at
// most once every 5 minutes. `now` skips the wait, for when the registry has
// just been seen holding the payment.
const reconciledAt = new Map<string, number>();
export async function reconcileIfDue(invoice: InvoiceRow, now = false): Promise<InvoiceRow> {
  const paid = invoice.status === "paid";
  if ((paid && invoice.payTxHash) || invoice.anchorStatus !== "anchored") return invoice;
  if (!paymentTermsOf(invoice)) return invoice;
  const last = reconciledAt.get(invoice.id) ?? 0;
  if (!now && Date.now() - last < (paid ? 5 * 60_000 : 15_000)) return invoice;
  reconciledAt.set(invoice.id, Date.now());
  if (paid) return (await recoverPaymentTx(invoice)) ?? invoice;
  const settled = await reconcileExternalPayment(invoice);
  if (!settled) return invoice;
  const names = await namesById();
  const updated = await recordInvoicePaid({
    invoiceId: invoice.id,
    txHash: settled.txHash,
    paidAt: settled.paidAt,
    payerAddress: settled.payerAddress,
    actorId: invoice.clientId,
    detail: paidFromWalletDetail(invoice, names, settled.payerAddress),
  });
  return updated ?? invoice;
}

/** The "paid" line on the timeline, for a payment from someone's own wallet. */
export function paidFromWalletDetail(
  invoice: InvoiceRow,
  names: Map<string, string>,
  payerAddress: string | null,
): string {
  const payer = invoice.clientId
    ? (names.get(invoice.clientId) ?? "The client")
    : "Someone with the link";
  return `${payer} paid ${fmt2(invoice.amountUsdc)} USDC to ${names.get(invoice.freelancerId) ?? "the freelancer"} on ${networkForChainId(invoice.chainId).name} from their own wallet${payerAddress ? ` (${payerAddress})` : ""}. The registry contract forwarded the money to ${invoice.payeeAddress} in one transaction.`;
}

/**
 * Can this invoice be paid right now, and with exactly which transaction?
 *
 * The wallet transaction is only handed out when the server would stand
 * behind it: the registry really holds this anchor (a payment against a
 * missing anchor just reverts and burns the client's gas) and, on live, the
 * mainnet switch is on. Payments already broadcast still settle whatever
 * this says.
 */
export async function preparePayment(invoice: InvoiceRow) {
  const network = networkForChainId(invoice.chainId);
  const connected = await isRpcConnected(network);
  const anchorState =
    connected && invoice.anchorStatus === "anchored" ? await readAnchor(invoice.id) : null;
  const anchorVerified =
    anchorState !== null &&
    anchorState.reachable &&
    anchorState.anchored &&
    anchorFingerprintMatches(anchorState.fingerprint, invoice.fingerprint);
  const alreadyPaid = invoice.status === "paid";
  const liveHalted = network.mode === "live" && !mainnetSwitchedOn();
  const unavailableReason = alreadyPaid
    ? null
    : !connected
      ? `${network.name} is not reachable right now, so the payment cannot be prepared. Try again in a moment.`
      : liveHalted
        ? "Mainnet payments are paused for maintenance. The invoice stays valid; try again later."
        : !anchorVerified
          ? "This invoice is still being anchored on Arc. Payment unlocks after its transaction confirms."
          : network.mode === "live" && buildExternalPayment(invoice) === null
            ? "The payment transaction could not be built for this invoice, so it cannot be paid from a wallet yet."
            : null;
  const built = alreadyPaid || unavailableReason !== null ? null : buildExternalPayment(invoice);
  return {
    connected,
    anchorVerified,
    /** The registry already holds a payment for it, even if our record doesn't yet. */
    paidOnArc: anchorVerified && anchorState.paid,
    unavailableReason,
    transaction: built && {
      chainId: built.chainId,
      chainIdHex: `0x${built.chainId.toString(16)}`,
      to: built.to,
      data: built.data,
      value: built.value,
    },
  };
}
