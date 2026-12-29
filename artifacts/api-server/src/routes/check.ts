import { Router, type IRouter, type Response } from "express";
import type { CheckVersionRow } from "@workspace/db";
import {
  AddCheckVersionBody,
  CreateCheckPageBody,
  GetMyCheckPageResponse,
  SetCheckPageKeyBody,
} from "@workspace/api-zod";
import {
  MAX_VERSIONS,
  MAX_VERSIONS_PER_DAY,
  addCheckVersion,
  checkPageOf,
  createCheckPage,
  deleteCheckPage,
  isHashShaped,
  isPageId,
  isSealedShaped,
  isWrappedKeyShaped,
  setCheckPageKey,
  type StoredCheckPage,
  type WriteResult,
} from "../lib/checkPages";
import { userIdOf } from "../middlewares/requireAuth";

// The owner's side of Envelo Check. See lib/checkPages for what the server
// does and doesn't know about a page.

const router: IRouter = Router();
const DAMAGED = "The sealed page looks damaged. Reload and try again. Nothing was saved.";

export function toVersion(row: CheckVersionRow) {
  return {
    number: row.number,
    hash: row.hash,
    sealed: row.sealed,
    createdAt: row.createdAt.toISOString(),
  };
}

function toResult(stored: StoredCheckPage | null) {
  return GetMyCheckPageResponse.parse({
    page: stored && {
      id: stored.page.id,
      ownerWrappedKey: stored.page.ownerWrappedKey,
      versions: stored.versions.map(toVersion),
    },
  });
}

const REFUSALS: Record<Extract<WriteResult, { ok: false }>["reason"], [number, string]> = {
  no_user: [409, "Your account is still being set up. Reload the page and try again."],
  key_changed: [
    409,
    "Your envelope key changed since this page loaded. Reload and try again. Nothing was saved.",
  ],
  exists: [409, "You already have a payment page. Reload to see it."],
  no_page: [404, "There is no payment page to update. Reload to see where things stand."],
  out_of_date: [
    409,
    "The page was updated somewhere else in the meantime. Reload before you change it. Nothing was saved.",
  ],
  too_many: [
    429,
    `A page can change up to ${MAX_VERSIONS_PER_DAY} times a day and ${MAX_VERSIONS} times in total. Nothing was saved.`,
  ],
};

function answer(res: Response, result: WriteResult, status: number) {
  if (!result.ok) {
    const [code, error] = REFUSALS[result.reason];
    res.status(code).json({ error });
    return;
  }
  res.status(status).json(toResult(result.stored));
}

router.get("/check/page", async (req, res) => {
  res.json(toResult(await checkPageOf(userIdOf(req))));
});

router.post("/check/page", async (req, res) => {
  const body = CreateCheckPageBody.parse(req.body);
  if (
    !isPageId(body.id) ||
    !isHashShaped(body.hash) ||
    !isSealedShaped(body.sealed) ||
    !isWrappedKeyShaped(body.ownerWrappedKey)
  ) {
    res.status(400).json({ error: DAMAGED });
    return;
  }
  answer(res, await createCheckPage({ ownerId: userIdOf(req), ...body }), 201);
});

router.post("/check/page/versions", async (req, res) => {
  const body = AddCheckVersionBody.parse(req.body);
  if (
    !isPageId(body.pageId) ||
    !Number.isInteger(body.number) ||
    !isHashShaped(body.hash) ||
    !isHashShaped(body.previousHash) ||
    !isSealedShaped(body.sealed)
  ) {
    res.status(400).json({ error: DAMAGED });
    return;
  }
  answer(res, await addCheckVersion({ ownerId: userIdOf(req), ...body }), 201);
});

router.put("/check/page/key", async (req, res) => {
  const body = SetCheckPageKeyBody.parse(req.body);
  if (!isPageId(body.pageId) || !isWrappedKeyShaped(body.ownerWrappedKey)) {
    res.status(400).json({ error: DAMAGED });
    return;
  }
  answer(res, await setCheckPageKey({ ownerId: userIdOf(req), ...body }), 200);
});

router.delete("/check/page", async (req, res) => {
  await deleteCheckPage(userIdOf(req));
  req.log.info({ msg: "payment page taken down" });
  res.json(toResult(null));
});

export default router;
