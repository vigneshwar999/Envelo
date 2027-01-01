import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { db, invoiceEventsTable, invoicesTable, usersTable } from "@workspace/db";
import { REGISTRY_ABI } from "../chain/registryArtifact";
import { invoiceKey } from "../chain/registry";

// A client paid from their own wallet and the app did not see it. Opening the
// invoice later has to find the transaction and its date, on a node that
// refuses event searches over more than 10,000 blocks.

const F = "test_missed_payment_from";
const C = "test_missed_payment_client";
const PAYEE = "0x1111111111111111111111111111111111111111";
const PAYER = "0x2222222222222222222222222222222222222222";
const REGISTRY = "0xa27cc871eee4a86ed5c5cb3f11315bff4ca2e338";
const TX: Hex = `0x${"ab".repeat(32)}`;
const LATEST = 5_000_000n;
const ANCHORED_IN = 1_000_000n;
const GENESIS = Date.UTC(2026, 10, 1) / 1000;
const timeOf = (block: bigint) => GENESIS + Number(block) / 2;

vi.mock("../middlewares/requireAuth", () => ({ userIdOf: () => C }));

const hex = (n: bigint | number): Hex => `0x${n.toString(16)}`;
const arc = { paidIn: 2_345_678n, key: "0x" as Hex, refuseSearches: false, searches: 0 };

function answer(method: string, params: any[]): unknown {
  if (method === "eth_chainId") return hex(5042);
  if (method === "eth_blockNumber") return hex(LATEST);
  if (method === "eth_getBlockByNumber") {
    const block = BigInt(params[0]);
    return { number: hex(block), timestamp: hex(timeOf(block)), transactions: [] };
  }
  if (method === "eth_call") {
    const block = params[1] === "latest" ? LATEST : BigInt(params[1]);
    const { args } = decodeFunctionData({ abi: REGISTRY_ABI, data: params[0].data });
    const paid = args![0] === arc.key && block >= arc.paidIn;
    return encodeFunctionResult({
      abi: REGISTRY_ABI,
      functionName: "getAnchor",
      result: [
        `0x${"ab".repeat(32)}`, 1n, paid,
        paid ? parseUnits("12.50", 18) : 0n, paid ? PAYER : `0x${"0".repeat(40)}`, paid ? PAYEE : `0x${"0".repeat(40)}`,
      ],
    } as never);
  }
  if (method === "eth_getLogs") {
    arc.searches += 1;
    const [from, to] = [BigInt(params[0].fromBlock), params[0].toBlock === "latest" ? LATEST : BigInt(params[0].toBlock)];
    if (arc.refuseSearches || to - from + 1n > 10_000n) {
      throw { code: -32012, message: "requested range too large" };
    }
    if (arc.paidIn < from || arc.paidIn > to) return [];
    return [{
      address: REGISTRY,
      topics: encodeEventTopics({
        abi: REGISTRY_ABI,
        eventName: "InvoicePaid",
        args: { invoiceKey: arc.key, payer: PAYER, payee: PAYEE },
      } as never),
      data: encodeAbiParameters([{ type: "uint256" }], [parseUnits("12.50", 18)]),
      blockNumber: hex(arc.paidIn), blockHash: TX, transactionHash: TX,
      transactionIndex: "0x0", logIndex: "0x0", removed: false,
    }];
  }
  throw { code: -32601, message: `not faked: ${method}` };
}

const servers: Server[] = [];
async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

let api = "";
const ids: string[] = [];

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
  const { default: invoices } = await import("./invoices");
  api = await listen(createServer(express().use(express.json()).use(invoices)));
  await db
    .insert(usersTable)
    .values([F, C].map((id) => ({ id, displayName: id, isTestPersona: true })))
    .onConflictDoNothing();
});

beforeEach(() => {
  Object.assign(arc, { paidIn: 2_345_678n, refuseSearches: false, searches: 0 });
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 30) });
});
afterEach(() => vi.useRealTimers());

afterAll(async () => {
  await db.delete(invoiceEventsTable).where(inArray(invoiceEventsTable.invoiceId, ids));
  await db.delete(invoicesTable).where(inArray(invoicesTable.id, ids));
  await db.delete(usersTable).where(inArray(usersTable.id, [F, C]));
  for (const server of servers) server.close();
  vi.unstubAllEnvs();
});

async function invoice(): Promise<string> {
  const [row] = await db
    .insert(invoicesTable)
    .values({
      invoiceNumber: `MP-${ids.length}`, freelancerId: F, clientId: C, amountUsdc: "12.50",
      fingerprint: "ab".repeat(32), ciphertext: "dGVzdA==", chainId: 5042,
      anchorStatus: "anchored", anchorTxHash: TX, anchorBlock: ANCHORED_IN,
      contractAddress: REGISTRY, registryVersion: 4, payeeAddress: PAYEE, paymentSalt: `0x${"cd".repeat(32)}`,
    })
    .returning();
  ids.push(row!.id);
  arc.key = invoiceKey(row!.id);
  return row!.id;
}

async function open(id: string) {
  const res = await fetch(`${api}/invoices/${id}`);
  expect(res.status).toBe(200);
  return (await res.json()) as { status: string; payTxHash: string | null; paidAt: string };
}

const paidEvents = (id: string) =>
  db.select().from(invoiceEventsTable).where(eq(invoiceEventsTable.invoiceId, id));
const paidOn = () => new Date(timeOf(arc.paidIn) * 1000).toISOString();

describe("a payment the app did not see", () => {
  it("is recorded with its transaction and the day it was paid", async () => {
    const id = await invoice();
    const seen = await open(id);
    expect(seen).toMatchObject({ status: "paid", payTxHash: TX, paidAt: paidOn() });
    expect(await paidEvents(id)).toMatchObject([{ kind: "paid", txHash: TX }]);
    expect(arc.searches).toBe(2);
  });

  it("is looked up again later when the transaction could not be found", async () => {
    const id = await invoice();
    arc.refuseSearches = true;
    expect(await open(id)).toMatchObject({ status: "paid", payTxHash: null });
    expect(await paidEvents(id)).toMatchObject([{ kind: "paid", txHash: null }]);

    arc.refuseSearches = false;
    vi.setSystemTime(Date.now() + 60_000);
    expect(await open(id)).toMatchObject({ payTxHash: null }); // too soon to ask again

    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(await open(id)).toMatchObject({ status: "paid", payTxHash: TX, paidAt: paidOn() });
    expect(await paidEvents(id)).toMatchObject([{ kind: "paid", txHash: TX }]);

    const before = arc.searches;
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await open(id);
    expect(arc.searches).toBe(before); // found once, never searched again
  });

  it("stays unpaid while the contract says so", async () => {
    const id = await invoice();
    arc.paidIn = LATEST + 1n;
    expect(await open(id)).toMatchObject({ status: "awaiting_payment", payTxHash: null });
    expect(arc.searches).toBe(0);
  });
});
