import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  parseUnits,
  type Hex,
} from "viem";
import {
  db,
  invoiceEventsTable,
  invoiceLinksTable,
  invoicesTable,
  usersTable,
  wrappedKeysTable,
} from "@workspace/db";
import { REGISTRY_ABI } from "../chain/registryArtifact";
import { invoiceKey } from "../chain/registry";

// Envelo Link end to end on the server: what a stranger with a link can and
// can't get, how the PIN holds up, and that only Arc can say "paid". Arc is a
// small fake node; the database is real.

const S = "test_link_sender";
const OTHER = "test_link_other";
const KEY = '{"kty":"RSA","n":"link-s","e":"AQAB"}';
const PAYEE = "0x1111111111111111111111111111111111111111";
const PAYER = "0x2222222222222222222222222222222222222222";
const REGISTRY = "0xa27cc871eee4a86ed5c5cb3f11315bff4ca2e338";
const COPY = "A".repeat(80);
const SECRET_TEXT = "c2VhbGVkLXNlY3JldA==";
const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
const hex = (n: bigint | number): Hex => `0x${n.toString(16)}`;

const arc = vi.hoisted(() => ({ anchorWorks: true }));
// Who is signed in travels with each request, so calls can run side by side.
vi.mock("../middlewares/requireAuth", () => {
  const user = (req: { get(name: string): string | undefined }) => req.get("x-test-user") || null;
  return { userIdOf: user, signedInUserId: user };
});
vi.mock("../lib/creationGate", () => ({
  creationGate: async () => ({ ok: true, payee: { address: PAYEE, linked: true } }),
}));
// Anchoring signs real transactions, so here it only marks the row.
vi.mock("../chain/arc", async (original) => ({
  ...(await original<typeof import("../chain/arc")>()),
  anchorInvoiceOnChain: async (id: string) => {
    if (!arc.anchorWorks) throw new Error("Arc is busy");
    await db
      .update(invoicesTable)
      .set({
        anchorStatus: "anchored", anchorTxHash: hash(7), anchorBlock: 100n,
        contractAddress: REGISTRY, registryVersion: 4,
      })
      .where(eq(invoicesTable.id, id));
    return true;
  },
}));

/** Payments the fake Arc has mined: transaction -> what it did. */
const mined = new Map<string, { key: Hex; amount: string; ok: boolean }>();
const paidFor = (key: unknown) => [...mined.values()].find((p) => p.ok && p.key === key);

function paidLog(tx: string, p: { key: Hex; amount: string }) {
  return {
    address: REGISTRY,
    topics: encodeEventTopics({
      abi: REGISTRY_ABI, eventName: "InvoicePaid",
      args: { invoiceKey: p.key, payer: PAYER, payee: PAYEE },
    } as never),
    data: encodeAbiParameters([{ type: "uint256" }], [parseUnits(p.amount, 18)]),
    blockNumber: hex(200), blockHash: hash(1), transactionHash: tx,
    transactionIndex: "0x0", logIndex: "0x0", removed: false,
  };
}

function answer(method: string, params: any[]): unknown {
  if (method === "eth_chainId") return hex(5042);
  if (method === "eth_blockNumber") return hex(300);
  if (method === "eth_getBlockByNumber") {
    const number = params[0] === "latest" ? hex(300) : params[0];
    return { number, timestamp: hex(1_767_300_000 + Number(number)), transactions: [] };
  }
  if (method === "eth_call") {
    const { args } = decodeFunctionData({ abi: REGISTRY_ABI, data: params[0].data });
    const block = params[1] === "latest" ? 300 : Number(params[1]);
    const paid = block >= 200 ? paidFor(args![0]) : undefined;
    const nobody = `0x${"0".repeat(40)}`;
    return encodeFunctionResult({
      abi: REGISTRY_ABI, functionName: "getAnchor",
      result: [
        `0x${"ab".repeat(32)}`, 1n, !!paid, paid ? parseUnits(paid.amount, 18) : 0n,
        paid ? PAYER : nobody, paid ? PAYEE : nobody,
      ],
    } as never);
  }
  if (method === "eth_getLogs") {
    return [...mined].filter(([, p]) => p.ok).map(([tx, p]) => paidLog(tx, p))
      .filter((log) => params[0].topics?.[1] === undefined || [params[0].topics[1]].flat().includes(log.topics[1]));
  }
  if (method === "eth_getTransactionReceipt") {
    const p = mined.get(params[0]);
    if (!p) return null;
    return {
      transactionHash: params[0], transactionIndex: "0x0", blockHash: hash(1), blockNumber: hex(200),
      from: PAYER, to: REGISTRY, cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1",
      contractAddress: null, logs: p.ok ? [paidLog(params[0], p)] : [], logsBloom: `0x${"0".repeat(512)}`,
      status: p.ok ? "0x1" : "0x0", type: "0x2",
    };
  }
  if (method === "eth_getTransactionByHash") return null;
  throw { code: -32601, message: `not faked: ${method}` };
}

const servers: Server[] = [];
async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

let api = "";
beforeAll(async () => {
  const rpc = await listen(createServer((req, res) => {
    let raw = "";
    req.on("data", (part) => (raw += part));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(raw);
      let reply: object;
      try {
        reply = { result: answer(method, params) };
      } catch (error) {
        reply = { error: error instanceof Error ? { code: -1, message: error.message } : error };
      }
      res.setHeader("content-type", "application/json").end(JSON.stringify({ jsonrpc: "2.0", id, ...reply }));
    });
  }));
  vi.stubEnv("ARC_MAINNET_RPC_URL", rpc);
  vi.stubEnv("ARC_MAINNET_ENABLED", "true");
  const [links, publicLinks, invoices] = await Promise.all([
    import("./links"), import("./publicLinks"), import("./invoices"),
  ]);
  const app = express().use(express.json());
  app.use((req, _res, next) => {
    (req as any).log = { warn: () => undefined };
    next();
  });
  api = await listen(createServer(app.use(publicLinks.default, links.default, invoices.default)));
  await db.insert(usersTable).values([
    { id: S, displayName: "Vigneshwar", publicKeyJwk: KEY, isTestPersona: true },
    { id: OTHER, displayName: "Someone Else", publicKeyJwk: '{"kty":"RSA","n":"o","e":"AQAB"}', isTestPersona: true },
  ]).onConflictDoNothing();
}, 60_000); // loads the whole chain module, which is slow on a busy computer

beforeEach(() => {
  arc.anchorWorks = true;
});

afterAll(async () => {
  const mine = await db.select({ id: invoicesTable.id }).from(invoicesTable).where(eq(invoicesTable.freelancerId, S));
  const ids = mine.map((r) => r.id);
  if (ids.length) {
    await db.delete(invoiceEventsTable).where(inArray(invoiceEventsTable.invoiceId, ids));
    await db.delete(wrappedKeysTable).where(inArray(wrappedKeysTable.invoiceId, ids));
    await db.delete(invoicesTable).where(inArray(invoicesTable.id, ids)); // links go with them
    expect(await db.select().from(invoiceLinksTable).where(inArray(invoiceLinksTable.invoiceId, ids))).toEqual([]);
  }
  await db.delete(usersTable).where(inArray(usersTable.id, [S, OTHER]));
  for (const server of servers) server.close();
  vi.unstubAllEnvs();
});

async function call(method: string, path: string, body?: unknown, as: string | null = S) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(as ? { "x-test-user": as } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as any };
}
const ask = (path: string, body: unknown = {}) => call("POST", `/public/links/${path}`, body, null);

const draft = (pin: string | null = null, extra: object = {}) => ({
  invoiceNumber: "INV-7", amountUsdc: "12.5", dueDate: "2027-02-01", fingerprint: "AB".repeat(32),
  ciphertext: SECRET_TEXT, senderWrappedKey: "WRAP", senderPublicKeyJwk: KEY,
  linkWrappedKey: COPY, ownerLinkKey: COPY, pin, ...extra,
});
async function make(pin: string | null = null) {
  const res = await call("POST", "/invoices/by-link", draft(pin));
  expect(res.status).toBe(201);
  return { id: res.body.invoice.id as string, link: res.body.link.id as string, res: res.body };
}
const tokenOf = async (link: string, pin?: string) => (await ask(`${link}/open`, { pin })).body.accessToken as string;
const eventsOf = async (id: string) =>
  (await db.select().from(invoiceEventsTable).where(eq(invoiceEventsTable.invoiceId, id)).orderBy(invoiceEventsTable.createdAt));

describe("making an invoice by link", () => {
  it("has no client account, one key copy, and is recorded on Arc", async () => {
    const { id, res } = await make();
    expect(res.invoice).toMatchObject({
      clientId: null, clientName: "By link", amountUsdc: "12.50", network: "mainnet", anchorStatus: "anchored",
    });
    expect(res.link).toMatchObject({ hasPin: false, pinLocked: false, openedAt: null, turnedOffAt: null });
    expect(await db.select().from(wrappedKeysTable).where(eq(wrappedKeysTable.invoiceId, id))).toMatchObject([{ userId: S }]);
    const list = await call("GET", "/invoices");
    expect(list.body.find((i: any) => i.id === id)).toMatchObject({
      clientName: "By link", myCopyLocked: false, counterpartyNeedsRekey: false,
    });
    // Nobody else's account can see it, and its owner can't "re-share" it.
    expect((await call("GET", `/invoices/${id}`, undefined, OTHER)).status).toBe(404);
    expect((await call("POST", `/invoices/${id}/rewrap`, { wrappedKey: "x", forPublicKeyJwk: "y" })).status).toBe(409);
    expect((await call("GET", `/invoices/${id}/pay-preview`)).status).toBe(403);
  });

  it("refuses damaged input and a stale key, and saves nothing", async () => {
    const count = async () => (await db.select().from(invoicesTable).where(eq(invoicesTable.freelancerId, S))).length;
    const before = await count();
    for (const bad of [
      { pin: "12345" }, { pin: "12345a" }, { amountUsdc: "0" }, { amountUsdc: "1.234" }, { fingerprint: "zz" },
      { linkWrappedKey: "short" }, { ownerLinkKey: "short" }, { ciphertext: "" }, { invoiceNumber: "  " },
    ]) {
      expect((await call("POST", "/invoices/by-link", draft(null, bad))).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await call("POST", "/invoices/by-link", draft(null, { senderPublicKeyJwk: "old" }))).status).toBe(409);
    expect(await count()).toBe(before);
  });
});

describe("opening a link", () => {
  it("gives the sealed copy and no account ids", async () => {
    const { id, link } = await make();
    const res = await ask(`${link}/open`);
    expect(res.cache).toBe("no-store");
    expect(res.body).toMatchObject({
      state: "open", hasPin: false, senderName: "Vigneshwar", ciphertext: SECRET_TEXT, linkWrappedKey: COPY,
      invoice: { id, status: "awaiting_payment", amountUsdc: "12.50", payeeAddress: PAYEE, chainId: 5042 },
    });
    expect(JSON.stringify(res.body)).not.toContain(S);
    expect(res.body).not.toHaveProperty("ownerLinkKey");
  });

  it("answers the same for a link that is off, unknown or malformed", async () => {
    const { id, link } = await make();
    const token = await tokenOf(link);
    expect((await call("DELETE", `/invoices/${id}/link`)).body.link).toMatchObject({ ownerLinkKey: null });
    const [row] = await db.select().from(invoiceLinksTable).where(eq(invoiceLinksTable.id, link));
    expect(row).toMatchObject({ linkWrappedKey: null, ownerLinkKey: null });
    const off = await ask(`${link}/open`);
    const unknown = await ask(`00000000-0000-4000-8000-000000000000/open`);
    expect(off.status).toBe(404);
    expect(off.body).toEqual(unknown.body);
    expect((await ask(`nonsense/open`)).body).toEqual(unknown.body);
    // A token from before is no use either.
    for (const path of ["opened", "payment"]) {
      expect((await ask(`${link}/${path}`, { accessToken: token })).status).toBe(404);
    }
    expect((await ask(`${link}/payment-submitted`, { accessToken: token, txHash: hash(9) })).status).toBe(404);
  });

  it("keeps the first open only, and not the sender's own", async () => {
    const { id, link } = await make();
    const accessToken = await tokenOf(link);
    const openedAt = async () => (await call("GET", `/invoices/${id}/link`)).body.link.openedAt;
    expect(await openedAt()).toBeNull(); // loading alone doesn't count
    await call("POST", `/public/links/${link}/opened`, { accessToken }, S);
    expect(await openedAt()).toBeNull();
    await Promise.all([1, 2, 3].map(() => ask(`${link}/opened`, { accessToken })));
    const first = await openedAt();
    expect(first).not.toBeNull();
    await call("POST", `/public/links/${link}/opened`, { accessToken }, OTHER);
    expect(await openedAt()).toBe(first);
    const opens = (await eventsOf(id)).filter((e) => e.kind === "envelope_opened");
    expect(opens).toMatchObject([{ actorId: null }]);
  });
});

describe("the PIN", () => {
  it("shows only the sender's name until it is right", async () => {
    const { link } = await make("204816");
    const closed = await ask(`${link}/open`);
    expect(closed.body).toEqual({
      state: "pin", hasPin: true, senderName: "Vigneshwar", wrongPin: false, triesLeft: 5,
      accessToken: null, linkWrappedKey: null, ciphertext: null, invoice: null,
    });
    expect((await ask(`${link}/open`, { pin: "000000" })).body).toMatchObject({ state: "pin", wrongPin: true, triesLeft: 4, invoice: null });
    expect((await ask(`${link}/open`, { pin: "abc" })).body).toMatchObject({ wrongPin: false, triesLeft: 4 }); // not a try
    expect((await ask(`${link}/open`, { accessToken: "guess" })).body.state).toBe("pin");
    for (const path of ["opened", "payment"]) {
      expect((await ask(`${link}/${path}`, { accessToken: "guess" })).status).toBe(403);
    }
    const right = await ask(`${link}/open`, { pin: "204816" });
    expect(right.body).toMatchObject({ state: "open", ciphertext: SECRET_TEXT });
    // The same tab goes on without the PIN, and the count starts over.
    expect((await ask(`${link}/open`, { accessToken: right.body.accessToken })).body.state).toBe("open");
    expect((await ask(`${link}/open`)).body).toMatchObject({ state: "pin", triesLeft: 5 });
    const [row] = await db.select().from(invoiceLinksTable).where(eq(invoiceLinksTable.id, link));
    expect(JSON.stringify(row)).not.toContain("204816");
  });

  it("locks after five wrong tries, even when they come all at once", async () => {
    const { id, link } = await make("204816");
    const guesses = await Promise.all(
      Array.from({ length: 25 }, (_, i) => ask(`${link}/open`, { pin: String(100000 + i) })),
    );
    expect(guesses.filter((g) => g.body.wrongPin)).toHaveLength(4);
    expect(guesses.filter((g) => g.body.state === "locked")).toHaveLength(21);
    expect((await ask(`${link}/open`, { pin: "204816" })).body).toMatchObject({ state: "locked", invoice: null });
    expect((await ask(`${link}/open`)).body.state).toBe("locked");
    expect((await call("GET", `/invoices/${id}/link`)).body.link).toMatchObject({ pinLocked: true });
    // A new PIN from the sender unlocks it, and the old one stays wrong.
    expect((await call("PUT", `/invoices/${id}/link/pin`, { pin: "135790" })).body.link).toMatchObject({ hasPin: true, pinLocked: false });
    expect((await ask(`${link}/open`, { pin: "204816" })).body.wrongPin).toBe(true);
    expect((await ask(`${link}/open`, { pin: "135790" })).body.state).toBe("open");
  });

  it("closes the page for people who had it open when it changes", async () => {
    const { id, link } = await make();
    const accessToken = await tokenOf(link);
    await call("PUT", `/invoices/${id}/link/pin`, { pin: "135790" });
    expect((await ask(`${link}/payment`, { accessToken })).status).toBe(403);
    expect((await ask(`${link}/open`, { accessToken })).body.state).toBe("pin");
    await call("PUT", `/invoices/${id}/link/pin`, { pin: null });
    expect((await ask(`${link}/open`)).body.state).toBe("open");
  });
});

describe("the sender's link controls", () => {
  it("belong to the sender alone", async () => {
    const { id } = await make();
    const copies = { linkWrappedKey: COPY, ownerLinkKey: COPY };
    for (const [method, path, body] of [
      ["GET", "link", undefined], ["POST", "link", copies], ["DELETE", "link", undefined], ["PUT", "link/pin", { pin: "111111" }],
    ] as const) {
      expect((await call(method, `/invoices/${id}/${path}`, body, OTHER)).status, `${method} ${path}`).toBe(404);
    }
    expect((await call("GET", `/invoices/${id}/link`)).body.link.turnedOffAt).toBeNull();
    expect((await call("PUT", `/invoices/${id}/link/pin`, { pin: "1" })).status).toBe(400);
  });

  it("make one new link only after the old one is off", async () => {
    const { id, link } = await make();
    const copies = { linkWrappedKey: COPY, ownerLinkKey: COPY };
    expect((await call("POST", `/invoices/${id}/link`, copies)).status).toBe(409);
    await call("DELETE", `/invoices/${id}/link`);
    expect((await call("DELETE", `/invoices/${id}/link`)).status).toBe(404);
    expect((await call("PUT", `/invoices/${id}/link/pin`, { pin: "111111" })).status).toBe(404);
    const made = await Promise.all([1, 2, 3].map(() => call("POST", `/invoices/${id}/link`, copies)));
    expect(made.map((m) => m.status).sort()).toEqual([201, 409, 409]);
    const fresh = (await call("GET", `/invoices/${id}/link`)).body.link.id;
    expect(fresh).not.toBe(link);
    expect((await ask(`${fresh}/open`)).body.state).toBe("open");
    expect((await ask(`${link}/open`)).status).toBe(404);
  });
});

describe("paying by link", () => {
  it("hands out the exact payment, and counts it once Arc confirms", async () => {
    const { id, link } = await make();
    const accessToken = await tokenOf(link);
    const ready = await ask(`${link}/payment`, { accessToken });
    expect(ready.body).toMatchObject({
      unavailableReason: null,
      transaction: { chainId: 5042, chainIdHex: "0x13b2", to: REGISTRY, value: hex(parseUnits("12.5", 18)) },
    });
    const { functionName, args } = decodeFunctionData({ abi: REGISTRY_ABI, data: ready.body.transaction.data });
    expect([functionName, args![0], args![1]]).toEqual(["payInvoice", invoiceKey(id), PAYEE]);

    const send = (txHash: string) => ask(`${link}/payment-submitted`, { accessToken, txHash });
    expect((await send("0x12")).status).toBe(400);
    // Someone else's payment, a short one and a failed one pay nothing here.
    mined.set(hash(21), { key: invoiceKey("another"), amount: "12.5", ok: true });
    mined.set(hash(22), { key: invoiceKey(id), amount: "12.5", ok: false });
    expect((await send(hash(21))).status).toBe(409);
    expect((await send(hash(22))).status).toBe(409);
    expect((await call("GET", `/invoices/${id}`)).body.status).toBe("awaiting_payment");

    mined.set(hash(23), { key: invoiceKey(id), amount: "12.5", ok: true });
    const paid = await send(hash(23));
    expect(paid.body).toMatchObject({ status: "paid", invoice: { status: "paid", payTxHash: hash(23), payerAddress: PAYER } });
    expect((await send(hash(21))).body).toMatchObject({ status: "paid", invoice: { payTxHash: hash(23) } }); // can't be overwritten
    const [event, ...more] = (await eventsOf(id)).filter((e) => e.kind === "paid");
    expect(more).toEqual([]);
    expect(event).toMatchObject({ actorId: null, txHash: hash(23) });
    expect(event!.detail).toMatch(/^Someone with the link paid 12\.50 USDC to Vigneshwar on Arc Mainnet/);
    // The link is now the receipt, and nothing is left to pay.
    expect((await ask(`${link}/payment`, { accessToken })).body).toMatchObject({ transaction: null, unavailableReason: null });
    expect((await ask(`${link}/open`)).body.invoice.status).toBe("paid");
  });

  it("finds a payment nobody reported and never offers a second one", async () => {
    const { id, link } = await make();
    const accessToken = await tokenOf(link);
    expect((await ask(`${link}/payment`, { accessToken })).body.transaction).not.toBeNull();
    mined.set(hash(31), { key: invoiceKey(id), amount: "12.5", ok: true });
    // Straight after the last look, so the 15 second wait would still apply.
    const seen = await ask(`${link}/payment`, { accessToken });
    expect(seen.body).toMatchObject({ transaction: null, invoice: { status: "paid", payerAddress: PAYER } });
  });

  it("is readable but not payable until Arc has the record, and finishes it itself", async () => {
    arc.anchorWorks = false;
    const { link, res } = await make();
    expect(res.invoice.anchorStatus).toBe("pending");
    const accessToken = await tokenOf(link);
    const waiting = await ask(`${link}/payment`, { accessToken });
    expect(waiting.body).toMatchObject({ transaction: null, invoice: { anchorStatus: "pending" } });
    expect(waiting.body.unavailableReason).toMatch(/still being anchored/);
    arc.anchorWorks = true;
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 16_000 });
    const done = await ask(`${link}/payment`, { accessToken });
    vi.useRealTimers();
    expect(done.body).toMatchObject({ unavailableReason: null, invoice: { anchorStatus: "anchored" } });
  });
});
