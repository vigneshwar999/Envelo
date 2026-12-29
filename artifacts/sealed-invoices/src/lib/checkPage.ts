// Envelo Check: a payment page you can check before you pay.
//
// The owner lists their wallets on a page and shares one private link. What
// makes it worth more than a message in a chat is that a visitor's own
// browser can tell whether the page changed, and whether the old wallet
// agreed to the change. Nothing in here trusts Envelo's server:
//
// - The page is sealed with a PAGE KEY that lives only in the link, after
//   the #, so the server stores ciphertext and can't read a wallet.
// - Every version carries the hash of the one before it, and the link
//   carries the fingerprint of version 1. The server can't swap the page or
//   rewrite its history.
// - Every wallet signs the first version that lists it, so nobody can list a
//   wallet they don't control.
// - A new version counts as APPROVED only when a wallet from the version
//   before it signed. Someone who gets into the account can't produce that
//   signature, so visitors see the change flagged.
//
// What it can't do: say who a person is, or protect a first contact. The
// server could also hold back a newer version; a visitor who already saw it
// would notice, a new one would not.

import { recoverMessageAddress, type Hex } from 'viem';
import {
  b64ToBuf,
  b64UrlToBytes,
  bufToB64,
  bytesToB64Url,
  randomHex,
  sha256Hex,
  stableStringify,
} from './crypto';

export const MAX_NAME = 60;
export const MAX_LABEL = 30;
export const MAX_WALLETS = 5;

export interface CheckWallet {
  /** 0x address, any letter case. */
  address: string;
  /** What the owner calls it, for example "USDC on Arc". May be empty. */
  label: string;
}

/** The signed content of one version. Unknown fields make it invalid. */
export interface CheckContent {
  kind: 'envelo-check';
  v: 1;
  pageId: string;
  number: number;
  /** Hash of the version before this one, null for the first. */
  previous: string | null;
  name: string;
  wallets: CheckWallet[];
  /** Random, so the hash can't be used to guess the wallets. */
  nonce: string;
}

export interface CheckSignature {
  address: string;
  signature: string;
}

export interface StoredVersion {
  number: number;
  hash: string;
  sealed: string;
  createdAt: string;
}

// ---------- addresses and text ----------

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;

export function sameWallet(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function includesWallet(list: string[], address: string): boolean {
  return list.some((a) => sameWallet(a, address));
}

/**
 * Line breaks, text-direction switches and invisible characters could fake a
 * line in the message a wallet shows, or make one name pass for another.
 */
const HIDDEN = /[\p{C}\p{Zl}\p{Zp}]/u;

export function nameProblem(name: string): string | null {
  if (!name.trim()) return 'Enter the name people know you by.';
  if (name.length > MAX_NAME) return `Keep the name to ${MAX_NAME} characters.`;
  if (HIDDEN.test(name)) return 'The name has hidden characters in it. Type it by hand.';
  return null;
}

export function labelProblem(label: string): string | null {
  if (label.length > MAX_LABEL) return `Keep the note to ${MAX_LABEL} characters.`;
  if (HIDDEN.test(label)) return 'The note has hidden characters in it. Type it by hand.';
  return null;
}

// ---------- the link ----------

export interface CheckLinkKey {
  /** 32 random bytes, base64url. Opens the page. */
  key: string;
  /** First 16 bytes of version 1's hash, base64url. Pins the page. */
  root: string;
}

const FRAGMENT = /^#?([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{22})$/;

export function parseCheckFragment(fragment: string): CheckLinkKey | null {
  const m = FRAGMENT.exec(fragment.trim());
  return m ? { key: m[1]!, root: m[2]! } : null;
}

export function rootOf(firstHash: string): string {
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(firstHash.slice(i * 2, i * 2 + 2), 16);
  return bytesToB64Url(bytes);
}

export function checkLink(base: string, pageId: string, link: CheckLinkKey): string {
  return `${base.replace(/\/$/, '')}/check/${pageId}#${link.key}.${link.root}`;
}

/** Read a whole pasted link: which page, and its key. */
export function parseCheckLink(text: string): ({ pageId: string } & CheckLinkKey) | null {
  const m = /\/check\/([0-9a-fA-F-]{36})\/?#(\S+)$/.exec(text.trim());
  if (!m) return null;
  const pageId = m[1]!.toLowerCase();
  const link = parseCheckFragment(m[2]!);
  return link && PAGE_ID.test(pageId) ? { pageId, ...link } : null;
}

export function newPageKey(): string {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return bytesToB64Url(raw);
}

// ---------- versions ----------

export interface CheckDraft {
  content: CheckContent;
  hash: string;
  /** The exact text every signer signs. */
  message: string;
  /** Wallets that are new on the page. Each one has to sign. */
  mustSign: string[];
  /** Wallets of the version before. One of them approves the change. */
  canApprove: string[];
}

function messageFor(content: CheckContent, hash: string): string {
  return [
    'Envelo Check: my payment page',
    '',
    `Name: ${content.name}`,
    `Version: ${content.number}`,
    'Wallets:',
    ...content.wallets.map((w) => (w.label ? `${w.address} (${w.label})` : w.address)),
    '',
    `Page: ${content.pageId}`,
    `Fingerprint: ${hash}`,
    '',
    'Only sign this if every wallet above is yours. Signing is free and moves no money.',
  ].join('\n');
}

export async function draftVersion(input: {
  pageId: string;
  previous: { hash: string; content: CheckContent } | null;
  name: string;
  wallets: CheckWallet[];
}): Promise<CheckDraft> {
  const content: CheckContent = {
    kind: 'envelo-check',
    v: 1,
    pageId: input.pageId,
    number: input.previous ? input.previous.content.number + 1 : 1,
    previous: input.previous?.hash ?? null,
    name: input.name.trim(),
    wallets: input.wallets.map((w) => ({ address: w.address, label: w.label.trim() })),
    nonce: randomHex(16),
  };
  if (!isContent(content)) throw new Error('Check the name and the wallets, then try again.');
  const hash = await sha256Hex(stableStringify(content));
  const before = input.previous?.content.wallets.map((w) => w.address) ?? [];
  return {
    content,
    hash,
    message: messageFor(content, hash),
    mustSign: content.wallets.map((w) => w.address).filter((a) => !includesWallet(before, a)),
    canApprove: before,
  };
}

/** Did this wallet sign this text? Plain 65-byte wallet signatures only. */
export async function isSignedBy(address: string, message: string, signature: string): Promise<boolean> {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
  try {
    return sameWallet(await recoverMessageAddress({ message, signature: signature as Hex }), address);
  } catch {
    return false;
  }
}

async function aesKey(key: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', b64UrlToBytes(key), { name: 'AES-GCM' }, false, [usage]);
}

/** Ties a sealed version to its page and place, so rows can't be shuffled. */
function seatOf(pageId: string, number: number) {
  return new TextEncoder().encode(`envelo-check:${pageId}:${number}`);
}

export async function sealVersion(key: string, content: CheckContent, signatures: CheckSignature[]): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const box = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: seatOf(content.pageId, content.number) },
    await aesKey(key, 'encrypt'),
    new TextEncoder().encode(JSON.stringify({ content, signatures })),
  );
  const out = new Uint8Array(12 + box.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(box), 12);
  return bufToB64(out.buffer);
}

function hasOnly(value: object, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((k) => k in value);
}

function isContent(value: unknown): value is CheckContent {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as CheckContent;
  return (
    hasOnly(value, ['kind', 'v', 'pageId', 'number', 'previous', 'name', 'wallets', 'nonce']) &&
    c.kind === 'envelo-check' &&
    c.v === 1 &&
    typeof c.pageId === 'string' &&
    PAGE_ID.test(c.pageId) &&
    Number.isInteger(c.number) &&
    c.number >= 1 &&
    (c.previous === null || (typeof c.previous === 'string' && HASH.test(c.previous))) &&
    typeof c.name === 'string' &&
    nameProblem(c.name) === null &&
    typeof c.nonce === 'string' &&
    /^[0-9a-f]{32}$/.test(c.nonce) &&
    Array.isArray(c.wallets) &&
    c.wallets.length >= 1 &&
    c.wallets.length <= MAX_WALLETS &&
    c.wallets.every(isWallet) &&
    new Set(c.wallets.map((w) => w.address.toLowerCase())).size === c.wallets.length
  );
}

function isWallet(value: unknown): value is CheckWallet {
  if (typeof value !== 'object' || value === null) return false;
  const w = value as CheckWallet;
  return (
    hasOnly(value, ['address', 'label']) &&
    typeof w.address === 'string' &&
    ADDRESS.test(w.address) &&
    typeof w.label === 'string' &&
    labelProblem(w.label) === null
  );
}

export interface VerifiedVersion {
  number: number;
  hash: string;
  content: CheckContent;
  /** When Envelo's server received it. The one thing taken from the server. */
  createdAt: string;
  /** The earlier wallet that signed this change. Null for version 1. */
  approvedBy: string | null;
  /** False only when a later version has no signature from an earlier wallet. */
  approved: boolean;
}

export type OpenedPage =
  | { ok: true; versions: VerifiedVersion[]; current: VerifiedVersion }
  /** The key in the link doesn't open the page: cut off, or not this page's. */
  | { ok: false; reason: 'wrong_key' }
  /** It opened, but something doesn't add up. Never show its wallets. */
  | { ok: false; reason: 'broken'; detail: string };

/** Open every version and check everything a browser can check. */
export async function openCheckPage(
  page: { id: string; versions: StoredVersion[] },
  link: CheckLinkKey,
): Promise<OpenedPage> {
  const broken = (detail: string): OpenedPage => ({ ok: false, reason: 'broken', detail });
  const rows = [...page.versions].sort((a, b) => a.number - b.number);
  if (rows.length === 0) return broken('it has no content');
  let key: CryptoKey;
  try {
    key = await aesKey(link.key, 'decrypt');
  } catch {
    return { ok: false, reason: 'wrong_key' };
  }
  const versions: VerifiedVersion[] = [];
  for (const [i, row] of rows.entries()) {
    const number = i + 1;
    if (row.number !== number) return broken(`version ${number} is missing`);
    let payload: { content?: unknown; signatures?: unknown } | null;
    try {
      const box = new Uint8Array(b64ToBuf(row.sealed));
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: box.slice(0, 12), additionalData: seatOf(page.id, number) },
        key,
        box.slice(12),
      );
      payload = JSON.parse(new TextDecoder().decode(plain)) as typeof payload;
    } catch {
      return i === 0 ? { ok: false, reason: 'wrong_key' } : broken(`version ${number} can't be opened`);
    }
    const content = payload?.content;
    const before = versions.at(-1) ?? null;
    if (!isContent(content) || content.pageId !== page.id || content.number !== number) {
      return broken(`version ${number} isn't valid`);
    }
    const hash = await sha256Hex(stableStringify(content));
    if (hash !== row.hash || content.previous !== (before?.hash ?? null)) {
      return broken(`version ${number} doesn't follow the one before it`);
    }
    if (number === 1 && rootOf(hash) !== link.root) return broken("it isn't the page this link was made for");

    const signers = await signersOf(payload?.signatures, messageFor(content, hash));
    const earlier = before?.content.wallets.map((w) => w.address) ?? [];
    const allProven = content.wallets.every(
      (w) => includesWallet(earlier, w.address) || includesWallet(signers, w.address),
    );
    if (!allProven) return broken(`a wallet in version ${number} was never signed for`);
    const approvedBy = earlier.find((a) => includesWallet(signers, a)) ?? null;
    versions.push({
      number,
      hash,
      content,
      createdAt: row.createdAt,
      approvedBy,
      approved: number === 1 || approvedBy !== null,
    });
  }
  return { ok: true, versions, current: versions.at(-1)! };
}

/** The addresses that really signed this message. Anything else is dropped. */
async function signersOf(raw: unknown, message: string): Promise<string[]> {
  if (!Array.isArray(raw)) return [];
  const signers: string[] = [];
  for (const item of raw.slice(0, MAX_WALLETS + 1)) {
    const { address, signature } = (item ?? {}) as Partial<CheckSignature>;
    if (typeof address !== 'string' || typeof signature !== 'string') continue;
    if (await isSignedBy(address, message, signature)) signers.push(address);
  }
  return signers;
}

// ---------- what this browser remembers ----------

export interface RememberedPage {
  pageId: string;
  name: string;
  hash: string;
  number: number;
  wallets: string[];
  firstSeen: string;
  lastSeen: string;
}

/** Another page in this browser's memory that this one could be posing as. */
export interface Clash {
  page: RememberedPage;
  why: 'name' | 'lookalike';
}

export type Verdict =
  | { kind: 'first'; clash: Clash | null; unapproved: VerifiedVersion | null }
  | { kind: 'same'; lastSeen: string; renamedFrom: string | null }
  | {
      kind: 'changed';
      approved: boolean;
      changedAt: string;
      added: string[];
      removed: string[];
      renamedFrom: string | null;
      lastSeen: string;
    }
  /** What this browser saw before is not in the page's history any more. */
  | { kind: 'rewritten'; lastSeen: string; wallets: string[] };

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => includesWallet(b, x));
}

/** "Nila Audits", "nila-audits" and "NILA  AUDITS" are one name to a reader. */
function plainName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function findClash(current: VerifiedVersion, known: RememberedPage[]): Clash | null {
  const wallets = current.content.wallets.map((w) => w.address);
  const others = known.filter(
    // The same person may start over with a new page. A shared wallet had to
    // sign both, so that isn't somebody posing as them.
    (k) => k.pageId !== current.content.pageId && !k.wallets.some((a) => includesWallet(wallets, a)),
  );
  const twin = others.find((k) => k.wallets.some((a) => wallets.some((b) => looksAlike(a, b))));
  if (twin) return { page: twin, why: 'lookalike' };
  const name = plainName(current.content.name);
  const namesake = others.find((k) => name !== '' && plainName(k.name) === name);
  return namesake ? { page: namesake, why: 'name' } : null;
}

export function judge(versions: VerifiedVersion[], known: RememberedPage[]): Verdict {
  const current = versions.at(-1)!;
  const seen = known.find((k) => k.pageId === current.content.pageId);
  if (!seen) {
    return {
      kind: 'first',
      clash: findClash(current, known),
      unapproved: [...versions].reverse().find((v) => !v.approved) ?? null,
    };
  }
  const at = versions.findIndex((v) => v.hash === seen.hash);
  if (at === -1) return { kind: 'rewritten', lastSeen: seen.lastSeen, wallets: seen.wallets };
  const now = current.content.wallets.map((w) => w.address);
  const renamedFrom = current.content.name === seen.name ? null : seen.name;
  const approved = versions.slice(at + 1).every((v) => v.approved);
  if (approved && sameSet(now, seen.wallets)) return { kind: 'same', lastSeen: seen.lastSeen, renamedFrom };
  return {
    kind: 'changed',
    approved,
    changedAt: current.createdAt,
    added: now.filter((a) => !includesWallet(seen.wallets, a)),
    removed: seen.wallets.filter((a) => !includesWallet(now, a)),
    renamedFrom,
    lastSeen: seen.lastSeen,
  };
}

export function remember(
  current: VerifiedVersion,
  before: RememberedPage | undefined,
  now: Date,
): RememberedPage {
  return {
    pageId: current.content.pageId,
    name: current.content.name,
    hash: current.hash,
    number: current.number,
    wallets: current.content.wallets.map((w) => w.address),
    firstSeen: before?.firstSeen ?? now.toISOString(),
    lastSeen: now.toISOString(),
  };
}

// ---------- the paste check ----------

/**
 * People compare the first and last few characters. Address poisoning makes
 * those match on purpose, and a slip of the hand changes one or two.
 */
export function looksAlike(a: string, b: string): boolean {
  if (sameWallet(a, b)) return false;
  const x = a.toLowerCase().slice(2);
  const y = b.toLowerCase().slice(2);
  if (x.slice(0, 3) === y.slice(0, 3) && x.slice(-3) === y.slice(-3)) return true;
  let different = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) different++;
  return different <= 6;
}

export type AddressCheck =
  | { kind: 'empty' }
  | { kind: 'not_an_address' }
  | { kind: 'match'; wallet: CheckWallet }
  | { kind: 'lookalike'; wallet: CheckWallet; address: string }
  | { kind: 'none'; address: string };

export function checkAddress(input: string, wallets: CheckWallet[]): AddressCheck {
  const text = input.trim();
  if (!text) return { kind: 'empty' };
  if (!ADDRESS.test(text)) return { kind: 'not_an_address' };
  const match = wallets.find((w) => sameWallet(w.address, text));
  if (match) return { kind: 'match', wallet: match };
  const twin = wallets.find((w) => looksAlike(w.address, text));
  if (twin) return { kind: 'lookalike', wallet: twin, address: text };
  return { kind: 'none', address: text };
}
