/** "1500" -> "1,500.00"; leaves anything unparseable exactly as it came. */
export function formatUsdc(value: string): string {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n)) return value;
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

/** 0x8f3a5d…c42a style shortening for hashes and addresses. */
export function shortHash(value: string): string {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}
