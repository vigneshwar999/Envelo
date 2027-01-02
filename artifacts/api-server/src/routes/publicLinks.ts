import { Router, type IRouter, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, type InvoiceRow } from "@workspace/db";
import {
  GetPublicLinkPaymentBody,
  GetPublicLinkPaymentResponse,
  MarkPublicLinkOpenedBody,
  MarkPublicLinkOpenedResponse,
  OpenPublicLinkBody,
  OpenPublicLinkResponse,
  SubmitPublicLinkPaymentBody,
  SubmitPublicLinkPaymentResponse,
} from "@workspace/api-zod";
import {
  anchorInvoiceOnChain,
  blockTime,
  confirmExternalPayment,
  networkForChainId,
  recordInvoicePaid,
  recordPaymentTx,
} from "../chain/arc";
import { findInvoice } from "../lib/access";
import { checkPin, findOpenLink, holdsToken, markOpened, type OpenLink } from "../lib/invoiceLinks";
import { fmt2 } from "../lib/serializers";
import { namesById, paidFromWalletDetail, preparePayment, reconcileIfDue } from "../lib/settle";
import { signedInUserId } from "../middlewares/requireAuth";

// What a client with an Envelo Link can do, signed in or not. Nobody here is
// identified, so nothing may be recorded about who they are, and a payment
// only counts once Arc itself confirms it. Access tokens travel in request
// bodies, never in an address, so they stay out of logs.

const router: IRouter = Router();
const GONE = "This link isn't available. It may be incomplete, or the sender turned it off.";

/** No ids of people, and nothing the sealed invoice is keeping private. */
function toPublicInvoice(row: InvoiceRow) {
  const network = networkForChainId(row.chainId);
  return {
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    status: row.status,
    amountUsdc: fmt2(row.amountUsdc),
    dueDate: row.dueDate,
    fingerprint: row.fingerprint,
    anchorStatus: row.anchorStatus,
    anchorTxHash: row.anchorTxHash,
    payTxHash: row.payTxHash,
    paidAt: row.paidAt?.toISOString() ?? null,
    payerAddress: row.payerAddress,
    payeeAddress: row.payeeAddress,
    chainId: network.chainId,
    networkName: network.name,
    explorerBaseUrl: network.explorerBaseUrl,
  };
}

/** The link, once the caller has shown they got past the PIN. */
async function unlocked(linkId: string, token: string, res: Response): Promise<OpenLink | null> {
  const found = await findOpenLink(linkId);
  if (!found) {
    res.status(404).json({ error: GONE });
    return null;
  }
  if (!holdsToken(found.link, token)) {
    res.status(403).json({ error: "The sender changed the PIN. Enter the new one to go on." });
    return null;
  }
  return found;
}

router.use("/public/links", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.post("/public/links/:linkId/open", async (req, res) => {
  const body = OpenPublicLinkBody.parse(req.body ?? {});
  const found = await findOpenLink(req.params.linkId);
  if (!found) {
    res.status(404).json({ error: GONE });
    return;
  }
  const { link, invoice } = found;
  const [sender] = await db
    .select({ name: usersTable.displayName })
    .from(usersTable)
    .where(eq(usersTable.id, invoice.freelancerId));
  const closed = {
    senderName: sender?.name ?? "The sender",
    hasPin: link.pinHash !== null,
    wrongPin: false,
    triesLeft: null,
    accessToken: null,
    linkWrappedKey: null,
    ciphertext: null,
    invoice: null,
  };
  const verdict =
    body.accessToken && holdsToken(link, body.accessToken)
      ? { state: "open" as const }
      : await checkPin(link, body.pin ?? null);
  res.json(
    OpenPublicLinkResponse.parse(
      verdict.state === "open"
        ? {
            ...closed,
            state: "open",
            accessToken: link.accessToken,
            linkWrappedKey: link.linkWrappedKey,
            ciphertext: invoice.ciphertext,
            invoice: toPublicInvoice(invoice),
          }
        : { ...closed, ...verdict },
    ),
  );
});

// Called by the page after it has really unlocked the invoice, so link
// previews that only load the address don't count as an open.
router.post("/public/links/:linkId/opened", async (req, res) => {
  const { accessToken } = MarkPublicLinkOpenedBody.parse(req.body);
  const found = await unlocked(req.params.linkId, accessToken, res);
  if (!found) return;
  if (signedInUserId(req) !== found.invoice.freelancerId) await markOpened(found.link);
  res.json(MarkPublicLinkOpenedResponse.parse({ ok: true }));
});

// A pending anchor is normally finished by the sender's page. They may be
// gone by now, so the client's page finishes it too, one try per 15 seconds.
const anchorTriedAt = new Map<string, number>();
async function anchorIfDue(invoice: InvoiceRow): Promise<InvoiceRow> {
  if (invoice.anchorStatus === "anchored") return invoice;
  if (Date.now() - (anchorTriedAt.get(invoice.id) ?? 0) < 15_000) return invoice;
  anchorTriedAt.set(invoice.id, Date.now());
  await anchorInvoiceOnChain(invoice.id);
  return (await findInvoice(invoice.id)) ?? invoice;
}

router.post("/public/links/:linkId/payment", async (req, res) => {
  const { accessToken } = GetPublicLinkPaymentBody.parse(req.body);
  const found = await unlocked(req.params.linkId, accessToken, res);
  if (!found) return;
  let invoice = found.invoice;
  try {
    invoice = await anchorIfDue(invoice);
  } catch (err) {
    req.log.warn({ err, invoiceId: invoice.id, msg: "anchor attempt from a link failed" });
  }
  if (invoice.status === "paid") {
    invoice = await reconcileIfDue(invoice);
    res.json(
      GetPublicLinkPaymentResponse.parse({
        invoice: toPublicInvoice(invoice),
        transaction: null,
        unavailableReason: null,
      }),
    );
    return;
  }
  const { paidOnArc, transaction, unavailableReason } = await preparePayment(invoice);
  // Paid on Arc but not recorded here yet: settle it now. Never hand out a
  // second payment for it.
  if (paidOnArc) invoice = await reconcileIfDue(invoice, true);
  res.json(
    GetPublicLinkPaymentResponse.parse({
      invoice: toPublicInvoice(invoice),
      transaction: paidOnArc ? null : transaction,
      unavailableReason:
        paidOnArc && invoice.status !== "paid"
          ? "Arc already holds a payment for this invoice. Ask the sender before you pay anything."
          : unavailableReason,
    }),
  );
});

router.post("/public/links/:linkId/payment-submitted", async (req, res) => {
  const body = SubmitPublicLinkPaymentBody.parse(req.body);
  const found = await unlocked(req.params.linkId, body.accessToken, res);
  if (!found) return;
  const { invoice } = found;
  const txHash = body.txHash.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    res.status(400).json({ error: "That is not a transaction hash." });
    return;
  }
  const answer = (status: "paid" | "pending", row: InvoiceRow) =>
    res.json(SubmitPublicLinkPaymentResponse.parse({ status, invoice: toPublicInvoice(row) }));
  if (invoice.status === "paid" && invoice.payTxHash) {
    answer("paid", invoice);
    return;
  }
  const outcome = await confirmExternalPayment(invoice, txHash as `0x${string}`);
  if (invoice.status === "paid") {
    // Recorded earlier without its transaction; a verified hash fills it in.
    const withHash =
      outcome.status === "paid"
        ? await recordPaymentTx(invoice.id, {
            txHash: outcome.txHash,
            paidAt: await blockTime(invoice, outcome.blockNumber),
          })
        : null;
    answer("paid", withHash ?? invoice);
    return;
  }
  if (outcome.status === "rejected") {
    res.status(409).json({ error: outcome.reason });
    return;
  }
  if (outcome.status === "pending") {
    answer("pending", invoice);
    return;
  }
  const updated = await recordInvoicePaid({
    invoiceId: invoice.id,
    txHash: outcome.txHash,
    payerAddress: outcome.payerAddress,
    actorId: null,
    detail: paidFromWalletDetail(invoice, await namesById(), outcome.payerAddress),
  });
  answer("paid", updated ?? invoice);
});

export default router;
