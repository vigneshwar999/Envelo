import {
  useGetPublicMetrics,
  getGetPublicMetricsQueryKey,
  type PublicMetrics,
  type PublicMetricsEvent,
} from "@workspace/api-client-react";
import { Anchor, ArrowUpRight, CheckCircle2 } from "lucide-react";

// Real numbers for the Explore page, from GET /api/public/metrics. Chain
// fields are read live from Arc Mainnet; totals are confirmed mainnet
// invoices. Anchors link to their transaction on the explorer. Payments don't,
// and no amount is shown: what a client paid is not ours to publish.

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

/** Stands in for an amount we don't publish. */
export function HiddenAmount() {
  return (
    <>
      <span aria-hidden="true">*****</span>
      <span className="sr-only">hidden</span>
    </>
  );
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
    <div className={`vault-soft min-w-0 rounded-xl p-3.5 ${className}`}>
      <p className="vault-eyebrow mb-1.5 text-[9px] tracking-[0.18em]">
        {label}
      </p>
      <p className="truncate font-plexmono text-sm font-medium text-[var(--v-ink)]" data-testid={testId}>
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
          <span className="vault-status-tile flex h-11 w-11 items-center justify-center rounded-xl">
            <Anchor className="h-5 w-5 text-[var(--v-icon)]" />
          </span>
          <div>
            <h3 className="font-serif text-lg font-semibold">Arc Network</h3>
            <p className="text-xs text-[var(--v-muted)]" data-testid="text-network-status">
              {status}
            </p>
          </div>
        </div>
        <span
          className={`h-2 w-2 rounded-full ${reachable ? "bg-[var(--v-ok)] animate-status-pulse" : "bg-[var(--v-warn)]"}`}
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
  const detail = e.block
    ? `block #${Number(e.block).toLocaleString("en-US")}`
    : e.txHash
      ? shortHash(e.txHash)
      : DASH;
  const row = (
    <>
      <span
        className="vault-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
      >
        {paid ? (
          <CheckCircle2 className="h-4 w-4 text-[var(--v-ok)]" />
        ) : (
          <Anchor className="h-4 w-4 text-[var(--v-icon)]" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-[var(--v-ink)]">
          {paid ? "Payment settled" : "Invoice anchored"}
        </p>
        <p className="truncate font-plexmono text-[10px] text-[var(--v-muted)]">
          {paid ? (
            <>
              <HiddenAmount /> USDC
            </>
          ) : (
            detail
          )}
          {when ? ` · ${when}` : ""}
        </p>
      </div>
      {e.txUrl && (
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--v-faint)] transition-colors group-hover:text-[var(--v-ink)]" />
      )}
    </>
  );
  const testId = `row-activity-${e.kind}`;
  return e.txUrl ? (
    <a
      href={e.txUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex items-center gap-3.5"
      data-testid={testId}
    >
      {row}
    </a>
  ) : (
    <div className="flex items-center gap-3.5" data-testid={testId}>
      {row}
    </div>
  );
}

/** Latest real mainnet anchors and payments. */
export function LiveActivity({ data, isError }: Props) {
  const recent = data?.recent ?? [];
  return (
    <>
      <div className="mb-5 flex items-center justify-between">
        <p className="vault-eyebrow text-[10px]">
          Live on Arc Mainnet
        </p>
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--v-ok)] animate-status-pulse" />
      </div>
      <div className="space-y-4">
        {recent.map((e) => (
          <EventRow key={`${e.kind}-${e.txHash ?? e.at}`} e={e} />
        ))}
        {data && recent.length === 0 && (
          <p className="text-sm text-[var(--v-muted)]">
            No mainnet activity yet. The first anchored invoice will show up here.
          </p>
        )}
        {!data && (
          <p className="text-sm text-[var(--v-muted)]">
            {isError ? "Activity cannot be loaded right now." : "Loading activity…"}
          </p>
        )}
      </div>
      {data?.network.registryUrl && (
        <a
          href={data.network.registryUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 inline-flex items-center gap-1.5 text-xs text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
          data-testid="link-registry-explorer"
        >
          Check every anchor on the Arc explorer
          <ArrowUpRight className="h-3 w-3" />
        </a>
      )}
    </>
  );
}
