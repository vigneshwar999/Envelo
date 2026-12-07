import { Router, type IRouter } from "express";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db, invoicesTable, usersTable } from "@workspace/db";
import { GetPublicMetricsResponse } from "@workspace/api-zod";
import { ARC_MAINNET, mainnetAvailability, type ArcNetwork } from "../chain/networks";
import { logger } from "../lib/logger";
import { fmt2 } from "../lib/serializers";

// Public numbers for the Explore page, replacing its old placeholder stats.
//
// Two sources, both honest about what they are:
//   - chain: read from Arc Mainnet on each refresh (latest block, how long the
//     RPC took to answer, whether the registry address holds code).
//   - totals and recent activity: Envelo's own records of mainnet invoices,
//     counted only once Arc confirmed the anchor, without demo/test accounts.
//     Every recent item carries its Arc transaction link, so anyone can check
//     it on the explorer. (Arc's RPC refuses log queries across the registry's
//     whole lifetime, so a per-request chain scan is not an option.)
// Nothing private leaves: no invoice ids, numbers, parties or descriptions.
// Payment amounts are already public in the payment transaction itself.

const CACHE_MS = 60_000;
const RECENT_LIMIT = 5;
const CHAIN_TIMEOUT_MS = 4_000;

export type RecentEvent = {
  kind: "anchored" | "paid";
  txHash: string;
  txUrl: string;
  block: string | null;
  amountUsdc: string | null;
  at: string | null;
};

export function txUrl(explorerBaseUrl: string, hash: string): string {
  return `${explorerBaseUrl.replace(/\/+$/, "")}/tx/${hash}`;
}

/** Newest first; items without a time sort last; at most `limit`. */
export function mergeRecent(
  anchors: { txHash: string | null; block: bigint | null; at: Date | null }[],
  payments: { txHash: string | null; amountUsdc: string; at: Date | null }[],
  explorerBaseUrl: string,
  limit = RECENT_LIMIT,
): RecentEvent[] {
  const events: (RecentEvent & { t: number })[] = [];
  for (const a of anchors) {
    if (!a.txHash) continue;
    events.push({
      kind: "anchored",
      txHash: a.txHash,
      txUrl: txUrl(explorerBaseUrl, a.txHash),
      block: a.block != null ? a.block.toString() : null,
      amountUsdc: null,
      at: a.at ? a.at.toISOString() : null,
      t: a.at ? a.at.getTime() : -Infinity,
    });
  }
  for (const p of payments) {
    if (!p.txHash) continue;
    events.push({
      kind: "paid",
      txHash: p.txHash,
      txUrl: txUrl(explorerBaseUrl, p.txHash),
      block: null,
      amountUsdc: fmt2(p.amountUsdc),
      at: p.at ? p.at.toISOString() : null,
      t: p.at ? p.at.getTime() : -Infinity,
    });
  }
  return events
    .sort((x, y) => y.t - x.t)
    .slice(0, limit)
    .map(({ t: _t, ...e }) => e);
}

type ChainReader = Pick<ArcNetwork["publicClient"], "getBlockNumber" | "getCode">;

/** Live reads from Arc; never throws, reports `reachable: false` instead. */
export async function readChain(
  client: ChainReader,
  registry: `0x${string}` | null,
  now: () => number = () => performance.now(),
) {
  const withTimeout = <T>(p: Promise<T>) =>
    Promise.race([
      p,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Arc RPC timed out")), CHAIN_TIMEOUT_MS),
      ),
    ]);
  try {
    const start = now();
    const block = await withTimeout(client.getBlockNumber({ cacheTime: 0 }));
    const rpcLatencyMs = Math.max(0, Math.round(now() - start));
    let registryDeployed: boolean | null = null;
    if (registry) {
      const code = await withTimeout(client.getCode({ address: registry })).catch(() => null);
      registryDeployed = code == null ? null : code !== "0x";
    }
    return { reachable: true, latestBlock: block.toString(), rpcLatencyMs, registryDeployed };
  } catch (err) {
    logger.warn({ err }, "Public metrics could not reach Arc Mainnet");
    return { reachable: false, latestBlock: null, rpcLatencyMs: null, registryDeployed: null };
  }
}

async function readTotals(chainId: number) {
  const real = and(
    eq(invoicesTable.chainId, chainId),
    eq(usersTable.isTestPersona, false),
  );
  const [counts] = await db
    .select({
      anchored: sql<number>`count(*) filter (where ${invoicesTable.anchorStatus} = 'anchored')`.mapWith(Number),
      paid: sql<number>`count(*) filter (where ${invoicesTable.status} = 'paid')`.mapWith(Number),
      settled: sql<string | null>`sum(${invoicesTable.amountUsdc}) filter (where ${invoicesTable.status} = 'paid')`,
    })
    .from(invoicesTable)
    .innerJoin(usersTable, eq(usersTable.id, invoicesTable.freelancerId))
    .where(real);
  const anchors = await db
    .select({ txHash: invoicesTable.anchorTxHash, block: invoicesTable.anchorBlock, at: invoicesTable.createdAt })
    .from(invoicesTable)
    .innerJoin(usersTable, eq(usersTable.id, invoicesTable.freelancerId))
    .where(and(real, eq(invoicesTable.anchorStatus, "anchored"), isNotNull(invoicesTable.anchorTxHash)))
    .orderBy(desc(invoicesTable.createdAt))
    .limit(RECENT_LIMIT);
  const payments = await db
    .select({ txHash: invoicesTable.payTxHash, amountUsdc: invoicesTable.amountUsdc, at: invoicesTable.paidAt })
    .from(invoicesTable)
    .innerJoin(usersTable, eq(usersTable.id, invoicesTable.freelancerId))
    .where(and(real, eq(invoicesTable.status, "paid"), isNotNull(invoicesTable.payTxHash)))
    .orderBy(desc(invoicesTable.paidAt))
    .limit(RECENT_LIMIT);
  return {
    totals: {
      invoicesAnchored: counts?.anchored ?? 0,
      invoicesPaid: counts?.paid ?? 0,
      usdcSettled: fmt2(counts?.settled ?? "0"),
    },
    anchors,
    payments,
  };
}

async function buildMetrics(network: ArcNetwork = ARC_MAINNET) {
  const registry = network.registryAddress;
  const [chain, data] = await Promise.all([
    readChain(network.publicClient, registry),
    readTotals(network.chainId),
  ]);
  return GetPublicMetricsResponse.parse({
    network: {
      name: network.name,
      chainId: network.chainId,
      explorerBaseUrl: network.explorerBaseUrl,
      registryAddress: registry,
      mainnetEnabled: mainnetAvailability().enabled,
      registryUrl: registry
        ? `${network.explorerBaseUrl.replace(/\/+$/, "")}/address/${registry}`
        : null,
    },
    chain,
    totals: data.totals,
    recent: mergeRecent(data.anchors, data.payments, network.explorerBaseUrl),
    generatedAt: new Date().toISOString(),
  });
}

/** One shared result per minute, and one build at a time. */
export function cached<T>(build: () => Promise<T>, ttlMs: number, now = () => Date.now()) {
  let value: { at: number; data: T } | null = null;
  let inFlight: Promise<T> | null = null;
  return async (): Promise<T> => {
    if (value && now() - value.at < ttlMs) return value.data;
    inFlight ??= build()
      .then((data) => {
        value = { at: now(), data };
        return data;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}

const getMetrics = cached(() => buildMetrics(), CACHE_MS);

const router: IRouter = Router();
router.get("/public/metrics", async (_req, res) => {
  const data = await getMetrics();
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(data);
});
export default router;
