import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { checkPagesTable, checkVersionsTable, db, usersTable } from "@workspace/db";
import {
  MAX_VERSIONS_PER_DAY,
  addCheckVersion,
  checkPageById,
  checkPageOf,
  createCheckPage,
  deleteCheckPage,
  isSealedShaped,
  isWrappedKeyShaped,
  setCheckPageKey,
} from "./checkPages";

const A = "test_check_owner_a";
const B = "test_check_owner_b";
const KEY = '{"kty":"RSA","n":"check-a","e":"AQAB"}';
const hash = (n: number) => n.toString(16).padStart(64, "0");
const sealed = Buffer.from("x".repeat(60)).toString("base64");

function first(ownerId = A, id: string = randomUUID()) {
  return { ownerId, id, ownerWrappedKey: "wrap-1", ownerPublicKeyJwk: KEY, hash: hash(1), sealed };
}
function nextOf(pageId: string, number: number, over: object = {}) {
  return { ownerId: A, pageId, number, previousHash: hash(number - 1), hash: hash(number), sealed, ...over };
}
async function clear() {
  await db.delete(checkPagesTable).where(inArray(checkPagesTable.ownerId, [A, B]));
}

beforeEach(async () => {
  await clear();
  await db
    .insert(usersTable)
    .values([A, B].map((id) => ({ id, displayName: id, publicKeyJwk: KEY, isTestPersona: true })))
    .onConflictDoNothing();
});
afterAll(async () => {
  await clear();
  await db.delete(usersTable).where(inArray(usersTable.id, [A, B]));
});

describe("payment page storage", () => {
  it("creates a page and gives it back by id and by owner", async () => {
    const input = first();
    expect((await createCheckPage(input)).ok).toBe(true);
    expect((await checkPageById(input.id))?.versions.map((v) => v.number)).toEqual([1]);
    expect((await checkPageOf(A))?.page.id).toBe(input.id);
    expect(await checkPageOf(B)).toBeNull();
  });

  it("allows one page per person and never takes over someone else's id", async () => {
    const input = first();
    await createCheckPage(input);
    expect(await createCheckPage(first())).toEqual({ ok: false, reason: "exists" });
    expect(await createCheckPage(first(B, input.id))).toEqual({ ok: false, reason: "exists" });
    expect((await checkPageById(input.id))?.page.ownerId).toBe(A);
  });

  it("refuses a page key wrapped for a retired envelope key", async () => {
    expect(await createCheckPage({ ...first(), ownerPublicKeyJwk: "old" })).toEqual({ ok: false, reason: "key_changed" });
    expect(await checkPageOf(A)).toBeNull();
  });

  it("only appends the version that follows the last one", async () => {
    const { id } = first();
    await createCheckPage(first(A, id));
    expect((await addCheckVersion(nextOf(id, 2))).ok).toBe(true);
    expect(await addCheckVersion(nextOf(id, 2))).toEqual({ ok: false, reason: "out_of_date" });
    expect(await addCheckVersion(nextOf(id, 4))).toEqual({ ok: false, reason: "out_of_date" });
    expect(await addCheckVersion(nextOf(id, 3, { previousHash: hash(9) }))).toEqual({ ok: false, reason: "out_of_date" });
    expect((await checkPageById(id))?.versions.map((v) => v.hash)).toEqual([hash(1), hash(2)]);
  });

  it("lets one of two tabs win when both publish the next version", async () => {
    const { id } = first();
    await createCheckPage(first(A, id));
    const results = await Promise.all([addCheckVersion(nextOf(id, 2)), addCheckVersion(nextOf(id, 2, { hash: hash(22) }))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await checkPageById(id))?.versions).toHaveLength(2);
  });

  it("won't let another account add to the page or change its key", async () => {
    const { id } = first();
    await createCheckPage(first(A, id));
    expect(await addCheckVersion(nextOf(id, 2, { ownerId: B }))).toEqual({ ok: false, reason: "no_page" });
    expect(await setCheckPageKey({ ownerId: B, pageId: id, ownerWrappedKey: "x", ownerPublicKeyJwk: KEY })).toEqual({
      ok: false,
      reason: "no_page",
    });
    expect((await checkPageById(id))?.page.ownerWrappedKey).toBe("wrap-1");
  });

  it("stops after the daily limit", async () => {
    const { id } = first();
    await createCheckPage(first(A, id));
    await db.insert(checkVersionsTable).values(
      Array.from({ length: MAX_VERSIONS_PER_DAY - 1 }, (_, i) => ({ pageId: id, number: i + 2, hash: hash(i + 2), sealed })),
    );
    expect(await addCheckVersion(nextOf(id, MAX_VERSIONS_PER_DAY + 1))).toEqual({ ok: false, reason: "too_many" });
  });

  it("removes every version when the page is taken down", async () => {
    const { id } = first();
    await createCheckPage(first(A, id));
    await addCheckVersion(nextOf(id, 2));
    await deleteCheckPage(A);
    expect(await checkPageById(id)).toBeNull();
    expect(await db.select().from(checkVersionsTable).where(inArray(checkVersionsTable.pageId, [id]))).toHaveLength(0);
  });

  it("knows the shape of what browsers send", async () => {
    expect(isSealedShaped(sealed)).toBe(true);
    expect(isSealedShaped("<script>")).toBe(false);
    expect(isSealedShaped("A".repeat(20_001))).toBe(false);
    expect(isWrappedKeyShaped(Buffer.alloc(256, 7).toString("base64"))).toBe(true);
    expect(isWrappedKeyShaped(Buffer.alloc(60, 7).toString("base64"))).toBe(false);
    expect(await checkPageById("not-an-id")).toBeNull();
  });
});
