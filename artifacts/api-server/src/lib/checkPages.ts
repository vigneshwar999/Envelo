// Storage for Envelo Check pages. The server can't read a page, so its job
// is small and strict: keep every version, in order, exactly as received.
//
// It never decides whether a change is legitimate. Visitors do that in their
// own browser from the wallet signatures inside each version (see
// sealed-invoices/src/lib/checkPage.ts). What the server adds is the order,
// the time each version arrived, and that only the signed-in owner can write.
import { and, asc, count, eq, gt } from "drizzle-orm";
import {
  checkPagesTable,
  checkVersionsTable,
  db,
  usersTable,
  type CheckPageRow,
  type CheckVersionRow,
} from "@workspace/db";

export const MAX_VERSIONS = 100;
export const MAX_VERSIONS_PER_DAY = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isPageId = (value: string): boolean => UUID.test(value);

export const isHashShaped = (value: string): boolean => /^[0-9a-f]{64}$/.test(value);

/** iv + tag + at least one byte, and far more room than a real page needs. */
export function isSealedShaped(value: string): boolean {
  return value.length >= 40 && value.length <= 20_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

/** An AES key wrapped with a 2048-bit RSA key is 256 bytes: 344 characters. */
export const isWrappedKeyShaped = (value: string): boolean => /^[A-Za-z0-9+/]{342}==$/.test(value);

export interface StoredCheckPage {
  page: CheckPageRow;
  versions: CheckVersionRow[];
}

type Handle = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

async function withVersions(handle: Handle, page: CheckPageRow | undefined): Promise<StoredCheckPage | null> {
  if (!page) return null;
  const versions = await handle
    .select()
    .from(checkVersionsTable)
    .where(eq(checkVersionsTable.pageId, page.id))
    .orderBy(asc(checkVersionsTable.number));
  return { page, versions };
}

export async function checkPageById(id: string): Promise<StoredCheckPage | null> {
  if (!isPageId(id)) return null;
  const [page] = await db.select().from(checkPagesTable).where(eq(checkPagesTable.id, id));
  return withVersions(db, page);
}

export async function checkPageOf(ownerId: string, handle: Handle = db): Promise<StoredCheckPage | null> {
  const [page] = await handle.select().from(checkPagesTable).where(eq(checkPagesTable.ownerId, ownerId));
  return withVersions(handle, page);
}

export type WriteResult =
  | { ok: true; stored: StoredCheckPage }
  | { ok: false; reason: "no_user" | "key_changed" | "exists" | "no_page" | "out_of_date" | "too_many" };

/**
 * Every write locks the owner's user row first. That queues two tabs
 * publishing at once, and it orders writes against key rotation and reset,
 * so a page key can't be stored for an envelope key that was just replaced.
 */
async function lockOwner(tx: Handle, ownerId: string) {
  const [user] = await tx
    .select({ id: usersTable.id, publicKeyJwk: usersTable.publicKeyJwk })
    .from(usersTable)
    .where(eq(usersTable.id, ownerId))
    .for("update");
  return user ?? null;
}

export async function createCheckPage(input: {
  ownerId: string;
  id: string;
  ownerWrappedKey: string;
  ownerPublicKeyJwk: string;
  hash: string;
  sealed: string;
}): Promise<WriteResult> {
  return db.transaction(async (tx) => {
    const user = await lockOwner(tx, input.ownerId);
    if (!user) return { ok: false, reason: "no_user" as const };
    if (user.publicKeyJwk !== input.ownerPublicKeyJwk) return { ok: false, reason: "key_changed" as const };
    const [page] = await tx
      .insert(checkPagesTable)
      .values({ id: input.id, ownerId: input.ownerId, ownerWrappedKey: input.ownerWrappedKey })
      .onConflictDoNothing()
      .returning();
    if (!page) return { ok: false, reason: "exists" as const };
    await tx
      .insert(checkVersionsTable)
      .values({ pageId: page.id, number: 1, hash: input.hash, sealed: input.sealed, createdAt: new Date() });
    return { ok: true as const, stored: (await withVersions(tx, page))! };
  });
}

export async function addCheckVersion(input: {
  ownerId: string;
  pageId: string;
  number: number;
  previousHash: string;
  hash: string;
  sealed: string;
  now?: Date;
}): Promise<WriteResult> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    if (!(await lockOwner(tx, input.ownerId))) return { ok: false, reason: "no_user" as const };
    const stored = await checkPageOf(input.ownerId, tx);
    if (!stored || stored.page.id !== input.pageId) return { ok: false, reason: "no_page" as const };
    const last = stored.versions.at(-1)!;
    if (input.number !== last.number + 1 || input.previousHash !== last.hash) {
      return { ok: false, reason: "out_of_date" as const };
    }
    const [today] = await tx
      .select({ n: count() })
      .from(checkVersionsTable)
      .where(
        and(
          eq(checkVersionsTable.pageId, stored.page.id),
          gt(checkVersionsTable.createdAt, new Date(now.getTime() - 24 * 60 * 60 * 1000)),
        ),
      );
    if (stored.versions.length >= MAX_VERSIONS || Number(today?.n ?? 0) >= MAX_VERSIONS_PER_DAY) {
      return { ok: false, reason: "too_many" as const };
    }
    await tx.insert(checkVersionsTable).values({
      pageId: stored.page.id,
      number: input.number,
      hash: input.hash,
      sealed: input.sealed,
      createdAt: now,
    });
    return { ok: true as const, stored: (await withVersions(tx, stored.page))! };
  });
}

/** After a key rotation, reset or restore: the owner's copy for their key now. */
export async function setCheckPageKey(input: {
  ownerId: string;
  pageId: string;
  ownerWrappedKey: string;
  ownerPublicKeyJwk: string;
}): Promise<WriteResult> {
  return db.transaction(async (tx) => {
    const user = await lockOwner(tx, input.ownerId);
    if (!user) return { ok: false, reason: "no_user" as const };
    if (user.publicKeyJwk !== input.ownerPublicKeyJwk) return { ok: false, reason: "key_changed" as const };
    const [page] = await tx
      .update(checkPagesTable)
      .set({ ownerWrappedKey: input.ownerWrappedKey })
      .where(and(eq(checkPagesTable.ownerId, input.ownerId), eq(checkPagesTable.id, input.pageId)))
      .returning();
    if (!page) return { ok: false, reason: "no_page" as const };
    return { ok: true as const, stored: (await withVersions(tx, page))! };
  });
}

export async function deleteCheckPage(ownerId: string): Promise<void> {
  await db.delete(checkPagesTable).where(eq(checkPagesTable.ownerId, ownerId));
}
