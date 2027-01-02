// What a client's own browser keeps about Envelo Links. None of it is sent
// to Envelo.
//   - wallets seen before, per sender name, so a changed wallet stands out
//   - a payment already sent, so a reload never offers to pay again
//   - that the PIN was right, for this tab only

const PAYEES = 'envelo:link:payees';
const MAX_PAYEES = 300;

export interface KnownPayee {
  name: string;
  address: string;
  invoiceId: string;
  seenAt: string;
  /** Set once an invoice to this wallet was paid from this browser. */
  paidAt: string | null;
}

/** "  Nila  Studio" and "nila studio" are the same sender. */
const nameKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function isKnownPayee(value: unknown): value is KnownPayee {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as KnownPayee;
  return (
    [p.name, p.address, p.invoiceId, p.seenAt].every((x) => typeof x === 'string') &&
    (p.paidAt === null || typeof p.paidAt === 'string')
  );
}

export function knownPayees(): KnownPayee[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PAYEES) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isKnownPayee) : [];
  } catch {
    return [];
  }
}

/** False when this browser won't keep it. */
export function rememberPayee(payee: { name: string; address: string; invoiceId: string; paid?: boolean }): boolean {
  const all = knownPayees();
  const mine = (p: KnownPayee) => p.invoiceId === payee.invoiceId;
  const before = all.find(mine);
  const now = new Date().toISOString();
  const next: KnownPayee = {
    name: payee.name,
    address: payee.address,
    invoiceId: payee.invoiceId,
    seenAt: before?.seenAt ?? now,
    paidAt: before?.paidAt ?? (payee.paid ? now : null),
  };
  try {
    localStorage.setItem(PAYEES, JSON.stringify([...all.filter((p) => !mine(p)), next].slice(-MAX_PAYEES)));
    return true;
  } catch {
    return false; // storage blocked or full
  }
}

export type PayeeVerdict =
  /** Neither the name nor the wallet was here before, apart from this invoice. */
  | { kind: 'first' }
  | { kind: 'same' }
  /** The wallet is known, the name isn't. */
  | { kind: 'renamed'; before: KnownPayee }
  /** The name is known, the wallet isn't. */
  | { kind: 'changed'; before: KnownPayee };

/** Compare an invoice's payee with what this browser has seen. */
export function judgePayee(
  known: KnownPayee[],
  now: { name: string; address: string; invoiceId: string },
): PayeeVerdict {
  const sameWallet = (p: KnownPayee) => p.address.toLowerCase() === now.address.toLowerCase();
  const byName = known.filter((p) => nameKey(p.name) === nameKey(now.name));
  // Opening the same link twice proves nothing about the wallet.
  const others = known.filter((p) => p.invoiceId !== now.invoiceId);
  if (byName.some(sameWallet)) {
    return others.some((p) => sameWallet(p) && nameKey(p.name) === nameKey(now.name)) ? { kind: 'same' } : { kind: 'first' };
  }
  // The one they paid says more than one they only looked at.
  const before = byName.findLast((p) => p.paidAt !== null) ?? byName.at(-1);
  if (before) return { kind: 'changed', before };
  const renamed = others.findLast(sameWallet);
  return renamed ? { kind: 'renamed', before: renamed } : { kind: 'first' };
}

export interface SentPayment {
  txHash: string;
  sentAt: number;
}

const sentKey = (invoiceId: string) => `envelo:link:sent:${invoiceId}`;

export function readSentPayment(invoiceId: string): SentPayment | null {
  try {
    const saved = JSON.parse(localStorage.getItem(sentKey(invoiceId)) ?? 'null') as Partial<SentPayment> | null;
    return saved && typeof saved.sentAt === 'number' && /^0x[0-9a-fA-F]{64}$/.test(String(saved.txHash))
      ? { txHash: saved.txHash!, sentAt: saved.sentAt }
      : null;
  } catch {
    return null;
  }
}

export function saveSentPayment(invoiceId: string, sent: SentPayment | null): void {
  try {
    if (sent) localStorage.setItem(sentKey(invoiceId), JSON.stringify(sent));
    else localStorage.removeItem(sentKey(invoiceId));
  } catch {
    // The page still holds it while it's open.
  }
}

const accessKey = (linkId: string) => `envelo:link:access:${linkId}`;

export function readAccess(linkId: string): string | null {
  try {
    return sessionStorage.getItem(accessKey(linkId));
  } catch {
    return null;
  }
}

export function saveAccess(linkId: string, token: string | null): void {
  try {
    if (token) sessionStorage.setItem(accessKey(linkId), token);
    else sessionStorage.removeItem(accessKey(linkId));
  } catch {
    // A reload will ask for the PIN again.
  }
}
