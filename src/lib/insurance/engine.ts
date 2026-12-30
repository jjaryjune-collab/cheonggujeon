import { formatNumber, formatPercent, formatSignedWon, formatWon } from "./format";
import type { PayoutType, Policy, PolicyTerm, VisitType } from "./types";

export const VISIT_TYPE_LABEL: Record<VisitType, string> = {
  outpatient: "통원",
  inpatient: "입원",
};

export function visitTypeLabel(visitType: VisitType): string {
  return VISIT_TYPE_LABEL[visitType];
}

export interface CalcInputs {
  visitType: VisitType;
  days: number;
  selfPay: number;
  nonCovered: number;
  prescription: number;
  diseaseName?: string | null;
  diseaseCode?: string | null;
}

export interface CalcLine {
  termId: string;
  name: string;
  clause: string;
  clauseText: string;
  /** 공제 전 금액. 입원은 1일 금액 × 일수 */
  gross: number;
  units: number;
  deduct: number;
  afterCopay: number;
  /** 1회(또는 1일) 한도 × 단위 수. 한도가 없으면 null */
  visitLimit: number | null;
  annualLimit: number;
  annualRemainingBefore: number;
  expected: number;
  cappedBy: "visit_limit" | "annual_limit" | null;
}

export interface CalcResult {
  sampleId: string;
  visitType: VisitType;
  days: number;
  diseaseName: string | null;
  diseaseCode: string | null;
  lines: CalcLine[];
  /** 영수증 결제액(공제 전 합계) */
  billedTotal: number;
  grossTotal: number;
  deductTotal: number;
  expectedTotal: number;
}

interface RawLine {
  lineKey: PolicyTerm["lineKey"];
  amount: number;
  units: number;
}

function pickLines(inputs: CalcInputs): RawLine[] {
  if (inputs.visitType === "inpatient") {
    const days = Math.max(1, Math.floor(Number.isFinite(inputs.days) ? inputs.days : 1));
    return [
      { lineKey: "inpatientDaily", amount: inputs.selfPay, units: days },
      { lineKey: "nonCovered", amount: inputs.nonCovered, units: 1 },
      { lineKey: "prescription", amount: inputs.prescription, units: 1 },
    ];
  }
  return [
    { lineKey: "selfPay", amount: inputs.selfPay, units: 1 },
    { lineKey: "nonCovered", amount: inputs.nonCovered, units: 1 },
    { lineKey: "prescription", amount: inputs.prescription, units: 1 },
    { lineKey: "fixedVisit", amount: 0, units: 1 },
  ];
}

function safeAmount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

/**
 * 가상 약관 계산 엔진.
 * 담보별로 (공제 전 금액 − 공제율) → 1회/1일 한도 → 연간 잔여 한도 순서로 자른다.
 * 실제 보험사 약관이 아니라 청구전 데모용 가상 규칙이다.
 */
export function calculateExpected(policy: Policy, inputs: CalcInputs): CalcResult {
  const lines: CalcLine[] = [];
  const visitAmount = safeAmount(inputs.selfPay) + safeAmount(inputs.nonCovered) + safeAmount(inputs.prescription);

  for (const raw of pickLines(inputs)) {
    const term = policy.terms.find((t) => t.lineKey === raw.lineKey && t.accepted);
    if (!term) continue;
    const annualRemainingBefore = Math.max(0, term.annualLimit - (policy.usedThisYear[term.id] ?? 0));

    if (term.payoutType === "fixed") {
      // 정액형 담보: 진료비와 관계없이 외래(통원) 방문 1회당 fixedAmount. 진료가 없으면 지급하지 않는다.
      if (inputs.visitType !== "outpatient" || visitAmount <= 0) continue;
      const fixed = term.fixedAmount ?? term.perVisitLimit ?? 0;
      const visitLimit = (term.perVisitLimit ?? fixed) * raw.units;
      let expected = Math.min(fixed * raw.units, visitLimit);
      let cappedBy: CalcLine["cappedBy"] = null;
      if (expected > annualRemainingBefore) {
        expected = annualRemainingBefore;
        cappedBy = "annual_limit";
      }
      expected = Math.max(0, expected);
      lines.push({
        termId: term.id,
        name: term.name,
        clause: term.clause,
        clauseText: term.clauseText,
        gross: 0,
        units: raw.units,
        deduct: 0,
        afterCopay: expected,
        visitLimit,
        annualLimit: term.annualLimit,
        annualRemainingBefore,
        expected,
        cappedBy,
      });
      continue;
    }

    const gross = safeAmount(raw.amount) * raw.units;
    if (gross <= 0) continue;

    const deduct = Math.round(gross * term.copayRate);
    const afterCopay = gross - deduct;
    const perUnitLimit = term.perVisitLimit ?? term.perDayLimit ?? null;
    const visitLimit = perUnitLimit === null ? null : perUnitLimit * raw.units;

    let expected = afterCopay;
    let cappedBy: CalcLine["cappedBy"] = null;
    if (visitLimit !== null && expected > visitLimit) {
      expected = visitLimit;
      cappedBy = "visit_limit";
    }
    if (expected > annualRemainingBefore) {
      expected = annualRemainingBefore;
      cappedBy = "annual_limit";
    }
    expected = Math.max(0, expected);

    lines.push({
      termId: term.id,
      name: term.name,
      clause: term.clause,
      clauseText: term.clauseText,
      gross,
      units: raw.units,
      deduct,
      afterCopay,
      visitLimit,
      annualLimit: term.annualLimit,
      annualRemainingBefore,
      expected,
      cappedBy,
    });
  }

  const billedTotal = lines.reduce((sum, line) => sum + line.gross, 0);
  const deductTotal = lines.reduce((sum, line) => sum + line.deduct, 0);
  const expectedTotal = lines.reduce((sum, line) => sum + line.expected, 0);

  return {
    sampleId: policy.sampleId,
    visitType: inputs.visitType,
    days: inputs.visitType === "inpatient" ? Math.max(1, Math.floor(inputs.days || 1)) : 1,
    diseaseName: inputs.diseaseName ?? null,
    diseaseCode: inputs.diseaseCode ?? null,
    lines,
    billedTotal,
    grossTotal: billedTotal,
    deductTotal,
    expectedTotal,
  };
}

// ---------------------------------------------------------------------------
// 지급내역서 파서가 만든 결과(types만 공유)
// ---------------------------------------------------------------------------

export interface ParsedStatement {
  insurer: string | null;
  claimDate: string | null;
  paidDate: string | null;
  lines: { label: string; amount: number }[];
  declaredTotal: number | null;
}

export type VerifyStatus = "match" | "missing" | "short" | "over" | "none";

export interface VerifyLine {
  termId: string | null;
  name: string;
  clause: string | null;
  clauseText: string | null;
  expected: number;
  paid: number;
  diff: number;
  status: VerifyStatus;
  reason: string;
}

export interface VerifyResult {
  status: "match" | "diff";
  expectedTotal: number;
  paidTotal: number;
  lineSum: number;
  diff: number;
  lines: VerifyLine[];
  unknownLines: { label: string; amount: number }[];
  declaredTotalMismatch: boolean;
  headline: string;
  detail: string;
  reclaimText: string | null;
  claimDate: string | null;
  visitType: VisitType;
}

const STATUS_LABEL: Record<VerifyStatus, string> = {
  match: "일치",
  missing: "누락",
  short: "과소",
  over: "초과",
  none: "해당 없음",
};

export function verifyStatusLabel(status: VerifyStatus): string {
  return STATUS_LABEL[status];
}

function normalizeLabel(label: string): string {
  return label
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/\s+/g, "")
    .trim();
}

/** 지급내역서의 항목명을 가상 증권의 담보에 연결한다. (샘플 형식 전용) */
export function matchTermByLabel(label: string, policy: Policy): PolicyTerm | null {
  const norm = normalizeLabel(label);
  for (const term of policy.terms) {
    if (normalizeLabel(term.name) === norm || normalizeLabel(term.shortName) === norm) return term;
  }
  const byId = (id: string) => policy.terms.find((t) => t.id === id) ?? null;
  if (norm.includes("처방") || norm.includes("조제")) return byId("T3");
  if (norm.includes("입원")) return byId("T4");
  if (norm.includes("비급여")) return byId("T2");
  if (norm.includes("통원") || norm.includes("외래")) return byId("T1");
  return null;
}

/**
 * 예상 계산 결과(CalcResult)와 붙여넣은 지급내역서를 항목별로 대조한다.
 */
export function verifyPayment(calc: CalcResult, parsed: ParsedStatement, policy: Policy): VerifyResult {
  const paidByTerm = new Map<string, number>();
  const unknownLines: { label: string; amount: number }[] = [];

  for (const paidLine of parsed.lines) {
    const term = matchTermByLabel(paidLine.label, policy);
    if (!term) {
      unknownLines.push(paidLine);
      continue;
    }
    paidByTerm.set(term.id, (paidByTerm.get(term.id) ?? 0) + paidLine.amount);
  }

  const lines: VerifyLine[] = calc.lines.map((calcLine) => {
    const paid = paidByTerm.get(calcLine.termId) ?? 0;
    let status: VerifyStatus;
    let reason: string;
    if (paid === 0 && calcLine.expected > 0) {
      status = "missing";
      reason = "지급내역서에 없음";
    } else if (paid < calcLine.expected) {
      status = "short";
      reason = `예상보다 ${formatWon(calcLine.expected - paid)} 적음`;
    } else if (paid > calcLine.expected) {
      status = "over";
      reason = `예상보다 ${formatWon(paid - calcLine.expected)} 많음`;
    } else {
      status = "match";
      reason = "일치";
    }
    return {
      termId: calcLine.termId,
      name: calcLine.name,
      clause: calcLine.clause,
      clauseText: calcLine.clauseText,
      expected: calcLine.expected,
      paid,
      diff: paid - calcLine.expected,
      status,
      reason,
    };
  });

  // 예상 계산에는 없던 담보가 지급내역서에 있는 경우
  const expectedIds = new Set(calc.lines.map((line) => line.termId));
  for (const [termId, paid] of paidByTerm.entries()) {
    if (expectedIds.has(termId) || paid <= 0) continue;
    const term = policy.terms.find((t) => t.id === termId);
    if (!term) continue;
    lines.push({
      termId,
      name: term.name,
      clause: term.clause,
      clauseText: term.clauseText,
      expected: 0,
      paid,
      diff: paid,
      status: "over",
      reason: `예상 0원 · ${formatWon(paid)} 지급`,
    });
  }

  const lineSum = parsed.lines.reduce((sum, line) => sum + line.amount, 0);
  const paidTotal = parsed.declaredTotal ?? lineSum;
  const declaredTotalMismatch = parsed.declaredTotal !== null && parsed.declaredTotal !== lineSum;
  const expectedTotal = calc.expectedTotal;
  const diff = paidTotal - expectedTotal;
  const problems = lines.filter((line) => line.status !== "match" && line.status !== "none");
  const missing = lines.filter((line) => line.status === "missing");
  const short = lines.filter((line) => line.status === "short");
  const over = lines.filter((line) => line.status === "over");

  let headline: string;
  if (problems.length === 0 && diff === 0) {
    headline = `예상 ${formatWon(expectedTotal)} → 실지급 ${formatWon(paidTotal)} · 차액 없음 · 일치`;
  } else {
    const first = problems[0];
    const tag = first.status === "missing" ? `${first.name} 누락` : first.status === "short" ? `${first.name} 과소` : `${first.name} 초과`;
    headline = `예상 ${formatWon(expectedTotal)} → 실지급 ${formatWon(paidTotal)} · 차액 ${formatSignedWon(diff)} · ${tag}`;
  }

  const detailParts: string[] = [];
  if (missing.length > 0) {
    const sum = missing.reduce((s, line) => s + (line.expected - line.paid), 0);
    detailParts.push(`${missing.map((l) => l.name).join(", ")} ${formatWon(sum)} 청구가 지급내역서에 빠진 것으로 보입니다.`);
  }
  if (short.length > 0) {
    const sum = short.reduce((s, line) => s + (line.expected - line.paid), 0);
    detailParts.push(`${short.map((l) => l.name).join(", ")}이(가) 예상보다 ${formatWon(sum)} 적게 지급되었습니다.`);
  }
  if (over.length > 0) {
    const sum = over.reduce((s, line) => s + (line.paid - line.expected), 0);
    detailParts.push(`${over.map((l) => l.name).join(", ")}이(가) 예상보다 ${formatWon(sum)} 많이 지급되었습니다.`);
  }
  if (problems.length === 0) {
    detailParts.push("예상 금액과 지급액이 일치합니다. 차액이 없습니다.");
  }
  if (unknownLines.length > 0) {
    detailParts.push(`지급내역서에서 가상 담보와 연결하지 못한 항목 ${unknownLines.length}건(${unknownLines.map((l) => l.label).join(", ")})은 대조에서 제외했습니다.`);
  }
  if (declaredTotalMismatch) {
    detailParts.push(`지급 합계 표기(${formatWon(parsed.declaredTotal ?? 0)})가 항목 합계(${formatWon(lineSum)})와 달라 합계 표기를 기준으로 했습니다.`);
  }

  const reclaimTargets = [...missing, ...short];
  let reclaimText: string | null = null;
  if (reclaimTargets.length > 0) {
    // 청구일이 없는 익명 샘플(P-04)은 날짜 없이 청구 건만 적는다.
    const claimDateText = parsed.claimDate ? `${parsed.claimDate} ` : "";
    const items = reclaimTargets
      .map((line) => {
        const clause = line.clause ? `${line.clause} ` : "";
        const amount = formatWon(line.expected - line.paid);
        const tail = line.status === "missing" ? "지급내역서에 없어" : "예상보다 적게 지급되어";
        return `${clause}${line.name} ${amount}이 ${tail}`;
      })
      .join(", ");
    reclaimText = `안녕하세요. ${claimDateText}${visitTypeLabel(calc.visitType)} 청구 건(가상 샘플)에서 ${items} 재청구 문의드립니다.`;
  }

  return {
    status: problems.length === 0 && diff === 0 ? "match" : "diff",
    expectedTotal,
    paidTotal,
    lineSum,
    diff,
    lines,
    unknownLines,
    declaredTotalMismatch,
    headline,
    detail: detailParts.join(" "),
    reclaimText,
    claimDate: parsed.claimDate,
    visitType: calc.visitType,
  };
}

// ---------------------------------------------------------------------------
// 보장분석
// ---------------------------------------------------------------------------

export interface CoverageRow {
  termId: string;
  name: string;
  clause: string;
  payoutType: PayoutType;
  limitKind: "visit" | "day";
  limitAmount: number;
  annualLimit: number;
  usedThisYear: number;
  remainingAnnual: number;
  copayRate: number;
  has: true;
}

export interface CoverageResult {
  sampleId: string;
  rows: CoverageRow[];
  gaps: { name: string; note: string }[];
  usedTotal: number;
  annualTotal: number;
  remainingTotal: number;
}

export function analyzeCoverage(policy: Policy): CoverageResult {
  const rows: CoverageRow[] = policy.terms
    .filter((term) => term.accepted)
    .map((term) => {
      const limitAmount = term.perVisitLimit ?? term.perDayLimit ?? 0;
      const usedThisYear = policy.usedThisYear[term.id] ?? 0;
      return {
        termId: term.id,
        name: term.name,
        clause: term.clause,
        payoutType: term.payoutType ?? "indemnity",
        limitKind: term.perVisitLimit !== undefined ? "visit" : "day",
        limitAmount,
        annualLimit: term.annualLimit,
        usedThisYear,
        remainingAnnual: Math.max(0, term.annualLimit - usedThisYear),
        copayRate: term.copayRate,
        has: true,
      };
    });
  return {
    sampleId: policy.sampleId,
    rows,
    gaps: policy.gaps,
    usedTotal: rows.reduce((sum, row) => sum + row.usedThisYear, 0),
    annualTotal: rows.reduce((sum, row) => sum + row.annualLimit, 0),
    remainingTotal: rows.reduce((sum, row) => sum + row.remainingAnnual, 0),
  };
}

/** "입원·수술이 드는 순간" 가상 시나리오의 입력 금액. 급여 본인부담만 1일 금액(× 일수), 비급여·처방조제는 3일 합계다. */
export const GAP_SCENARIO = {
  days: 3,
  selfPayPerDay: 60000,
  nonCoveredTotal: 50000,
  prescriptionTotal: 15000,
} as const;

export type GapScenarioInputKey = "selfPay" | "nonCovered" | "prescription";
export type GapScenarioInputBasis = "per_day" | "period_total";

export interface GapScenarioInput {
  key: GapScenarioInputKey;
  label: string;
  /** per_day = 1일 금액 × 일수, period_total = 일수와 무관한 3일 합계 입력값 */
  basis: GapScenarioInputBasis;
  /** 1일 금액 (basis === "per_day" 일 때만. period_total 이면 null) */
  perDayAmount: number | null;
  /** 계산 엔진에 들어간 3일 합계 금액 */
  totalAmount: number;
  /** 기준 표기: "1일 60,000원 × 3일" 또는 "3일 합계" */
  basisText: string;
  /** 계산에 쓰인 담보 (제외되면 null) */
  termId: string | null;
  termName: string | null;
  termClause: string | null;
  /** 실제 지급 계산에 반영됐는지 (calc.lines 에 해당 담보 행이 있는지) */
  included: boolean;
  gross: number;
  copayRate: number;
  deduct: number;
  afterCopay: number;
  expected: number;
  cappedBy: CalcLine["cappedBy"];
  /** 계산식·한도 요약 (제외되면 null) */
  formula: string | null;
  /** 포함/제외 이유 — 실제 계산 로직(담보 유무·공제·한도)과 1:1 */
  reason: string;
}

export interface GapScenario {
  days: number;
  calc: CalcResult;
  /** 시나리오 입력 3항목 — 1일/3일 합계 구분과 계산 반영 여부 */
  inputs: GapScenarioInput[];
  gapRows: { name: string; note: string; pay: number }[];
}

type GapInputLineKey = "inpatientDaily" | "nonCovered" | "prescription";

const GAP_INPUT_META: Record<
  GapInputLineKey,
  { key: GapScenarioInputKey; label: string; basis: GapScenarioInputBasis; perDayAmount: number | null }
> = {
  inpatientDaily: { key: "selfPay", label: "급여 본인부담", basis: "per_day", perDayAmount: GAP_SCENARIO.selfPayPerDay },
  nonCovered: { key: "nonCovered", label: "비급여", basis: "period_total", perDayAmount: null },
  prescription: { key: "prescription", label: "처방조제", basis: "period_total", perDayAmount: null },
};

/** 한도 문구: 질병입원은 1일 한도 × 일수, 비급여·처방조제는 1회 한도. */
function gapLimitLabel(term: PolicyTerm, units: number, visitLimit: number): string {
  if (term.perDayLimit !== undefined) {
    return units > 1
      ? `1일 한도 ${formatNumber(term.perDayLimit)}원 × ${units}일 = ${formatNumber(visitLimit)}원`
      : `1일 한도 ${formatNumber(term.perDayLimit)}원`;
  }
  return `1회 한도 ${formatNumber(term.perVisitLimit ?? visitLimit)}원`;
}

/** 계산 행 하나의 산식 문구. 공제·한도·연간 잔여 한도까지 실제 CalcLine 값으로 만든다. */
function gapFormula(term: PolicyTerm, units: number, line: CalcLine): string {
  const base = `${formatWon(line.gross)} − 공제 ${formatPercent(term.copayRate)} (${formatWon(line.deduct)}) = ${formatWon(line.afterCopay)}`;
  const limit = line.visitLimit === null ? null : gapLimitLabel(term, units, line.visitLimit);
  if (line.cappedBy === "visit_limit" && limit) {
    return `${base} · ${limit}으로 제한 → ${formatWon(line.expected)}`;
  }
  if (line.cappedBy === "annual_limit") {
    return `${base} · 연간 잔여 한도 ${formatWon(line.annualRemainingBefore)}로 제한 → ${formatWon(line.expected)}`;
  }
  if (limit) return `${base} · ${limit} 이내`;
  return base;
}

/** 입력 항목이 계산에 포함/제외된 이유. 제외 사유는 증권 담보 구성(lineKey)에서 그대로 나온다. */
function gapInputReason(
  policy: Policy,
  rawKey: GapInputLineKey,
  term: PolicyTerm | null,
  line: CalcLine | null,
  formula: string | null,
): string {
  if (term && line && formula) {
    return `${term.clause} ${term.name} 담보에 반영: ${formula}.`;
  }
  const rejected = policy.terms.find((item) => item.lineKey === rawKey && !item.accepted);
  if (rejected) return `${rejected.name} 담보가 이 가상 증권에서 부담보(미승인)라 계산에서 제외(0원)됩니다.`;
  if (term && !line) return `${term.name} 담보는 정액형이라 입원 계산에는 반영되지 않아 제외(0원)됩니다.`;
  if (rawKey === "inpatientDaily") {
    const outpatient = policy.terms.find((item) => item.lineKey === "selfPay" && item.accepted);
    const tail = outpatient ? ` ${outpatient.name} 담보는 통원(외래) 진료에만 반영됩니다.` : "";
    return `이 가상 증권에는 입원 급여 본인부담을 보장하는 질병입원 담보가 없어 계산에서 제외(0원)됩니다.${tail}`;
  }
  if (rawKey === "prescription") {
    const fixed = policy.terms.find((item) => item.lineKey === "fixedVisit" && item.accepted);
    const tail = fixed ? ` ${fixed.name} 담보는 통원(외래) 1회당 정액 지급이라 입원에는 반영되지 않습니다.` : "";
    return `이 가상 증권에는 처방조제 담보가 없어 계산에서 제외(0원)됩니다.${tail}`;
  }
  return "이 가상 증권에는 비급여 담보가 없어 계산에서 제외(0원)됩니다.";
}

/** "입원·수술이 드는 순간" 가상 시나리오: 3일 입원 기준. 추가 가입 권유가 아니라 빈틈 확인용이다. */
export function buildGapScenario(policy: Policy): GapScenario {
  const days = GAP_SCENARIO.days;
  const calcInputs: CalcInputs = {
    visitType: "inpatient",
    days,
    selfPay: GAP_SCENARIO.selfPayPerDay,
    nonCovered: GAP_SCENARIO.nonCoveredTotal,
    prescription: GAP_SCENARIO.prescriptionTotal,
    diseaseName: "가상 3일 입원 시나리오",
    diseaseCode: "가상",
  };
  const calc = calculateExpected(policy, calcInputs);
  // 계산 엔진이 실제로 만든 입원 입력 행(질병입원 · 비급여 · 처방조제)을 그대로 순회해 1:1 로 맞춘다.
  const rawLines = pickLines(calcInputs).filter((raw): raw is RawLine & { lineKey: GapInputLineKey } =>
    raw.lineKey === "inpatientDaily" || raw.lineKey === "nonCovered" || raw.lineKey === "prescription",
  );

  const inputs: GapScenarioInput[] = rawLines.map((raw) => {
    const meta = GAP_INPUT_META[raw.lineKey];
    const totalAmount = safeAmount(raw.amount) * raw.units;
    const term = policy.terms.find((item) => item.lineKey === raw.lineKey && item.accepted) ?? null;
    const line = term ? (calc.lines.find((item) => item.termId === term.id) ?? null) : null;
    const formula = term && line ? gapFormula(term, raw.units, line) : null;
    return {
      key: meta.key,
      label: meta.label,
      basis: meta.basis,
      perDayAmount: meta.perDayAmount,
      totalAmount,
      basisText: meta.basis === "per_day" ? `1일 ${formatNumber(meta.perDayAmount ?? 0)}원 × ${days}일` : `${days}일 합계`,
      termId: term && line ? term.id : null,
      termName: term && line ? term.name : null,
      termClause: term && line ? term.clause : null,
      included: line !== null,
      gross: line?.gross ?? 0,
      copayRate: term && line ? term.copayRate : 0,
      deduct: line?.deduct ?? 0,
      afterCopay: line?.afterCopay ?? 0,
      expected: line?.expected ?? 0,
      cappedBy: line?.cappedBy ?? null,
      formula,
      reason: gapInputReason(policy, raw.lineKey, term, line, formula),
    };
  });

  return {
    days,
    calc,
    inputs,
    gapRows: policy.gaps.map((gap) => ({ name: gap.name, note: gap.note, pay: 0 })),
  };
}
