// 청구전 — 과거 보험금 지급내역(지급내역서 판독 결과) 정규화 · 분류 · 병합 · 중복제거 · 합산
// 4da46ff(2026-12-30 P0) 지급내역 병합 엔진을 청구전 계산 엔진으로 이식한 파일.
//
//  · 담보 구분(category)은 판독이 붙인 값을 그대로 믿지 않고 담보명(coverageName) 규칙으로 확정한다.
//  · (접수번호, 지급회차) 정규화 1차 키:
//      - 같은 접수번호·회차의 '총합 줄'(rowKind=total)과 '세부 영수증 줄'(rowKind=detail)이 함께 오면
//        1건으로 병합한다(금액은 총합 줄 기준 · 세부 합과 다를 때만 needsCheck=true → '확인 필요').
//      - 총합 줄 없이 세부 영수증 줄만 여럿이면 금액을 합쳐 1건으로 병합한다.
//      - 요약표·누계표·지급총괄표 행(rowKind=summary 또는 담보명/비고가 합계·소계·누계)은 지급건에서 빼고 제외한다.
//      - 접수번호·회차가 없는 옛 기록은 기존 내용 키(진료일·구분·담보·금액 + 진단명 유사도)로 중복을 거른다.
//  · 합산 규칙(실손=누적 의료비 게이지, 입원일당=별도 게이지, 정액=fixed는 게이지 제외·표시만).
//  · 누적 한도 게이지 기준액은 약관·증권 원문에 명시된 경우에만 쓴다(1억 원 하드코딩 없음).

export const CLAIM_CATEGORIES = ["medical", "daily_allowance", "fixed", "unknown"] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];
export const CLAIM_ROW_KINDS = ["detail", "total", "summary"] as const;

export interface ClaimRow {
  source?: string;
  coverageName?: string;
  diagnosis?: string;
  note?: string;
  treatmentDate?: string | null;
  accidentDate?: string | null;
  paidDate?: string | null;
  diagnosisDate?: string | null;
  surgeryDate?: string | null;
  admissionDate?: string | null;
  paidAmount?: number | string;
  net?: number | string;
  receiptNo?: string;
  claimSeq?: string | number | null;
  rowKind?: string;
  mergedFrom?: number | string;
  detailSum?: number | string;
  needsCheck?: boolean;
  checkReason?: string;
  category?: string;
  cause?: string;
  visit?: string;
  admitDays?: number | string | null;
  hospitalName?: string;
  [key: string]: unknown;
}

export interface ClaimSummary {
  count: number;
  sum: number;
  byCat: Record<ClaimCategory, { count: number; sum: number }>;
  gaugeMedical: number;
  gaugeDaily: number;
  gaugeExcluded: number;
  lineCount: number;
  uniqueCount: number;
  needsCheckCount: number;
}

export interface MergeResult {
  claims: ClaimRow[];
  droppedSummary: number;
  mergedRows: number;
  needsCheckCount: number;
}

/** 표시·비교용 문자열 정리 — 공백 하나로 접고 앞뒤를 지운다. */
export function normClaimText(v: unknown, max?: number): string {
  return String(v == null ? "" : v)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max || 200);
}

/** 비교용 키 — NFKC 정규화 + 소문자 + 공백 제거 + 괄호·줄표 통일. */
export function claimNormKey(v: unknown): string {
  return String(v == null ? "" : v)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, "")
    .replace(/[〔\[{<「『]/g, "(")
    .replace(/[〕\]}>」』]/g, ")")
    .replace(/[·ㆍ•]/g, ".")
    .replace(/[‐‑‒–—]/g, "-");
}

/** 날짜 — YYYY-MM-DD · YYYY.MM.DD · YYYY/MM/DD · YYYYMMDD · YYYY년 M월 D일 → YYYY-MM-DD (아니면 null) */
export function normClaimDate(v: unknown): string | null {
  const s = String(v == null ? "" : v).trim();
  if (!s) return null;
  let m = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})/.exec(s);
  if (!m) m = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(s);
  if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return m[1] + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}

/** 금액 — 원 단위 정수(0~10억). */
export function claimAmount(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.min(1000000000, Math.round(v)));
  const n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1000000000, Math.round(n)));
}

/** 접수번호 정규화 — NFKC · 대문자 · 공백 제거 · 줄표 통일 · 접두 라벨 제거. 없으면 "". */
export function normReceiptNo(v: unknown): string {
  let s = String(v == null ? "" : v).normalize("NFKC").trim().toUpperCase();
  if (!s) return "";
  if (/^(NULL|NONE|UNDEFINED|-|—|없음)$/i.test(s)) return "";
  s = s.replace(/^(접수\s*번호|접수\s*NO\.?|접수|RECEIPT\s*NO\.?)\s*[:：]?\s*/i, "");
  s = s.replace(/[\s\u00a0]+/g, "").replace(/[‐‑‒–—]/g, "-").replace(/[：:]/g, "");
  if (!s || /^(NULL|NONE|UNDEFINED|-|—)$/i.test(s)) return "";
  return s.slice(0, 40);
}

/** 지급회차 정규화 — 숫자 문자열(앞자리 0 제거). "1회차"·"제2회"·"002" 허용, 없으면 "". */
export function normClaimSeq(v: unknown): string {
  if (v == null || v === "") return "";
  const m = /(\d{1,3})/.exec(String(v).normalize("NFKC"));
  if (!m) return "";
  const n = Number(m[1]);
  return n > 0 ? String(n) : "";
}

/**
 * (접수번호, 지급회차) 정규화 1차 키 — 접수번호와 회차가 둘 다 있을 때만 키를 만든다(없으면 "").
 *  · 접수번호 끝에 붙은 "-002" 같은 꼬리는 회차와 숫자가 같을 때만 중복 표기로 보고 떼어 낸다
 *    (예: "12-0950631-002" + 회차 2 → "120950631#2"). 접수번호 자체의 일련번호(-002)는 회차와 다르면 그대로 둔다.
 *  · 회차가 비어 있으면 키를 만들지 않는다(회차가 다른 같은 접수번호의 여러 건을 잘못 합치지 않도록).
 */
export function claimReceiptKey(raw: ClaimRow | null | undefined): string {
  const r = raw && typeof raw === "object" ? raw : ({} as ClaimRow);
  const no = normReceiptNo(r.receiptNo);
  const seq = normClaimSeq(r.claimSeq);
  if (!no || !seq) return "";
  let base = no;
  const m = /^(.*?)[-_](\d{1,3})$/.exec(no);
  if (m && Number(m[2]) === Number(seq)) base = m[1];
  const baseKey = base.replace(/[^0-9A-Z가-힣]/g, "");
  if (!baseKey) return "";
  return baseKey + "#" + seq;
}

/**
 * 담보 구분 — 담보명 규칙으로 확정한다(앞 규칙이 이기며, 규칙에 걸리지 않을 때만 판독이 준 category를 쓴다).
 */
export function classifyClaimCategory(claim: ClaimRow | null | undefined): ClaimCategory {
  const r = claim || {};
  const raw = String(r.category == null ? "" : r.category).trim().toLowerCase();
  const fallback: ClaimCategory = (CLAIM_CATEGORIES as readonly string[]).includes(raw) ? (raw as ClaimCategory) : "unknown";
  const name = claimNormKey(r.coverageName);
  if (!name) {
    // 담보명이 비어 있으면 비고(note) 표기로만 보조 판정한다(추정으로 medical/fixed를 지어내지 않는다).
    const note = claimNormKey(r.note);
    if (/입원일당|장기입원|간병/.test(note)) return "daily_allowance";
    if (/의료비|실손|실비/.test(note)) return "medical";
    if (/수술비|진단비|골절|화상|후유장해|장해|사망|배상책임|항암|방사선|약물|이식|인공관절/.test(note)) return "fixed";
    return fallback;
  }
  if (/입원일당|장기입원|간병|일당/.test(name)) return "daily_allowance";
  if (/의료비|실손|실비/.test(name)) return "medical";
  if (/진단|수술|골절|화상|후유장애|후유장해|장해|사망|배상책임|항암|방사선|약물|이식|인공관절|중증|뇌혈관|허혈성|심근경색|치료비/.test(name)) return "fixed";
  return fallback;
}

export function categoryLabel(cat: string): string {
  return cat === "medical" ? "실손" : cat === "daily_allowance" ? "입원일당" : cat === "fixed" ? "정액" : "구분 불명";
}

/** 요약·소계·누계 행인가 — 지급 건이 아니므로 합산하지 않는다. */
export function isSummaryClaim(raw: ClaimRow | null | undefined): boolean {
  const r = raw && typeof raw === "object" ? raw : ({} as ClaimRow);
  if (String(r.rowKind || "").toLowerCase() === "summary") return true;
  const name = claimNormKey(r.coverageName);
  const note = claimNormKey(r.note);
  if (/^(합계|소계|총계|총액|누계|누적|이월|지급총괄|총지급액?|합산)(\(|:|$|\d)/.test(name)) return true;
  if (/^(합계|소계|총계|총액|누계|누적|이월|지급총괄|총지급액?)(행|금액|금액계|합산)?$/.test(note)) return true;
  return false;
}

/** 지급내역 1건 정규화 — 날짜·금액·문자열·담보 구분을 같은 기준으로 맞춘다. */
export function canonicalClaim(raw: ClaimRow | null | undefined): ClaimRow {
  const r = raw && typeof raw === "object" ? raw : ({} as ClaimRow);
  const out: ClaimRow = Object.assign({}, r);
  out.coverageName = normClaimText(r.coverageName, 100);
  out.diagnosis = normClaimText(r.diagnosis, 100);
  out.note = normClaimText(r.note, 160);
  out.treatmentDate = normClaimDate(r.treatmentDate);
  if ("accidentDate" in out) out.accidentDate = normClaimDate(r.accidentDate);
  if ("paidDate" in out) out.paidDate = normClaimDate(r.paidDate);
  if ("diagnosisDate" in out) out.diagnosisDate = normClaimDate(r.diagnosisDate);
  if ("surgeryDate" in out) out.surgeryDate = normClaimDate(r.surgeryDate);
  if ("admissionDate" in out) out.admissionDate = normClaimDate(r.admissionDate);
  out.paidAmount = claimAmount(r.paidAmount != null ? r.paidAmount : r.net);
  if ("net" in out) out.net = claimAmount(r.net);
  // (접수번호, 지급회차) 1차 키 · 행 종류 · 병합 표시 정규화
  out.receiptNo = normReceiptNo(r.receiptNo);
  out.claimSeq = normClaimSeq(r.claimSeq) || null;
  const rk = String(r.rowKind == null ? "" : r.rowKind).trim().toLowerCase();
  out.rowKind = (CLAIM_ROW_KINDS as readonly string[]).includes(rk) ? rk : "";
  if ("mergedFrom" in r) out.mergedFrom = Math.max(1, Math.floor(Number(r.mergedFrom) || 1));
  if ("detailSum" in r) out.detailSum = claimAmount(r.detailSum);
  out.needsCheck = !!r.needsCheck;
  if (r.needsCheck && r.checkReason) out.checkReason = normClaimText(r.checkReason, 120);
  out.category = classifyClaimCategory(out);
  return out;
}

/** 같은 지급건 판정 '좁은' 키 — 진료일 | 구분 | 담보명 | 진단명 | 금액 */
export function claimDedupeKey(raw: ClaimRow): string {
  const c = canonicalClaim(raw);
  return [c.treatmentDate || "", c.category || "unknown", claimNormKey(c.coverageName), claimNormKey(c.diagnosis), c.paidAmount || 0].join("|");
}

/** '넓은' 키 — 진단명을 뺀 진료일 | 구분 | 담보명 | 금액 */
export function claimBandKey(raw: ClaimRow): string {
  const c = canonicalClaim(raw);
  return [c.treatmentDate || "", c.category || "unknown", claimNormKey(c.coverageName), c.paidAmount || 0].join("|");
}

function claimBigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

/** 질병명 유사도(다이스 계수 ≥ 0.55) */
export function claimTextSimilar(a: unknown, b: unknown): boolean {
  const na = claimNormKey(a);
  const nb = claimNormKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 2 && nb.length >= 2 && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0)) return true;
  if (na.length < 2 || nb.length < 2) return false;
  const A = claimBigrams(na);
  const B = claimBigrams(nb);
  const map: Record<string, number> = {};
  for (const x of A) map[x] = (map[x] || 0) + 1;
  let inter = 0;
  for (const x of B) {
    if (map[x]) {
      inter++;
      map[x]--;
    }
  }
  return (2 * inter) / (A.length + B.length) >= 0.55;
}

/**
 * 두 지급내역이 같은 지급건인지 —
 *   ① 둘 다 (접수번호, 지급회차) 키가 있으면 그 키가 같을 때만 같은 건이다(다르면 다른 건).
 *   ② 키가 없는 쪽이 있으면 좁은 키 일치, 또는 (넓은 키 일치 + 아래 중 하나).
 *      · 한쪽 진단명이 비어 있음
 *      · 한 진단명이 다른 진단명에 그대로 들어 있음
 */
export function isSameClaim(a: ClaimRow, b: ClaimRow): boolean {
  const ka = claimReceiptKey(a);
  const kb = claimReceiptKey(b);
  if (ka && kb) {
    if (ka !== kb) return false;
    const ca = canonicalClaim(a).category;
    const cb = canonicalClaim(b).category;
    return ca === cb;
  }
  if (claimDedupeKey(a) === claimDedupeKey(b)) return true;
  if (claimBandKey(a) !== claimBandKey(b)) return false;
  const da = claimNormKey(a && a.diagnosis);
  const db = claimNormKey(b && b.diagnosis);
  if (!da || !db) return true;
  const short = da.length <= db.length ? da : db;
  const long = da.length <= db.length ? db : da;
  return short.length >= 2 && long.indexOf(short) >= 0;
}

function claimComma(n: unknown): string {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * 같은 (접수번호, 지급회차)·구분 묶음의 줄들을 1건으로 병합한다.
 *  · 총합 줄이 있으면 금액은 총합 줄 기준, detailSum = 세부 영수증 줄 금액 합. 두 값이 다르면 needsCheck=true.
 *  · 총합 줄이 없으면 세부 영수증 줄 금액을 모두 합쳐 1건으로 만든다.
 *  · 이미 병합된 1건(mergedFrom>1)이 다시 들어오면 detailSum 을 이어 더해 재검증한다(반복 실행 안전).
 */
export function mergeClaimGroup(group: ClaimRow[]): ClaimRow | null {
  const rawList = (Array.isArray(group) ? group : []).map((r) => Object.assign({}, r));
  // 완전히 같은 줄이 같은 파일/다른 파일에 두 번 들어온 경우(아직 병합되지 않은 원본 줄끼리)는 한 번만 센다.
  const norm: ClaimRow[] = [];
  for (const r of rawList) {
    const rk = claimDedupeKey(r);
    const dupRow = norm.some((u) => !(Number(u.mergedFrom || 1) > 1) && !(Number(r.mergedFrom || 1) > 1) && claimDedupeKey(u) === rk);
    if (!dupRow) norm.push(r);
  }
  if (!norm.length) return null;
  if (norm.length === 1) {
    norm[0].category = classifyClaimCategory(norm[0]);
    return norm[0];
  }
  let totalIdx = -1;
  for (let i = 0; i < norm.length; i++) {
    if (String(norm[i].rowKind || "").toLowerCase() === "total") {
      totalIdx = i;
      break;
    }
  }
  if (totalIdx < 0) {
    for (let i = 0; i < norm.length; i++) {
      if (Number(norm[i].mergedFrom || 1) > 1) continue;
      const note = claimNormKey(norm[i].note);
      if (/(합계|총액|총합|총지급)/.test(note) && claimAmount(norm[i].paidAmount) > 0) {
        totalIdx = i;
        break;
      }
    }
  }
  if (totalIdx < 0 && norm.length >= 3) {
    for (let i = 0; i < norm.length; i++) {
      if (Number(norm[i].mergedFrom || 1) > 1) continue;
      const others = norm.reduce((s, x, j) => s + (j === i ? 0 : claimAmount(x.paidAmount)), 0);
      if (others > 0 && claimAmount(norm[i].paidAmount) === others) {
        totalIdx = i;
        break;
      }
    }
  }
  let base: ClaimRow;
  let amount: number;
  let detailSum: number;
  if (totalIdx >= 0) {
    base = norm[totalIdx];
    amount = claimAmount(base.paidAmount);
    let sumOthers = 0;
    for (let i = 0; i < norm.length; i++) {
      if (i === totalIdx) continue;
      const o = norm[i];
      if (String(o.rowKind || "").toLowerCase() === "total" && claimAmount(o.paidAmount) === amount) {
        sumOthers += Number(o.mergedFrom || 1) > 1 ? claimAmount(o.detailSum) : 0;
        continue;
      }
      sumOthers += claimAmount(o.paidAmount);
    }
    const prevDetail = Number(base.mergedFrom || 1) > 1 ? claimAmount(base.detailSum) : 0;
    detailSum = prevDetail + sumOthers;
    base.needsCheck = !!(detailSum > 0 && detailSum !== amount);
    base.checkReason = base.needsCheck ? `총합 줄 ${claimComma(amount)}원 ≠ 세부 영수증 합 ${claimComma(detailSum)}원` : "";
  } else {
    base = norm[0];
    detailSum = 0;
    for (const r of norm) detailSum += claimAmount(r.paidAmount);
    amount = detailSum;
    base.needsCheck = false;
    base.checkReason = "";
  }
  for (const r of norm) {
    if (r === base) continue;
    for (const k of ["coverageName", "diagnosis", "treatmentDate", "accidentDate", "paidDate", "diagnosisDate", "visit", "cause", "note", "hospitalName", "receiptNo", "claimSeq"]) {
      if (!base[k] && r[k]) base[k] = r[k];
    }
    if (!base.admitDays && r.admitDays) base.admitDays = r.admitDays;
  }
  base.paidAmount = amount;
  if ("net" in base) base.net = amount;
  base.detailSum = detailSum;
  base.mergedFrom = norm.reduce((s, x) => s + Math.max(1, Number(x.mergedFrom) || 1), 0);
  base.category = classifyClaimCategory(base);
  return base;
}

/**
 * 지급내역 목록 전체를 병합·정리한다(계산 기록 calc 는 그대로 통과).
 *  1) 요약 행(rowKind=summary / 합계·소계·누계) 제거
 *  2) (접수번호, 지급회차)·구분이 같은 줄 묶음을 mergeClaimGroup 으로 1건 병합
 *  3) 접수번호 키가 없는 줄·다른 키 사이는 isSameClaim 으로 내용 중복 제거
 */
export function mergeClaimRows(rows: ClaimRow[]): MergeResult {
  const list = Array.isArray(rows) ? rows : [];
  const pass: ClaimRow[] = [];
  const groups = new Map<string, ClaimRow[]>();
  let droppedSummary = 0;
  let mergedRows = 0;
  for (const raw of list) {
    const base = raw && typeof raw === "object" ? raw : ({} as ClaimRow);
    if (base.source === "calc") {
      pass.push(raw);
      continue;
    }
    if (isSummaryClaim(base)) {
      droppedSummary++;
      continue;
    }
    const c = canonicalClaim(base);
    const key = claimReceiptKey(c);
    if (!key) {
      pass.push(c);
      continue;
    }
    const gk = key + "|" + (c.category || "unknown");
    let g = groups.get(gk);
    if (!g) {
      g = [];
      groups.set(gk, g);
    }
    g.push(c);
  }
  for (const g of groups.values()) {
    if (g.length === 1) {
      pass.push(g[0]);
      continue;
    }
    const m = mergeClaimGroup(g);
    mergedRows += g.length - 1;
    if (m) pass.push(m);
  }
  const seen: ClaimRow[] = [];
  const kept: ClaimRow[] = [];
  for (const c of pass) {
    let dupIdx = -1;
    for (let i = 0; i < seen.length; i++) {
      if (isSameClaim(seen[i], c)) {
        dupIdx = i;
        break;
      }
    }
    if (dupIdx >= 0) {
      const s = seen[dupIdx];
      const sKey = claimReceiptKey(s);
      const cKey = claimReceiptKey(c);
      if (!sKey && cKey) {
        seen[dupIdx] = c;
        kept[dupIdx] = c;
        mergedRows++;
        continue;
      }
      if (sKey && cKey) {
        const m = mergeClaimGroup([s, c]);
        if (m) {
          seen[dupIdx] = m;
          kept[dupIdx] = m;
        }
        mergedRows++;
        continue;
      }
      mergedRows++;
      continue;
    }
    seen.push(c);
    kept.push(c);
  }
  let needsCheckCount = 0;
  for (const k of kept) {
    if (k && k.source !== "calc" && k.needsCheck) needsCheckCount++;
  }
  return { claims: kept, droppedSummary, mergedRows, needsCheckCount };
}

/** 새 지급내역 중 기존 목록과 겹치지 않는 것만 남긴다(같은 배치 안 병합 포함). */
export function dedupeClaims(claims: ClaimRow[], existing: ClaimRow[]): { kept: ClaimRow[]; duplicates: number } {
  const incoming = (Array.isArray(claims) ? claims : []).map((c) => (c && c.source === "calc" ? c : canonicalClaim(c)));
  const mergedIncoming = mergeClaimRows(incoming).claims;
  const seen = (Array.isArray(existing) ? existing : []).map((c) => (c && c.source === "calc" ? c : canonicalClaim(c)));
  const kept: ClaimRow[] = [];
  let duplicates = 0;
  for (const c of mergedIncoming) {
    if (seen.some((x) => isSameClaim(x, c))) {
      duplicates++;
      continue;
    }
    seen.push(c);
    kept.push(c);
  }
  return { kept, duplicates };
}

/** 판독 응답 한 묶음 안의 중복도 같은 기준으로 거른다. */
export function canonicalizeClaims(claims: ClaimRow[]): ClaimRow[] {
  return dedupeClaims(claims, []).kept;
}

/** 저장된 기록 목록의 지급내역 중복을 정리한다(계산 기록 calc 는 건드리지 않는다). */
export function dedupePaymentRecords(records: ClaimRow[]): { kept: ClaimRow[]; removed: number } {
  const out: ClaimRow[] = [];
  const seen: ClaimRow[] = [];
  let removed = 0;
  for (const raw of Array.isArray(records) ? records : []) {
    const base = raw && typeof raw === "object" ? raw : ({} as ClaimRow);
    if (base.source === "calc") {
      out.push(raw);
      continue;
    }
    if (isSummaryClaim(base)) {
      removed++;
      continue;
    }
    const c = canonicalClaim(base);
    let dupIdx = -1;
    for (let i = 0; i < seen.length; i++) {
      if (isSameClaim(seen[i], c)) {
        dupIdx = i;
        break;
      }
    }
    if (dupIdx >= 0) {
      const s = seen[dupIdx];
      const sKey = claimReceiptKey(s);
      const cKey = claimReceiptKey(c);
      if (sKey && cKey) {
        const m = mergeClaimGroup([s, c]);
        if (m) {
          seen[dupIdx] = m;
          out[out.indexOf(s)] = m;
        }
      }
      removed++;
      continue;
    }
    seen.push(c);
    out.push(c);
  }
  const finalList = mergeClaimRows(out).claims;
  removed += Math.max(0, out.length - finalList.length);
  return { kept: finalList, removed };
}

/**
 * 합산 —
 *  count·sum·byCat: 화면의 '전체 합계'와 구분별 소계(정액 포함, 표시용)
 *  gaugeMedical : 누적 의료비 게이지 합산액(실손 의료비만 · 계산 기록은 실손분 net)
 *  gaugeDaily   : 누적 입원일당 게이지 합산액(입원일당만)
 *  gaugeExcluded: 게이지에서 빼는 금액(정액 + 구분 불명)
 *  lineCount    : 영수증 세부 줄 수(병합 전 원본 줄 수 합계 — mergedFrom 합)
 *  uniqueCount  : 고유 접수건수((접수번호, 지급회차) 기준 · 접수번호 없는 건은 1건씩)
 *  needsCheckCount : 총합 줄과 세부 합이 달라 '확인 필요'인 건수
 */
export function summarizeClaims(claims: ClaimRow[]): ClaimSummary {
  const out: ClaimSummary = {
    count: 0,
    sum: 0,
    byCat: {
      medical: { count: 0, sum: 0 },
      daily_allowance: { count: 0, sum: 0 },
      fixed: { count: 0, sum: 0 },
      unknown: { count: 0, sum: 0 },
    },
    gaugeMedical: 0,
    gaugeDaily: 0,
    gaugeExcluded: 0,
    lineCount: 0,
    uniqueCount: 0,
    needsCheckCount: 0,
  };
  const ids = new Set<string>();
  for (const raw of Array.isArray(claims) ? claims : []) {
    const base = raw && typeof raw === "object" ? raw : ({} as ClaimRow);
    const c = base.source === "calc" ? base : canonicalClaim(base);
    const cat: ClaimCategory = (CLAIM_CATEGORIES as readonly string[]).includes(String(c.category)) ? (c.category as ClaimCategory) : "unknown";
    const amt = claimAmount(c.paidAmount != null ? c.paidAmount : c.net);
    const b = out.byCat[cat] || (out.byCat[cat] = { count: 0, sum: 0 });
    out.count++;
    out.sum += amt;
    b.count++;
    b.sum += amt;
    if (cat === "medical") out.gaugeMedical += claimAmount(c.net != null ? c.net : c.paidAmount);
    else if (cat === "daily_allowance") out.gaugeDaily += amt;
    else out.gaugeExcluded += amt;
    out.lineCount += base.source === "calc" ? 1 : Math.max(1, Number(base.mergedFrom) || 1);
    if (base.source !== "calc" && base.needsCheck) out.needsCheckCount++;
    const rk = base.source === "calc" ? "" : claimReceiptKey(c);
    ids.add(rk ? "R:" + rk : "C:" + claimDedupeKey(c));
  }
  out.uniqueCount = ids.size;
  return out;
}

/* ── 누적 갱신거절 한도 게이지 3분기 ──
 *  stated  : 이 계약의 약관·증권 원문에 금액이 명시됨 → 그 금액으로 게이지·잔여 한도 표시(근거 병기)
 *  none    : 약관 원문을 대조한 결과 그런 누적 한도 규정이 없음 → 게이지 없이 누적 지급 합계만
 *  unknown : 약관·증권 원문 미확인 → 임의로 1억 원을 넣지 않고 누적 지급 합계만
 */
export type LimitState = "stated" | "none" | "unknown";

export interface LimitBasisInput {
  source?: string;
  productName?: string;
  insurer?: string;
  termsVerified?: boolean;
  limitBasis?: string;
}

export function limitEvidenceBasis(p: LimitBasisInput | null | undefined): string {
  if (p && p.limitBasis) return p.limitBasis;
  return p && p.termsVerified ? "약관 원문 기준" : "증권 기준 추정";
}

export function aggregateLimitState(p: { termsVerified?: boolean } | null | undefined, raw: unknown): LimitState {
  if (raw === "none" || raw === false || raw === 0) return "none";
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return "stated";
  return p && p.termsVerified ? "none" : "unknown";
}

export function aggregateLimitNote(state: LimitState): string {
  return state === "none" ? "누적 한도 규정 없음(약관 기준)" : "누적 한도 미확인 — 약관·증권 원문 확인 필요";
}

/** 판독 프롬프트에 그대로 넣는 담보 구분·중복 규칙(4da46ff P0). */
export const PAYMENT_RULES_TEXT = `[담보 구분(category) — 반드시 이 순서대로 판단한다]
1) 담보명(coverageName)에 '입원일당'·'장기입원'·'간병'·'일당'이 들어가면 "daily_allowance" (예: 질병입원일당, 상해입원일당, 장기입원비) → 누적 입원일당 별도 게이지 합산 대상
2) 담보명에 '의료비'·'실손'·'실비'가 들어가면 "medical" (예: 질병통원의료비, 질병입원의료비, 상해의료비) → 누적 의료비 게이지 합산 대상
3) 담보명에 '진단'·'수술'·'골절'·'화상'·'후유장해'·'장해'·'사망'·'배상책임'·'항암'·'방사선'·'약물'·'이식'·'인공관절'·'중증'·'치료비'가 들어가면 "fixed" (예: 부인과질병수술비, 암진단비) → 갱신거절 누적 합산 제외
4) 담보명이 비어 있거나 1~3에 해당하지 않으면 note·문서 표기를 보고 판단하고, 그래도 모르면 "unknown"
- category는 반드시 담보명(coverageName) 규칙을 따른다. 담보명이 '입원일당'인데 금액이 크다고 medical로 바꾸지 마라.
- '질병입원일당'·'상해입원일당' 같은 입원일당·장기입원 담보를 빠뜨리지 마라. 표의 모든 행을 읽는다.

[접수번호·지급회차·행 종류 — 2026-12-30 P0]
- 각 지급 행마다 문서에 적힌 '접수번호'를 receiptNo에, '지급회차'(예: 1회차·2회, 회차 열의 숫자)를 claimSeq에 그대로 넣는다. 없으면 receiptNo는 "" · claimSeq는 null.
- 같은 접수번호·지급회차의 '총합 줄'(그 접수건의 지급금액 합계를 적은 줄)은 rowKind를 "total"로, '세부 영수증 줄'(병원·약국 등 개별 영수증 지급금)은 rowKind를 "detail"로 표시한다.
- 총합 줄과 세부 영수증 줄이 둘 다 문서에 보이면 둘 다 claims에 넣어라(앱이 (접수번호, 지급회차)로 1건 병합한다). 한쪽만 보이면 보이는 것만 넣는다.
- '합계'·'소계'·'총계'·'누계'·'누적'·'이월'·'총액' 같은 요약 행은 지급 건이 아니므로 claims에 넣지 마라(꼭 필요하면 rowKind "summary").
- 요약표·누계표·지급총괄표처럼 문서 전체가 개별 지급건이 아닌 집계표이면 docType을 "summary"로 하고 claims는 빈 배열 []로 둔다. 개별 지급건이 있는 문서는 "detail", 개별 건과 요약이 섞이면 "mixed".
- 한 지급 건은 객체 하나로만 넣는다. 하나의 행을 여러 객체로 쪼개거나, 같은 행을 진단명만 바꿔 두 번 넣지 않는다.`;
