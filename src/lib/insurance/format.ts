const numberFormatter = new Intl.NumberFormat("ko-KR");

/** 43100 -> "43,100" */
export function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return numberFormatter.format(safe);
}

/** 43100 -> "43,100원" */
export function formatWon(value: number): string {
  return `${formatNumber(value)}원`;
}

/** -6400 -> "−6,400원", 2000 -> "+2,000원", 0 -> "0원" */
export function formatSignedWon(value: number): string {
  if (!Number.isFinite(value) || Math.round(value) === 0) return "0원";
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : "−"}${numberFormatter.format(Math.abs(rounded))}원`;
}

/** 0.2 -> "20%" */
export function formatPercent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

/** 17000 -> "17,000" for <input> values */
export function toInputAmount(value: number): string {
  if (!Number.isFinite(value)) return "";
  return numberFormatter.format(Math.max(0, Math.round(value)));
}

/** "17,000" or "17000" -> 17000, invalid -> null */
export function parseInputAmount(raw: string): number | null {
  const cleaned = raw.replace(/[,\s원]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
