import { randomUUID } from "node:crypto";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  checkAddress,
  checkLink,
  draftVersion,
  judge,
  looksAlike,
  nameProblem,
  newPageKey,
  openCheckPage,
  parseCheckFragment,
  parseCheckLink,
  remember,
  rootOf,
  sealVersion,
  type CheckContent,
  type CheckLinkKey,
  type OpenedPage,
  type StoredVersion,
  type VerifiedVersion,
} from "../../sealed-invoices/src/lib/checkPage";

// The visitor's browser is the only judge of a payment page, so these tests
// play everyone who could try to fool it: the server, someone who got into
// the owner's account, and someone with a copy of the link.

const owner = privateKeyToAccount(generatePrivateKey());
const second = privateKeyToAccount(generatePrivateKey());
const thief = privateKeyToAccount(generatePrivateKey());

interface Page {
  id: string;
  link: CheckLinkKey;
  rows: StoredVersion[];
  last: { hash: string; content: CheckContent } | null;
}

/** Publish a version the way the app does, signed by whoever is passed in. */
async function publish(
  page: Page,
  wallets: PrivateKeyAccount[],
  signers: PrivateKeyAccount[],
  name = "Nila Audits",
): Promise<Page> {
  const draft = await draftVersion({
    pageId: page.id,
    previous: page.last,
    name,
    wallets: wallets.map((w) => ({ address: w.address, label: "" })),
  });
  const signatures = await Promise.all(
    signers.map(async (s) => ({ address: s.address, signature: await s.signMessage({ message: draft.message }) })),
  );
  const row = {
    number: draft.content.number,
    hash: draft.hash,
    sealed: await sealVersion(page.link.key, draft.content, signatures),
    createdAt: new Date(Date.UTC(2026, 11, draft.content.number)).toISOString(),
  };
  return {
    ...page,
    link: page.last ? page.link : { ...page.link, root: rootOf(draft.hash) },
    rows: [...page.rows, row],
    last: { hash: draft.hash, content: draft.content },
  };
}

const blank = (): Page => ({ id: randomUUID(), link: { key: newPageKey(), root: "" }, rows: [], last: null });
const start = (name?: string) => publish(blank(), [owner], [owner], name);
const open = (page: Page, over: Partial<Page> = {}): Promise<OpenedPage> => {
  const p = { ...page, ...over };
  return openCheckPage({ id: p.id, versions: p.rows }, p.link);
};
async function versionsOf(page: Page): Promise<VerifiedVersion[]> {
  const opened = await open(page);
  if (!opened.ok) throw new Error(JSON.stringify(opened));
  return opened.versions;
}
const seenAt = (versions: VerifiedVersion[], now = new Date("2026-12-10T00:00:00Z")) =>
  remember(versions.at(-1)!, undefined, now);

describe("opening a page", () => {
  it("opens with the link and shows the owner's wallet", async () => {
    const opened = await open(await start());
    expect(opened.ok && opened.current.content.wallets[0]!.address).toBe(owner.address);
  });

  it("keeps wallets and the name out of what the server stores", async () => {
    const page = await start();
    const stored = JSON.stringify(page.rows) + Buffer.from(page.rows[0]!.sealed, "base64").toString("latin1");
    expect(stored.toLowerCase()).not.toContain(owner.address.slice(2).toLowerCase());
    expect(stored).not.toContain("Nila");
  });

  it("says the key is wrong for another key or a cut-off link", async () => {
    const page = await start();
    expect(await open(page, { link: { ...page.link, key: newPageKey() } })).toEqual({ ok: false, reason: "wrong_key" });
    expect(parseCheckFragment(`#${page.link.key}`)).toBeNull();
    expect(parseCheckFragment(`#${page.link.key}.${page.link.root.slice(1)}`)).toBeNull();
  });

  it("reads back the link it made", () => {
    const link = { key: newPageKey(), root: rootOf("ab".repeat(32)) };
    const id = randomUUID();
    const url = checkLink("https://envelo.in/", id, link);
    expect(url).toMatch(/^https:\/\/envelo\.in\/check\/[0-9a-f-]{36}#/);
    expect(parseCheckLink(` ${url} `)).toEqual({ pageId: id, ...link });
    expect(parseCheckLink("https://envelo.in/check")).toBeNull();
  });
});

describe("a dishonest server, or someone holding the link", () => {
  it("can't replace the page with a new one sealed with the same key", async () => {
    const page = await start();
    const fake = await publish({ ...blank(), id: page.id, link: { ...page.link, root: "" } }, [thief], [thief]);
    expect(await open(page, { rows: fake.rows })).toMatchObject({ ok: false, reason: "broken" });
  });

  it("can't list a wallet that never signed", async () => {
    const page = await publish(blank(), [owner, second], [owner]);
    expect(await open(page)).toMatchObject({ ok: false, reason: "broken" });
    const later = await publish(await start(), [owner, second], [owner]);
    expect(await open(later)).toMatchObject({ ok: false, reason: "broken" });
  });

  it("can't reuse a signature made for another version", async () => {
    const page = await start();
    const draft = await draftVersion({
      pageId: page.id,
      previous: page.last,
      name: "Nila Audits",
      wallets: [{ address: second.address, label: "" }],
    });
    const other = await draftVersion({
      pageId: page.id,
      previous: page.last,
      name: "Nila Audits",
      wallets: [{ address: second.address, label: "" }],
    });
    const signature = await second.signMessage({ message: other.message });
    const sealed = await sealVersion(page.link.key, draft.content, [{ address: second.address, signature }]);
    const rows = [...page.rows, { number: 2, hash: draft.hash, sealed, createdAt: page.rows[0]!.createdAt }];
    expect(await open(page, { rows })).toMatchObject({ ok: false, reason: "broken" });
  });

  it("can't drop, reorder or alter versions", async () => {
    const page = await publish(await publish(await start(), [owner, second], [owner, second]), [second], [second]);
    const [one, two, three] = page.rows as [StoredVersion, StoredVersion, StoredVersion];
    for (const rows of [
      [one, three],
      [one, { ...three, number: 2 }],
      [one, { ...three, number: 2 }, { ...two, number: 3 }],
      [two, three],
      [{ ...one, hash: two.hash }, two, three],
      [],
    ]) {
      expect((await open(page, { rows })).ok).toBe(false);
    }
    expect((await open(page)).ok).toBe(true);
  });
});

describe("coming back to a page", () => {
  it("says the same when nothing changed", async () => {
    const versions = await versionsOf(await start());
    expect(judge(versions, [seenAt(versions)])).toMatchObject({ kind: "same", renamedFrom: null });
  });

  it("shows an approved change when the old wallet signed", async () => {
    const page = await start();
    const seen = seenAt(await versionsOf(page));
    const versions = await versionsOf(await publish(page, [second], [second, owner]));
    expect(versions[1]!.approvedBy).toBe(owner.address);
    expect(judge(versions, [seen])).toMatchObject({
      kind: "changed",
      approved: true,
      added: [second.address],
      removed: [owner.address],
      changedAt: "2026-12-02T00:00:00.000Z",
    });
  });

  it("flags a change made by someone who only got into the account", async () => {
    const page = await start();
    const seen = seenAt(await versionsOf(page));
    const versions = await versionsOf(await publish(page, [thief], [thief]));
    expect(judge(versions, [seen])).toMatchObject({ kind: "changed", approved: false, added: [thief.address] });
  });

  it("keeps the flag when the thief approves their own next version", async () => {
    const page = await start();
    const seen = seenAt(await versionsOf(page));
    const taken = await publish(page, [thief], [thief]);
    const versions = await versionsOf(await publish(taken, [thief, second], [thief, second]));
    expect(versions[2]!.approved).toBe(true);
    expect(judge(versions, [seen])).toMatchObject({ kind: "changed", approved: false });
  });

  it("keeps the flag even if the thief puts the old wallet back", async () => {
    const page = await start();
    const seen = seenAt(await versionsOf(page));
    const versions = await versionsOf(await publish(page, [owner, thief], [thief]));
    expect(judge(versions, [seen])).toMatchObject({ kind: "changed", approved: false, removed: [] });
  });

  it("treats a new name or a wallet added and removed again as the same wallets", async () => {
    const page = await start();
    const seen = seenAt(await versionsOf(page));
    const renamed = await versionsOf(await publish(page, [owner], [owner], "Nila Security"));
    expect(judge(renamed, [seen])).toMatchObject({ kind: "same", renamedFrom: "Nila Audits" });
    const added = await publish(page, [owner, second], [owner, second]);
    expect(judge(await versionsOf(await publish(added, [owner], [owner])), [seen]).kind).toBe("same");
  });

  it("notices when the server serves an older or different history", async () => {
    const page = await start();
    const longer = await versionsOf(await publish(page, [second], [second, owner]));
    expect(judge(await versionsOf(page), [seenAt(longer)])).toMatchObject({
      kind: "rewritten",
      wallets: [second.address],
    });
  });

  it("warns a new visitor about an unapproved change in the past", async () => {
    const page = await start();
    const taken = await publish(page, [thief], [thief]);
    const verdict = judge(await versionsOf(await publish(taken, [thief], [thief], "Nila")), []);
    expect(verdict).toMatchObject({ kind: "first", unapproved: { number: 2 } });
    expect(judge(await versionsOf(page), [])).toEqual({ kind: "first", clash: null, unapproved: null });
  });
});

describe("a different page posing as one this browser knows", () => {
  it("catches the same name on another page", async () => {
    const known = seenAt(await versionsOf(await start("Nila Audits")));
    const fake = await versionsOf(await publish(blank(), [thief], [thief], "nila-AUDITS "));
    expect(judge(fake, [known])).toMatchObject({ kind: "first", clash: { why: "name", page: { pageId: known.pageId } } });
  });

  it("lets the same person start over with a wallet it knows", async () => {
    const known = seenAt(await versionsOf(await start()));
    expect(judge(await versionsOf(await start()), [known])).toMatchObject({ kind: "first", clash: null });
  });

  it("doesn't mix up unrelated pages", async () => {
    const known = seenAt(await versionsOf(await start()));
    const other = await versionsOf(await publish(blank(), [second], [second], "Coral Labs"));
    expect(judge(other, [known])).toMatchObject({ kind: "first", clash: null });
  });
});

describe("the paste check", () => {
  const address = "0x72A1EC32165EC55c35d8D3DEfF56ED351515A084";
  const wallets = [{ address, label: "Main" }];

  it("matches in any letter case and ignores spaces around it", () => {
    for (const text of [address, address.toLowerCase(), ` ${address}\n`]) {
      expect(checkAddress(text, wallets).kind).toBe("match");
    }
  });

  it("catches a poisoned address with the same start and end", () => {
    const poisoned = `0x72A1${"0123456789abcdef".repeat(2)}A084`;
    expect(checkAddress(poisoned, wallets)).toMatchObject({ kind: "lookalike", address: poisoned });
  });

  it("catches one wrong character", () => {
    expect(checkAddress(address.replace("EC32", "EC33"), wallets).kind).toBe("lookalike");
  });

  it("says no match for an unrelated wallet, and nothing for half an address", () => {
    expect(checkAddress(thief.address, wallets).kind).toBe("none");
    expect(checkAddress(address.slice(0, 20), wallets).kind).toBe("not_an_address");
    expect(checkAddress("  ", wallets).kind).toBe("empty");
  });

  it("never calls two random wallets lookalikes", () => {
    let hits = 0;
    for (let i = 0; i < 300; i++) {
      if (looksAlike(privateKeyToAccount(generatePrivateKey()).address, address)) hits++;
    }
    expect(hits).toBe(0);
  });
});

describe("names", () => {
  it("refuses hidden characters that could fake a line or a name", () => {
    for (const bad of ["Nila\nWallets: 0x0", "Nila\u202Eatiduа", "Ni\u200Bla", "", "   ", "x".repeat(61)]) {
      expect(nameProblem(bad)).not.toBeNull();
    }
    for (const good of ["Nila Audits", "नीला", "Coral Labs 🪸", "O'Neil & Co."]) expect(nameProblem(good)).toBeNull();
  });
});
