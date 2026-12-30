// 청구전 — 약관·증권 프로필 기반 예상 수령액 계산 (4da46ff 프로필 계산 이식)
// · 증권·약관에서 추출한 프로필(보상률·통원 공제·연간 한도·누적 한도)으로 예상 수령액을 계산한다.
// · 판독값이 unknown(질병/상해·입원/통원·건강보험 적용 여부)이면 임의 기본값으로 덮지 않고 '확인 필요'로 멈춘다.
// · 약관에서 보상률을 확인하지 못하면 100%로 가정하지 않고 '약관 원문 확인 필요'로 멈춘다.
// · 누적 한도(갱신거절) 게이지는 약관·증권 원문에 금액이 명시된 경우에만 표시한다.

import { formatWon } from "@/lib/insurance/format";
import { aggregateLimitNote, aggregateLimitState, limitEvidenceBasis, type LimitState } from "./paymentClaims";

export interface PolicyProfileLimits {
  coveredReimbursementRate?: number | null;
  uncoveredReimbursementRate?: number | null;
  outpatientDaysPerDisease?: number | null;
  outpatientWindowDays?: number | null;
  outpatientResetDays?: number | null;
  outpatientWarnAt?: number | null;
  outpatientCountPerYear?: number | null;
  inpatientDaysPerDisease?: number | null;
  inpatientResetDays?: number | null;
  inpatientWarnAt?: number | null;
  injuryExpiryDays?: number | null;
  injuryWarnFromDay?: number | null;
  cumulativeMedicalReject?: number | "none" | null;
  cumulativeDailyReject?: number | "none" | null;
  deductiblePerVisit?: {
    clinic?: number | null;
    hospital?: number | null;
    generalHospital?: number | null;
    tertiary?: number | null;
  };
  nonCoveredSurchargeTiers?: number[] | null;
  specialNonCovered?: { name?: string; [key: string]: unknown }[] | null;
  medicalAnnualLimit?: number | null;
  roomDiffRate?: number | null;
  [key: string]: unknown;
}

export interface ProfileCoverage {
  name: string;
  amount?: number | string | null;
  note?: string;
  category?: string;
}

export interface PolicyProfile {
  id: string;
  source: string;
  insurer: string;
  productName: string;
  policyNumber?: string;
  contractDate?: string;
  generation: string;
  generationLabel: string;
  termsVerified: boolean;
  estimateOnly: boolean;
  limits: PolicyProfileLimits;
  exclusions: string[];
  notes: string[];
  coverages?: ProfileCoverage[];
  limitBasis?: string;
  [key: string]: unknown;
}

export function normalizeProfile(p: Partial<PolicyProfile> | null | undefined): PolicyProfile {
  const base: PolicyProfile = {
    id: "profile-" + Date.now(),
    source: "terms_upload",
    insurer: "",
    productName: "",
    contractDate: "",
    generation: "unknown",
    generationLabel: "세대 미확인",
    termsVerified: false,
    estimateOnly: true,
    limits: {},
    exclusions: [],
    notes: [],
    coverages: [],
  };
  const out: PolicyProfile = Object.assign({}, base, p || {}) as PolicyProfile;
  out.limits = Object.assign(
    {
      coveredReimbursementRate: null,
      uncoveredReimbursementRate: null,
      outpatientDaysPerDisease: null,
      outpatientWindowDays: null,
      outpatientResetDays: null,
      outpatientWarnAt: null,
      outpatientCountPerYear: null,
      inpatientDaysPerDisease: null,
      inpatientResetDays: null,
      inpatientWarnAt: null,
      injuryExpiryDays: null,
      injuryWarnFromDay: null,
      cumulativeMedicalReject: null,
      cumulativeDailyReject: null,
      deductiblePerVisit: { clinic: null, hospital: null, generalHospital: null, tertiary: null },
      nonCoveredSurchargeTiers: null,
      specialNonCovered: [],
      medicalAnnualLimit: null,
      roomDiffRate: 0.5,
    },
    (p && p.limits) || {},
  );
  out.limits.deductiblePerVisit = Object.assign(
    { clinic: null, hospital: null, generalHospital: null, tertiary: null },
    out.limits.deductiblePerVisit || {},
  );
  if (!Array.isArray(out.limits.specialNonCovered)) out.limits.specialNonCovered = [];
  if (!Array.isArray(out.exclusions)) out.exclusions = [];
  if (!Array.isArray(out.notes)) out.notes = [];
  if (!Array.isArray(out.coverages)) out.coverages = [];
  return out;
}

export function formatMoneyKR(n: number): string {
  const v = Number(n) || 0;
  if (v >= 100000000) {
    const eok = Math.round((v / 100000000) * 10) / 10;
    return eok.toLocaleString("ko-KR") + "억 원";
  }
  if (v >= 10000) {
    const man = Math.round((v / 10000) * 10) / 10;
    return man.toLocaleString("ko-KR") + "만 원";
  }
  return formatWon(v);
}

export interface ProfileVisitInput {
  cause: "injury" | "disease" | "unknown";
  visit: "in" | "out" | "unknown";
  nhi: "yes" | "no" | "auto" | "unknown";
  covered: number;
  uncovered: number;
  drug: number;
  excluded: number;
  roomDiff: number;
  days: number;
  hosp: string; // upper | tertiary | general | dental_clinic | oriental | pharmacy | unknown
  diagnosis?: string;
  treatmentDate?: string;
}

export interface ProfileCalcItem {
  key: string;
  name: string;
  desc: string;
  val: number;
  type: "plus" | "minus";
  tag: string;
  tone: "green" | "amber" | "red";
}

export interface ProfileCalcResult {
  kind: string;
  covTitle: string;
  covShort: string;
  total: number;
  eligibleBase: number;
  net: number | null;
  deduct: number | null;
  items: ProfileCalcItem[];
  needsConfirm: boolean;
  confirmFields: string[];
  needsTerms: boolean;
  rateMissing: string[];
  clauseRef: string;
}

const HOSP_LABEL: Record<string, string> = {
  upper: "상급종합병원",
  tertiary: "종합병원",
  general: "병원·의원",
  dental_clinic: "치과병원·치과의원",
  oriental: "한방병원·한의원",
  pharmacy: "약국",
  unknown: "미확인",
};

const VISIT_FIELD_LABEL: Record<string, string> = {
  cause: "원인(질병/상해)",
  visit: "방문 형태(입원/통원)",
  nhi: "건강보험 적용 여부(급여/비급여)",
};

/**
 * 프로필 기반 예상 수령액 계산.
 *  · 급여 본인부담 + 처방 약제비 → 급여 보상률, 비급여 → 비급여 보상률, 입원 시 상급병실료 차액 → 병실료 보상률
 *  · 통원이면 1일 공제(병원 종별)를 먼저 뺀다. 연간 한도(medicalAnnualLimit)가 있으면 그 한도로 자른다.
 */
export function computeProfileExpected(profile: PolicyProfile | null | undefined, v: ProfileVisitInput): ProfileCalcResult {
  const covered = Math.max(0, Number(v.covered) || 0);
  const uncovered = Math.max(0, Number(v.uncovered) || 0);
  const drug = Math.max(0, Number(v.drug) || 0);
  const excluded = Math.max(0, Number(v.excluded) || 0);
  const roomDiff = v.visit === "in" ? Math.max(0, Number(v.roomDiff) || 0) : 0;
  const days = Math.max(0, Math.floor(Number(v.days) || 0));
  const total = covered + uncovered + drug + roomDiff;
  const eligibleBase = Math.max(0, covered + uncovered + drug - excluded);
  const isIn = v.visit === "in";
  const isInjury = v.cause === "injury";
  const kind = isInjury ? "injury" : isIn ? "diseaseIn" : "diseaseOut";

  const confirmFields: string[] = [];
  if (v.cause !== "injury" && v.cause !== "disease") confirmFields.push("cause");
  if (v.visit !== "in" && v.visit !== "out") confirmFields.push("visit");
  if (v.nhi !== "yes" && v.nhi !== "no" && v.nhi !== "auto") confirmFields.push("nhi");
  if (!profile) {
    return {
      kind,
      covTitle: "약관 미연결 — 예상 수령액 계산 보류",
      covShort: `약관 미연결 · ${isInjury ? "상해" : "질병"}${isIn ? "입원" : "통원"}`,
      total,
      eligibleBase,
      net: 0,
      deduct: total,
      items: [
        {
          key: "base",
          name: "약관 미연결 — 예상 수령액 계산 보류",
          desc: "증권에 연결된 약관이 없어 임의의 기본 약관을 적용하지 않았어요",
          val: eligibleBase,
          type: "plus",
          tag: "확인 필요",
          tone: "amber",
        },
      ],
      needsConfirm: false,
      confirmFields: [],
      needsTerms: true,
      rateMissing: [],
      clauseRef: "근거 · 약관 원문 확인 필요",
    };
  }
  if (confirmFields.length) {
    const labels = confirmFields.map((k) => VISIT_FIELD_LABEL[k]).join(" · ");
    return {
      kind,
      covTitle: "확인 필요",
      covShort: "판독값 확인 필요",
      total,
      eligibleBase,
      net: null,
      deduct: null,
      items: [
        {
          key: "base",
          name: "판독값 확인 필요 — 예상 수령액 계산 보류",
          desc: "판독하지 못한 항목을 임의 기본값으로 덮지 않았어요",
          val: eligibleBase,
          type: "plus",
          tag: "확인 필요",
          tone: "amber",
        },
      ],
      needsConfirm: true,
      confirmFields,
      needsTerms: false,
      rateMissing: [],
      clauseRef: "근거 · 약관 원문 확인 필요",
    };
  }

  const L = profile.limits || {};
  const genLabel = profile.generationLabel || "내 약관";
  const covTitle = `${genLabel} 기준 · ${profile.productName || profile.insurer || "내 약관"}`;
  const covShort = `${genLabel} · ${isInjury ? "상해" : "질병"}${isIn ? "입원" : "통원"}`;
  const clauseRef = `근거 · ${limitEvidenceBasis(profile)} (약관 원문 확인)`;

  const dedKey =
    v.hosp === "upper" ? "tertiary" : v.hosp === "tertiary" ? "generalHospital" : v.hosp === "dental_clinic" || v.hosp === "oriental" ? "clinic" : "clinic";
  const dedu = isIn ? 0 : Math.max(0, Number((L.deductiblePerVisit || {})[dedKey]) || 0);
  const coveredRate = L.coveredReimbursementRate != null ? Number(L.coveredReimbursementRate) : null;
  const uncoveredRate = L.uncoveredReimbursementRate != null ? Number(L.uncoveredReimbursementRate) : null;
  const roomRate = L.roomDiffRate != null ? Number(L.roomDiffRate) : null;

  const exFromUncovered = Math.min(uncovered, excluded);
  const exFromCovered = Math.max(0, excluded - exFromUncovered);
  let covBase = Math.max(0, covered + drug - exFromCovered);
  let uncBase = Math.max(0, uncovered - exFromUncovered);
  if (dedu > 0) {
    const fromCov = Math.min(covBase, dedu);
    covBase -= fromCov;
    const rest = dedu - fromCov;
    if (rest > 0) uncBase = Math.max(0, uncBase - rest);
  }
  const rateMissing: string[] = [];
  if (covBase > 0 && coveredRate == null) rateMissing.push("급여 보상률");
  if (uncBase > 0 && uncoveredRate == null) rateMissing.push("비급여 보상률");
  if (isIn && roomDiff > 0 && roomRate == null) rateMissing.push("상급병실료 차액 보상률");
  if (rateMissing.length) {
    const labels = rateMissing.join(" · ");
    return {
      kind,
      covTitle: `${covShort} · 약관 원문 확인 필요`,
      covShort,
      total,
      eligibleBase,
      net: null,
      deduct: null,
      items: [
        { key: "base", name: `${covShort}에서 나와요`, desc: "입력한 급여 본인부담 + 비급여 + 처방 약제비", val: eligibleBase, type: "plus", tag: "대상액", tone: "green" },
        {
          key: "rateMissing",
          name: `${covShort} · 약관 원문 확인 필요 — ${labels} 미확인`,
          desc: "약관에서 보상률을 읽지 못해 100% 기본값으로 확정 계산하지 않아요",
          val: 0,
          type: "minus",
          tag: "약관 원문 확인 필요",
          tone: "amber",
        },
      ],
      needsConfirm: false,
      confirmFields: [],
      needsTerms: true,
      rateMissing,
      clauseRef,
    };
  }

  const covPay = Math.round(covBase * (coveredRate ?? 0));
  const uncPay = Math.round(uncBase * (uncoveredRate ?? 0));
  const roomPay = isIn ? Math.round(roomDiff * (roomRate ?? 0)) : 0;
  const gross = covPay + uncPay + roomPay;
  const cap = L.medicalAnnualLimit || null;
  const net = cap ? Math.min(cap, gross) : gross;
  const deduct = total - net;

  const items: ProfileCalcItem[] = [];
  items.push({
    key: "base",
    name: `${genLabel}에서 나와요`,
    desc: "입력한 급여 본인부담 + 비급여 + 처방 약제비",
    val: eligibleBase,
    type: "plus",
    tag: "대상액",
    tone: "green",
  });
  if (excluded > 0) {
    items.push({
      key: "excl",
      name: `${genLabel} · 약관상 제외 항목`,
      desc: "면책·제외 항목으로 입력한 금액",
      val: -excluded,
      type: "minus",
      tag: "제외",
      tone: "red",
    });
  }
  if (dedu > 0) {
    items.push({
      key: "visitDed",
      name: `${genLabel} · 통원 1일 공제 ${formatWon(dedu)}`,
      desc: `${HOSP_LABEL[v.hosp] || "해당 기관"} 기준 1일 자기부담금`,
      val: -dedu,
      type: "minus",
      tag: "공제",
      tone: "amber",
    });
  }
  if (covBase > 0 && (coveredRate ?? 0) < 1) {
    items.push({
      key: "covRate",
      name: `${genLabel} · 급여 ${Math.round((coveredRate ?? 0) * 100)}% 적용`,
      desc: `급여·처방 약제비 중 자기부담 ${Math.round((1 - (coveredRate ?? 0)) * 100)}%`,
      val: -Math.round(covBase * (1 - (coveredRate ?? 0))),
      type: "minus",
      tag: `${Math.round((coveredRate ?? 0) * 100)}% 지급`,
      tone: "amber",
    });
  }
  if (uncBase > 0 && (uncoveredRate ?? 0) < 1) {
    items.push({
      key: "uncRate",
      name: `${genLabel} · 비급여 ${Math.round((uncoveredRate ?? 0) * 100)}% 적용`,
      desc: `비급여 중 자기부담 ${Math.round((1 - (uncoveredRate ?? 0)) * 100)}%`,
      val: -Math.round(uncBase * (1 - (uncoveredRate ?? 0))),
      type: "minus",
      tag: `${Math.round((uncoveredRate ?? 0) * 100)}% 지급`,
      tone: "amber",
    });
  }
  if (roomDiff > 0 && roomRate != null) {
    items.push({
      key: "room",
      name: `${genLabel} · 상급병실료 차액 ${Math.round(roomRate * 100)}% 반영`,
      desc: "기준병실 차액 중 약관 보상률 적용",
      val: -Math.round(roomDiff * (1 - roomRate)),
      type: "minus",
      tag: `${Math.round(roomRate * 100)}% 인정`,
      tone: "amber",
    });
  }
  if (cap && gross > cap) {
    items.push({
      key: "cap",
      name: `${genLabel} · 약관 한도 ${formatMoneyKR(cap)} 초과`,
      desc: "약관에서 확인된 지급 한도",
      val: -(gross - cap),
      type: "minus",
      tag: "한도초과",
      tone: "amber",
    });
  }

  return {
    kind,
    covTitle,
    covShort,
    total,
    eligibleBase,
    net,
    deduct,
    items,
    needsConfirm: false,
    confirmFields: [],
    needsTerms: false,
    rateMissing: [],
    clauseRef,
  };
}

export function profileRuleChips(p: PolicyProfile | null | undefined): string[] {
  const L = (p && p.limits) || {};
  const verified = !!(p && p.termsVerified);
  const chips: string[] = [];
  if (L.outpatientDaysPerDisease) {
    chips.push(
      `질병 통원 ${L.outpatientDaysPerDisease}일 / ${L.outpatientWindowDays || 365}일 내` +
        (L.outpatientResetDays ? ` · ${L.outpatientResetDays}일 후 리셋` : "") +
        ` (${verified ? `기준: 발병일부터 ${L.outpatientWindowDays || 365}일` : "기준: 약관 원문 확인 필요"})`,
    );
  }
  if (L.outpatientCountPerYear) chips.push(`연간 통원 ${L.outpatientCountPerYear}회 한도`);
  if (L.inpatientDaysPerDisease) {
    chips.push(
      `질병 입원 ${L.inpatientDaysPerDisease}일` +
        (L.inpatientResetDays ? ` · ${L.inpatientResetDays}일 후 리셋` : "") +
        ` (${verified ? `기준: 최종 퇴원일부터 ${L.inpatientResetDays || 180}일` : "기준: 약관 원문 확인 필요"})`,
    );
  }
  if (L.injuryExpiryDays) chips.push(`상해 사고 ${L.injuryExpiryDays}일까지 (기준: 사고일부터 ${L.injuryExpiryDays}일)`);
  if (L.cumulativeMedicalReject) chips.push(`누적 의료비 ${formatMoneyKR(Number(L.cumulativeMedicalReject))} 갱신거절 (기준: ${limitEvidenceBasis(p)})`);
  if (L.cumulativeDailyReject) chips.push(`입원일당 ${formatMoneyKR(Number(L.cumulativeDailyReject))} 갱신거절 (기준: ${limitEvidenceBasis(p)})`);
  if (L.coveredReimbursementRate != null || L.uncoveredReimbursementRate != null) {
    chips.push(
      `급여 ${L.coveredReimbursementRate != null ? Math.round(Number(L.coveredReimbursementRate) * 100) + "%" : "약관 원문 확인 필요"} · 비급여 ${
        L.uncoveredReimbursementRate != null ? Math.round(Number(L.uncoveredReimbursementRate) * 100) + "%" : "약관 원문 확인 필요"
      }`,
    );
  }
  const d = L.deductiblePerVisit || {};
  if (d.clinic || d.hospital || d.generalHospital || d.tertiary) {
    const parts: string[] = [];
    if (d.clinic) parts.push("의원 " + formatMoneyKR(Number(d.clinic)));
    if (d.hospital) parts.push("병원 " + formatMoneyKR(Number(d.hospital)));
    if (d.generalHospital) parts.push("종합 " + formatMoneyKR(Number(d.generalHospital)));
    if (d.tertiary) parts.push("상급 " + formatMoneyKR(Number(d.tertiary)));
    chips.push("통원 공제 " + parts.join(" · "));
  }
  if (Array.isArray(L.nonCoveredSurchargeTiers) && L.nonCoveredSurchargeTiers.length) {
    chips.push("비급여 할증 구간 " + L.nonCoveredSurchargeTiers.map((n) => formatMoneyKR(Number(n))).join(" / "));
  }
  if (Array.isArray(L.specialNonCovered) && L.specialNonCovered.length) {
    chips.push("특약: " + L.specialNonCovered.map((s) => String((s && s.name) || "")).join("·"));
  }
  return chips;
}

/* ── 누적 한도 게이지 3분기 (명시 / 없음 / 미확인) ── */
export interface LimitGauge {
  kind: "medical" | "daily";
  state: LimitState;
  total: number;
  cap: number | null;
  pct: number | null;
  remaining: number | null;
  basis: string;
  note: string;
  headline: string;
}

export interface LimitLike {
  source?: string;
  productName?: string;
  insurer?: string;
  termsVerified?: boolean;
  limitBasis?: string;
  limits?: {
    cumulativeMedicalReject?: number | "none" | null;
    cumulativeDailyReject?: number | "none" | null;
  };
}

export function buildLimitGauges(profile: LimitLike | null | undefined, gaugeMedical: number, gaugeDaily: number): { medical: LimitGauge; daily: LimitGauge } {
  const L = (profile && profile.limits) || {};
  const basis = limitEvidenceBasis(profile || {});
  const medState = aggregateLimitState(profile || undefined, L.cumulativeMedicalReject);
  const dayState = aggregateLimitState(profile || undefined, L.cumulativeDailyReject);
  const medCap = medState === "stated" ? Number(L.cumulativeMedicalReject) || null : null;
  const dayCap = dayState === "stated" ? Number(L.cumulativeDailyReject) || null : null;

  const build = (kind: "medical" | "daily", state: LimitState, total: number, cap: number | null): LimitGauge => {
    const label = kind === "medical" ? "실손" : "입원일당";
    if (state === "stated" && cap && cap > 0) {
      const pct = Math.min(100, (total / cap) * 100);
      return {
        kind,
        state,
        total,
        cap,
        pct,
        remaining: Math.max(0, cap - total),
        basis,
        note: "",
        headline: `${label} 누적 한도 기준액(${basis}) ${formatWon(total)} / ${formatMoneyKR(cap)} · ${pct.toFixed(2)}% · 잔여 ${formatWon(Math.max(0, cap - total))}`,
      };
    }
    const note = aggregateLimitNote(state);
    return {
      kind,
      state,
      total,
      cap: null,
      pct: null,
      remaining: null,
      basis,
      note,
      headline: `${label} 누적 지급 합계 ${formatWon(total)} · ${note}`,
    };
  };

  return {
    medical: build("medical", medState, gaugeMedical, medCap),
    daily: build("daily", dayState, gaugeDaily, dayCap),
  };
}

/** 가상 샘플 증권(누적 한도 3분기 메타) → LimitLike (게이지 계산용) */
export interface SampleLimitSource {
  productName?: string;
  insurer?: { displayName?: string; brandName?: string };
  termsVerified?: boolean;
  cumulativeLimit?: { state: "stated" | "none" | "unknown"; medical?: number | null; daily?: number | null; basis?: string };
}
export function sampleLimitLike(policy: SampleLimitSource | null | undefined): LimitLike {
  const c = policy && policy.cumulativeLimit;
  if (!c) {
    return {
      source: "sample",
      productName: policy?.productName,
      insurer: policy?.insurer?.displayName || policy?.insurer?.brandName,
      termsVerified: policy?.termsVerified,
    };
  }
  return {
    source: "sample",
    productName: policy?.productName,
    insurer: policy?.insurer?.displayName || policy?.insurer?.brandName,
    termsVerified: policy?.termsVerified,
    limitBasis: c.basis,
    limits: {
      cumulativeMedicalReject: c.state === "stated" ? c.medical ?? null : c.state === "none" ? "none" : null,
      cumulativeDailyReject: c.state === "stated" ? c.daily ?? null : c.state === "none" ? "none" : null,
    },
  };
}
