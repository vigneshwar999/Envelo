import { Router, type IRouter, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, type InvoiceLinkRow, type InvoiceRow } from "@workspace/db";
import {
  CreateLinkInvoiceBody,
  CreateLinkInvoiceResponse,
  GetInvoiceLinkResponse,
  ReplaceInvoiceLinkBody,
  SetInvoiceLinkPinBody,
} from "@workspace/api-zod";
import { anchorInvoiceOnChain, networkByKey, newPaymentSalt } from "../chain/arc";
import { findInvoice } from "../lib/access";
import { creationGate } from "../lib/creationGate";
import {
  addLink,
  insertLinkInvoice,
  isPinShaped,
  latestLinkOf,
  setLinkPin,
  turnOffLink,
  PIN_TRIES,
} from "../lib/invoiceLinks";
import { isClaimCopyShaped } from "../lib/invites";
import { fmt2, toInvoice } from "../lib/serializers";
import { userIdOf } from "../middlewares/requireAuth";

// The sender's side of Envelo Link. The client's side is publicLinks.ts.

const router: IRouter = Router();
const MAX_CIPHERTEXT = 400_000;
const KEY_CHANGED =
  "Your envelope key changed since this page loaded (rotated or reset in another tab?). Reload the page and seal the invoice again. Nothing was saved.";
const BAD_PIN = "A PIN is exactly 6 digits.";

function toLink(row: InvoiceLinkRow) {
  return {
    id: row.id,
    ownerLinkKey: row.ownerLinkKey,
    hasPin: row.pinHash !== null,
    pinLocked: row.pinHash !== null && row.pinFails >= PIN_TRIES,
    openedAt: row.openedAt?.toISOString() ?? null,
    turnedOffAt: row.turnedOffAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

router.post("/invoices/by-link", async (req, res) => {
  const userId = userIdOf(req);
  const parsed = CreateLinkInvoiceBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Some invoice details are missing. Refresh the page and try again." });
    return;
  }
  const body = parsed.data;
  const [sender] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  if (!sender) {
    res.status(409).json({ error: "Your account is still being set up - refresh the page and try again." });
    return;
  }
  if (sender.publicKeyJwk === null || sender.publicKeyJwk !== body.senderPublicKeyJwk) {
    res.status(409).json({ error: KEY_CHANGED });
    return;
  }
  if (!/^[0-9a-f]{64}$/i.test(body.fingerprint)) {
    res.status(400).json({ error: "The fingerprint must be a SHA-256 hex string." });
    return;
  }
  if (!/^\d+(\.\d{1,2})?$/.test(body.amountUsdc) || !(Number(body.amountUsdc) > 0)) {
    res.status(400).json({
      error: "The amount must be a positive number with at most two decimals, like 1500.00.",
    });
    return;
  }
  const invoiceNumber = body.invoiceNumber.trim();
  if (!invoiceNumber || invoiceNumber.length > 64) {
    res.status(400).json({ error: "The invoice number must be 1 to 64 characters." });
    return;
  }
  const pin = body.pin ?? null;
  if (pin !== null && !isPinShaped(pin)) {
    res.status(400).json({ error: BAD_PIN });
    return;
  }
  if (
    !isClaimCopyShaped(body.linkWrappedKey) ||
    !isClaimCopyShaped(body.ownerLinkKey) ||
    !body.senderWrappedKey ||
    body.senderWrappedKey.length > 2000 ||
    !body.ciphertext ||
    body.ciphertext.length > MAX_CIPHERTEXT
  ) {
    res.status(400).json({ error: "The sealed invoice looks damaged. Refresh the page and try again." });
    return;
  }

  // Links are Arc Mainnet only: a sandbox invoice is paid from the wallet
  // inside an Envelo account, and a client with a link has no account.
  const network = networkByKey("mainnet");
  const gate = await creationGate(sender.id, network);
  if (!gate.ok) {
    res.status(gate.status).json({ error: `${gate.message} Nothing was saved.` });
    return;
  }
  const result = await insertLinkInvoice({
    creatorId: sender.id,
    creatorPublicKeyJwk: body.senderPublicKeyJwk,
    creatorWrappedKey: body.senderWrappedKey,
    invoiceNumber,
    amountUsdc: fmt2(body.amountUsdc),
    dueDate: body.dueDate ?? null,
    fingerprint: body.fingerprint.toLowerCase(),
    ciphertext: body.ciphertext,
    chainId: network.chainId,
    networkName: network.name,
    payeeAddress: gate.payee.address,
    paymentSalt: newPaymentSalt(),
    secrets: { linkWrappedKey: body.linkWrappedKey, ownerLinkKey: body.ownerLinkKey, pin },
  });
  if (!result.ok) {
    res.status(409).json({ error: KEY_CHANGED });
    return;
  }

  // Anchored within this request, like every other invoice (see POST /invoices).
  try {
    await anchorInvoiceOnChain(result.invoice.id);
  } catch (err) {
    req.log.warn({ err, invoiceId: result.invoice.id, msg: "anchor at creation failed" });
  }
  const invoice = (await findInvoice(result.invoice.id)) ?? result.invoice;
  res.status(201).json(
    CreateLinkInvoiceResponse.parse({
      invoice: toInvoice(invoice, new Map([[sender.id, sender.displayName]])),
      link: toLink(result.link),
    }),
  );
});

/** The caller's own invoice, or a 404 that says nothing more. */
async function ownInvoice(invoiceId: string, userId: string, res: Response): Promise<InvoiceRow | null> {
  const invoice = await findInvoice(invoiceId);
  if (invoice && invoice.freelancerId === userId) return invoice;
  res.status(404).json({ error: "Invoice not found." });
  return null;
}

function answer(res: Response, link: InvoiceLinkRow | null, status = 200) {
  if (!link) {
    res.status(404).json({ error: "This invoice has no link that's on. Reload the page to see where things stand." });
    return;
  }
  res.status(status).json(GetInvoiceLinkResponse.parse({ link: toLink(link) }));
}

router.get("/invoices/:invoiceId/link", async (req, res) => {
  const invoice = await ownInvoice(req.params.invoiceId, userIdOf(req), res);
  if (!invoice) return;
  const link = await latestLinkOf(invoice.id);
  res.json(GetInvoiceLinkResponse.parse({ link: link && toLink(link) }));
});

router.post("/invoices/:invoiceId/link", async (req, res) => {
  const invoice = await ownInvoice(req.params.invoiceId, userIdOf(req), res);
  if (!invoice) return;
  const body = ReplaceInvoiceLinkBody.parse(req.body);
  const pin = body.pin ?? null;
  if (pin !== null && !isPinShaped(pin)) {
    res.status(400).json({ error: BAD_PIN });
    return;
  }
  if (!isClaimCopyShaped(body.linkWrappedKey) || !isClaimCopyShaped(body.ownerLinkKey)) {
    res.status(400).json({ error: "The new link looks damaged. Reload the page and try again." });
    return;
  }
  if (invoice.clientId !== null) {
    res.status(409).json({ error: "This invoice was sent to an Envelo account, so it has no link." });
    return;
  }
  const link = await addLink(invoice.id, { ...body, pin });
  if (!link) {
    res.status(409).json({ error: "This invoice already has a link that's on. Reload the page to see it." });
    return;
  }
  answer(res, link, 201);
});

router.delete("/invoices/:invoiceId/link", async (req, res) => {
  const invoice = await ownInvoice(req.params.invoiceId, userIdOf(req), res);
  if (!invoice) return;
  answer(res, await turnOffLink(invoice.id));
});

router.put("/invoices/:invoiceId/link/pin", async (req, res) => {
  const invoice = await ownInvoice(req.params.invoiceId, userIdOf(req), res);
  if (!invoice) return;
  const { pin } = SetInvoiceLinkPinBody.parse(req.body);
  if (pin !== null && !isPinShaped(pin)) {
    res.status(400).json({ error: BAD_PIN });
    return;
  }
  answer(res, await setLinkPin(invoice.id, pin));
});

export default router;
