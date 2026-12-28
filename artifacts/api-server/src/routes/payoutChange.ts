import { Router, type IRouter } from "express";
import type { PayoutChangeRow } from "@workspace/db";
import {
  ApprovePayoutChangeBody,
  ApprovePayoutChangeResponse,
  CancelPayoutChangeResponse,
  GetPayoutChangeResponse,
  RequestPayoutChangeBody,
} from "@workspace/api-zod";
import {
  approvePayoutChange,
  cancelPayoutChange,
  payoutChangeMessage,
  pendingPayoutChange,
  requestPayoutChange,
} from "../lib/payoutChange";
import { readPayoutAddress, toUser, walletAddresses } from "../lib/profile";
import { userIdOf } from "../middlewares/requireAuth";

// Changing or unlinking a payout wallet that is already linked. The rules
// live in lib/payoutChange; linking a first wallet is PUT
// /users/me/payout-address.

const router: IRouter = Router();

function toStatus(change: PayoutChangeRow | null) {
  return {
    pending: change && {
      id: change.id,
      fromAddress: change.fromAddress,
      toAddress: change.toAddress,
      createdAt: change.createdAt.toISOString(),
      effectiveAt: change.effectiveAt.toISOString(),
      message: payoutChangeMessage(change),
    },
  };
}

router.get("/users/me/payout-change", async (req, res) => {
  res.json(GetPayoutChangeResponse.parse(toStatus(await pendingPayoutChange(userIdOf(req)))));
});

router.post("/users/me/payout-change", async (req, res) => {
  const userId = userIdOf(req);
  const body = RequestPayoutChangeBody.parse(req.body);
  const read = await readPayoutAddress(userId, body.address);
  if (!read.ok) {
    res.status(400).json({ error: read.error });
    return;
  }
  const result = await requestPayoutChange(userId, read.address);
  if (!result.ok) {
    if (result.reason === "no_user") {
      res.status(404).json({
        error: "Your account exists but has not been set up in this app yet.",
      });
      return;
    }
    res.status(409).json({
      error:
        result.reason === "nothing_linked"
          ? "No wallet is linked right now, so there is nothing to change. Link one directly."
          : "That is the wallet you have linked already.",
    });
    return;
  }
  req.log.info({ msg: "payout wallet change requested", unlink: result.change.toAddress === null });
  res.status(201).json(GetPayoutChangeResponse.parse(toStatus(result.change)));
});

router.post("/users/me/payout-change/approve", async (req, res) => {
  const userId = userIdOf(req);
  const body = ApprovePayoutChangeBody.parse(req.body);
  const result = await approvePayoutChange(userId, body.id, body.signature);
  if (!result.ok) {
    if (result.reason === "not_open") {
      res.status(409).json({
        error: "That request is no longer open. Reload the page to see where things stand.",
      });
      return;
    }
    res.status(400).json({
      error:
        "That signature isn't from the wallet linked now. Switch your wallet app to that account and sign again. Smart wallets can't sign this yet, so the change will apply by itself after 48 hours.",
    });
    return;
  }
  req.log.info({ msg: "payout wallet change approved by the old wallet" });
  const wallets = await walletAddresses();
  res.json(ApprovePayoutChangeResponse.parse(toUser(result.user, wallets.get(userId) ?? null)));
});

router.post("/users/me/payout-change/cancel", async (req, res) => {
  await cancelPayoutChange(userIdOf(req));
  req.log.info({ msg: "payout wallet change cancelled" });
  res.json(CancelPayoutChangeResponse.parse({ pending: null }));
});

export default router;
