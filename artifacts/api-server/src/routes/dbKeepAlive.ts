import { Router, type IRouter, type Request, type Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { logger } from "../lib/logger";
import { isAuthorizedRecovery } from "./anchorRecovery";

// Supabase's free plan pauses a project after about a week of inactivity, and
// a paused database takes the whole app down. Two schedulers call this route
// with `Authorization: Bearer $CRON_SECRET`: Vercel Cron once a day
// (vercel.json) and a GitHub Actions workflow every two days
// (.github/workflows/keepalive.yml), so one failing scheduler is not enough to
// let the project pause.
//
// Each call does two things:
//   1. one read-only query over the app's own Postgres connection, and
//   2. one request through Supabase's API gateway (the auth health endpoint),
//      when SUPABASE_URL and SUPABASE_ANON_KEY are set. Envelo itself talks to
//      Postgres directly and never goes through the gateway, so this makes sure
//      Supabase also sees ordinary API traffic. The anon key is a public key.
// Without CRON_SECRET the route does not exist.

export type ApiPingResult = "ok" | "not configured";

async function pingDatabase(): Promise<void> {
  await db.execute(sql`select 1`);
}

export async function pingSupabaseApi(
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch,
): Promise<ApiPingResult> {
  const url = env["SUPABASE_URL"]?.trim().replace(/\/+$/, "");
  const key = env["SUPABASE_ANON_KEY"]?.trim();
  if (!url || !key) return "not configured";
  const res = await fetcher(`${url}/auth/v1/health`, {
    headers: { apikey: key, authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15_000),
  });
  // Any answer below 500 means the request reached Supabase's gateway.
  if (res.status >= 500) throw new Error(`Supabase API answered ${res.status}`);
  return "ok";
}

export async function handleDbKeepAlive(
  req: Request,
  res: Response,
  ping: () => Promise<void> = pingDatabase,
  pingApi: () => Promise<ApiPingResult> = () => pingSupabaseApi(),
): Promise<void> {
  const secret = process.env["CRON_SECRET"];
  if (!secret) {
    res.status(404).json({ error: "Not found." });
    return;
  }
  if (!isAuthorizedRecovery(req.get("authorization"), secret)) {
    res.status(401).json({ error: "Unauthorized." });
    return;
  }
  const [database, api] = await Promise.allSettled([ping(), pingApi()]);
  if (database.status === "rejected") {
    logger.error({ err: database.reason }, "Scheduled database keep-alive failed");
  }
  if (api.status === "rejected") {
    logger.error({ err: api.reason }, "Scheduled Supabase API keep-alive failed");
  }
  const body = {
    database: database.status === "fulfilled" ? "ok" : "failed",
    supabaseApi: api.status === "fulfilled" ? api.value : "failed",
    checkedAt: new Date().toISOString(),
  };
  if (database.status === "rejected" || api.status === "rejected") {
    res.status(503).json({ ok: false, ...body });
    return;
  }
  res.json({ ok: true, ...body });
}

const router: IRouter = Router();
router.get("/internal/db-keepalive", (req, res) => {
  void handleDbKeepAlive(req, res);
});
export default router;
