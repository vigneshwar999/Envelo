import {
  useGetPublicMetrics,
  getGetPublicMetricsQueryKey,
  type PublicMetrics,
  type PublicMetricsEvent,
} from "@workspace/api-client-react";
import { Anchor, ArrowUpRight, CheckCircle2 } from "lucide-react";

// Real numbers for the Explore page, from GET /api/public/metrics. Chain
// fields are read live from Arc Mainnet; totals are confirmed mainnet
// invoices. Every activity row links to its transaction on the explorer.

export function usePublicMetrics(enabled = true) {
  return useGetPublicMetrics({
    query: {
      enabled,
      queryKey: getGetPublicMetricsQueryKey(),
      refetchInterval: 60_000,
      staleTime: 30_000,
      retry: 1,
    },
  });
}

const DASH = "—";

export function formatUsd(amount: string | null | undefined): string {
  if (amount == null) return DASH;
  const n = Number(amount);
  if (!Number.isFinite(n)) return DASH;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCount(n: number | undefined): string {
  if (n == null) return DASH;
  return n.toLocaleString("en-US");
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

function timeAgo(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function Stat({ label, value, testId, className = "" }: { label: string; value: string; testId: string; className?: string }) {
  return (
    <div className={`min-w-0 rounded-xl border border-white/5 bg-white/[0.04] p-3.5 ${className}`}>
      <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground/50">
        {label}
      </p>
      <p className="truncate font-mono text-sm font-semibold text-foreground" data-testid={testId}>
        {value}
      </p>
    </div>
  );
}

type Props = { data?: PublicMetrics; isError: boolean };

/** Live Arc Mainnet status: latest block, RPC reply time, confirmed anchors. */
export function LiveNetworkStats({ data, isError }: Props) {
  const reachable = data?.chain.reachable === true;
  const status = isError
    ? "Live data unavailable right now"
    : !data
      ? "Reading Arc Mainnet…"
      : reachable
        ? "Arc Mainnet · live"
        : "Arc Mainnet · not answering right now";
  return (
    <>
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3.5">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-primary/30 bg-gradient-to-b from-primary/30 to-primary/10 shadow-[0_0_24px_rgba(201,206,212,0.25)]">
            <Anchor className="h-5 w-5 text-primary" />
          </span>
          <div>
            <h3 className="text-base font-semibold tracking-tight text-foreground">Arc Network</h3>
            <p className="text-xs text-muted-foreground/70" data-testid="text-network-status">
              {status}
            </p>
          </div>
        </div>
        <span
          className={`h-2 w-2 rounded-full ${reachable ? "bg-emerald-400 animate-status-pulse" : "bg-amber-400"}`}
          aria-hidden="true"
        />
      </div>
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Stat
          label="Latest block"
          testId="stat-latest-block"
          className="col-span-2 sm:col-span-1"
          value={data?.chain.latestBlock ? `#${Number(data.chain.latestBlock).toLocaleString("en-US")}` : DASH}
        />
        <Stat
          label="RPC reply"
          testId="stat-rpc-reply"
          value={data?.chain.rpcLatencyMs != null ? `${data.chain.rpcLatencyMs}ms` : DASH}
        />
        <Stat label="Anchors" testId="stat-anchors" value={formatCount(data?.totals.invoicesAnchored)} />
      </div>
    </>
  );
}

function EventRow({ e }: { e: PublicMetricsEvent }) {
  const paid = e.kind === "paid";
  const when = timeAgo(e.at);
  const detail = paid
    ? `${formatUsd(e.amountUsdc).replace("$", "")} USDC`
    : e.block
      ? `block #${Number(e.block).toLocaleString("en-US")}`
      : shortHash(e.txHash);
  return (
    <a
      href={e.txUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex items-center gap-3.5"
      data-testid={`row-activity-${e.kind}`}
    >
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
          paid ? "border-emerald-400/20 bg-emerald-400/10" : "border-violet-400/20 bg-violet-400/10"
        }`}
      >
        {paid ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
        ) : (
          <Anchor className="h-4 w-4 text-violet-400" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">
          {paid ? "Payment settled" : "Invoice anchored"}
        </p>
        <p className="truncate font-mono text-[10px] text-muted-foreground/60">
          {detail}
          {when ? ` · ${when}` : ""}
        </p>
      </div>
      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40 transition-colors group-hover:text-foreground" />
    </a>
  );
}

/** Latest real mainnet anchors and payments, each linked to Arc. */
export function LiveActivity({ data, isError }: Props) {
  const recent = data?.recent ?? [];
  return (
    <>
      <div className="mb-5 flex items-center justify-between">
        <p className="font-mono text-[9px] font-semibold uppercase tracking-[0.24em] text-muted-foreground/60">
          Live on Arc Mainnet
        </p>
        <span className="h-1.5 w-1.5 rounded-full bg-primary animate-status-pulse" />
      </div>
      <div className="space-y-4">
        {recent.map((e) => (
          <EventRow key={`${e.kind}-${e.txHash}`} e={e} />
        ))}
        {data && recent.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No mainnet activity yet. The first anchored invoice will show up here.
          </p>
        )}
        {!data && (
          <p className="text-sm text-muted-foreground">
            {isError ? "Activity cannot be loaded right now." : "Loading activity…"}
          </p>
        )}
      </div>
      {data?.network.registryUrl && (
        <a
          href={data.network.registryUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-5 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          data-testid="link-registry-explorer"
        >
          Check every anchor on the Arc explorer
          <ArrowUpRight className="h-3 w-3" />
        </a>
      )}
    </>
  );
}
