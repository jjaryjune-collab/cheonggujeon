import type { ParsedStatement } from "./engine";

export type ParseResult =
  | { ok: true; statement: ParsedStatement }
  | { ok: false; error: string };

function parseAmount(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, "").trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

function normalizeDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const parts = raw.replace(/[./]/g, "-").split("-");
  if (parts.length !== 3) return raw;
  return `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
}

/**
 * 가상 지급내역서 / 카톡 문자 샘플 형식(sample-v1)만 읽는 파서.
 *
 * 예)
 *   [가상 지급내역서·샘플]
 *   보험사: KB손보(가상)
 *   청구일: 2026-12-22
 *   지급일: 2026-12-24
 *   1. 질병통원(외래) 13,600원
 *   2. 질병통원(비급여) 23,100원
 *   지급 합계 36,700원
 *
 * 인식하지 못한 형식이면 error 메시지를 돌려준다. 붙여넣은 글은 저장하지 않는다.
 */
export function parsePaymentStatement(rawInput: string): ParseResult {
  const raw = (rawInput ?? "").replace(/\r\n?/g, "\n").trim();
  if (raw === "") {
    return { ok: false, error: "붙여넣은 내용이 비어 있습니다. 샘플 지급내역서를 붙여넣어 주세요." };
  }

  const insurer = raw.match(/보험사\s*[:：]\s*(.+)/)?.[1]?.trim() ?? null;
  const claimDate = normalizeDate(raw.match(/청구\s*일\s*[:：]\s*(\d{4}[-./]\d{1,2}[-./]\d{1,2})/)?.[1]);
  const paidDate = normalizeDate(raw.match(/지급\s*일\s*[:：]\s*(\d{4}[-./]\d{1,2}[-./]\d{1,2})/)?.[1]);

  const lines: { label: string; amount: number }[] = [];
  for (const line of raw.split("\n")) {
    const match = line.match(/^\s*(?:\d+[.)]|[-•·*])\s*(.+?)\s+([0-9][0-9,]*)\s*원\s*$/);
    if (!match) continue;
    const amount = parseAmount(match[2]);
    const label = match[1].trim();
    if (amount === null || label === "") continue;
    lines.push({ label, amount });
  }

  const declaredRaw = raw.match(/지급\s*합계\s*[:：]?\s*([0-9][0-9,]*)\s*원/)?.[1];
  const declaredTotal = declaredRaw !== undefined ? parseAmount(declaredRaw) : null;

  if (lines.length === 0) {
    return {
      ok: false,
      error:
        "샘플 형식과 달라 항목을 읽지 못했습니다. 한 줄에 항목명과 금액(예: 1. 질병통원(외래) 13,600원)이 있는 샘플 지급내역서 형식만 인식합니다.",
    };
  }

  return {
    ok: true,
    statement: {
      insurer,
      claimDate,
      paidDate,
      lines,
      declaredTotal,
    },
  };
}
