import { afterEach, describe, expect, it } from "vitest";
import { handleDbKeepAlive, pingSupabaseApi, type ApiPingResult } from "./dbKeepAlive";

const originalSecret = process.env["CRON_SECRET"];
afterEach(() => {
  if (originalSecret === undefined) delete process.env["CRON_SECRET"];
  else process.env["CRON_SECRET"] = originalSecret;
});

function response() {
  return {
    code: 200,
    body: null as unknown,
    status(code: number) { this.code = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
}
const request = (header?: string) => ({
  get(name: string) { return name === "authorization" ? header : undefined; },
});

type Req = Parameters<typeof handleDbKeepAlive>[0];
type Res = Parameters<typeof handleDbKeepAlive>[1];
const apiOk = async (): Promise<ApiPingResult> => "ok";
const run = async (
  header: string | undefined,
  ping: () => Promise<void>,
  pingApi: () => Promise<ApiPingResult> = apiOk,
) => {
  const res = response();
  await handleDbKeepAlive(request(header) as unknown as Req, res as unknown as Res, ping, pingApi);
  return res;
};

describe("database keep-alive", () => {
  it("does not exist without CRON_SECRET", async () => {
    delete process.env["CRON_SECRET"];
    let pinged = false;
    const res = await run("Bearer x", async () => { pinged = true; });
    expect(res.code).toBe(404);
    expect(pinged).toBe(false);
  });

  it("rejects a wrong secret without touching the database", async () => {
    process.env["CRON_SECRET"] = "right";
    let pinged = false;
    const res = await run("Bearer wrong", async () => { pinged = true; });
    expect(res.code).toBe(401);
    expect(pinged).toBe(false);
  });

  it("pings the database with the right secret", async () => {
    process.env["CRON_SECRET"] = "right";
    let pinged = false;
    const res = await run("Bearer right", async () => { pinged = true; });
    expect(res.code).toBe(200);
    expect(pinged).toBe(true);
  });

  it("reports 503 when the database does not answer", async () => {
    process.env["CRON_SECRET"] = "right";
    const res = await run("Bearer right", async () => { throw new Error("paused"); });
    expect(res.code).toBe(503);
  });

  it("reports 503 when the Supabase API does not answer", async () => {
    process.env["CRON_SECRET"] = "right";
    const res = await run("Bearer right", async () => {}, async () => { throw new Error("down"); });
    expect(res.code).toBe(503);
    expect(res.body).toMatchObject({ database: "ok", supabaseApi: "failed" });
  });
});

describe("Supabase API ping", () => {
  const ok = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch;

  it("is skipped when not configured", async () => {
    expect(await pingSupabaseApi({}, ok(200))).toBe("not configured");
  });

  it("calls the auth health endpoint with the anon key", async () => {
    let url = "";
    let key: string | null = null;
    const fetcher = (async (u: string, init: RequestInit) => {
      url = u;
      key = new Headers(init.headers).get("apikey");
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const result = await pingSupabaseApi({ SUPABASE_URL: "https://abc.supabase.co/", SUPABASE_ANON_KEY: "anon" }, fetcher);
    expect(result).toBe("ok");
    expect(url).toBe("https://abc.supabase.co/auth/v1/health");
    expect(key).toBe("anon");
  });

  it("counts a 4xx as reaching the gateway and a 5xx as a failure", async () => {
    const env = { SUPABASE_URL: "https://abc.supabase.co", SUPABASE_ANON_KEY: "anon" };
    expect(await pingSupabaseApi(env, ok(401))).toBe("ok");
    await expect(pingSupabaseApi(env, ok(503))).rejects.toThrow("503");
  });
});
