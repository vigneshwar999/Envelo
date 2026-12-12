// The checks every new invoice passes before anything is sealed into the
// database or signed on chain: the network is usable, the live caps are not
// hit, the sandbox sender can pay the anchor gas, and the payee wallet is
// known. Shared by plain invoice creation and by invite claims, which create
// the sender's invoice later, at the moment the client claims it.
import { and, count, eq, gt } from "drizzle-orm";
import { db, invoicesTable } from "@workspace/db";
import type { Address } from "viem";
import {
  formatFeeUsdc,
  formatUsdc,
  liveInvoiceCapBlocker,
  mainnetDailyInvoiceCapPerUser,
  mainnetHourlyInvoiceCapGlobal,
  resolvePayeeForNetwork,
  FAUCET_URL,
} from "../chain/arc";
import type { ArcNetwork } from "../chain/networks";
import { assessAnchor } from "../routes/chain";

export type CreationGateResult =
  | { ok: true; payee: { address: Address; linked: boolean } }
  | {
      ok: false;
      /** blocker = network/payout setup, cap = live rate limit, funds = sandbox gas, payee = wallet unresolved. */
      kind: "blocker" | "cap" | "funds" | "payee";
      status: 409 | 429;
      /** Written to the invoice's creator ("you"). */
      message: string;
    };

export async function creationGate(
  creatorId: string,
  network: ArcNetwork,
): Promise<CreationGateResult> {
  const anchor = await assessAnchor(creatorId, network);
  if (anchor.blocker) {
    return { ok: false, kind: "blocker", status: 409, message: anchor.blocker };
  }
  // Live: Envelo's operator pays every anchor, so creation is rate limited
  // before anything is sealed or signed (per sender per 24h, all senders per hour).
  if (network.mode === "live") {
    const now = Date.now();
    const [[mine], [all]] = await Promise.all([
      db
        .select({ n: count() })
        .from(invoicesTable)
        .where(
          and(
            eq(invoicesTable.freelancerId, creatorId),
            eq(invoicesTable.chainId, network.chainId),
            gt(invoicesTable.createdAt, new Date(now - 24 * 60 * 60 * 1000)),
          ),
        ),
      db
        .select({ n: count() })
        .from(invoicesTable)
        .where(
          and(
            eq(invoicesTable.chainId, network.chainId),
            gt(invoicesTable.createdAt, new Date(now - 60 * 60 * 1000)),
          ),
        ),
    ]);
    const capBlocker = liveInvoiceCapBlocker({
      userLast24h: Number(mine?.n ?? 0),
      allLastHour: Number(all?.n ?? 0),
      userCap: mainnetDailyInvoiceCapPerUser(),
      globalCap: mainnetHourlyInvoiceCapGlobal(),
    });
    if (capBlocker) return { ok: false, kind: "cap", status: 429, message: capBlocker };
  }
  // Sandbox: the anchor transaction is paid by the SENDER's own wallet - no
  // sponsorship. Block creation only on an affirmative "can't afford": both
  // balance and fee were readable and the balance falls short. If the chain
  // is unreachable, sealing still works (the anchor stays pending and is
  // retried later) - blocking that path would gate offline sealing on RPC
  // health, and the pending state is already honest in the UI.
  if (
    network.mode === "sandbox" &&
    anchor.verdict !== null &&
    !anchor.verdict.canAfford &&
    anchor.feeWei !== null &&
    anchor.balanceWei !== null
  ) {
    return {
      ok: false,
      kind: "funds",
      status: 409,
      message: `Sealing writes your invoice's fingerprint to ${network.name}, and that anchor transaction is paid from your wallet - about ${formatFeeUsdc(anchor.feeWei)} USDC in gas, but your wallet ${anchor.walletAddress} holds ${formatUsdc(anchor.balanceWei)} USDC. Get free test USDC at ${FAUCET_URL} (choose Arc Testnet), then seal again.`,
    };
  }
  // The payment terms the anchor commits to are fixed now, before any chain
  // write: the payee wallet (linked payout wallet, else the sandbox wallet).
  const payee = await resolvePayeeForNetwork(creatorId, network);
  if (!payee) {
    return {
      ok: false,
      kind: "payee",
      status: 409,
      message: "Your payout wallet could not be resolved, so the invoice was not created.",
    };
  }
  return { ok: true, payee };
}
