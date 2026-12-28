import { chainWalletsTable, db, type UserRow } from "@workspace/db";
import { getAddress } from "viem";

/** Built-in testnet wallet per user id. */
export async function walletAddresses(): Promise<Map<string, string>> {
  const rows = await db.select().from(chainWalletsTable);
  return new Map(rows.map((row) => [row.id, row.address]));
}

/** Full profile - only ever returned to the user it belongs to. */
export function toUser(row: UserRow, walletAddress: string | null) {
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    walletAddress,
    payoutAddress: row.payoutAddress,
    hasEncryptionKey: row.publicKeyJwk !== null,
    publicKeyJwk: row.publicKeyJwk,
    rotationFence: row.rotationFence,
  };
}

/** Read a payout address someone typed: null (none), or a checksummed address. */
export async function readPayoutAddress(
  userId: string,
  raw: string | null,
): Promise<{ ok: true; address: string | null } | { ok: false; error: string }> {
  if (raw === null) return { ok: true, address: null };
  let address: string;
  try {
    // getAddress validates the format (and the checksum for mixed-case
    // input) and returns the canonical checksummed form.
    address = getAddress(raw.trim());
  } catch {
    return {
      ok: false,
      error:
        "That does not look like a valid wallet address. It should start with 0x followed by 40 letters and numbers - copy it exactly from your wallet.",
    };
  }
  const wallets = await walletAddresses();
  if (wallets.get(userId)?.toLowerCase() === address.toLowerCase()) {
    return {
      ok: false,
      error:
        "That is the app-managed wallet you already have. To use it, simply unlink - no need to link it manually.",
    };
  }
  return { ok: true, address };
}
