import { Router, type IRouter } from "express";
import { GetPublicCheckPageResponse } from "@workspace/api-zod";
import { checkPageById } from "../lib/checkPages";
import { toVersion } from "./check";

// What a payment page link loads, signed in or not. Everything here is
// ciphertext; the key is in the part of the link browsers don't send. A page
// that never existed and one that was taken down answer the same.

const router: IRouter = Router();

router.get("/public/check/:pageId", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const stored = await checkPageById(req.params.pageId.toLowerCase());
  if (!stored) {
    res.status(404).json({ error: "This page isn't available. The link may be incomplete, or its owner took it down." });
    return;
  }
  res.json(
    GetPublicCheckPageResponse.parse({ id: stored.page.id, versions: stored.versions.map(toVersion) }),
  );
});

export default router;
