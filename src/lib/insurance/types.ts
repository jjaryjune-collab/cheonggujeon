// 청구전 — 가상 샘플 데이터 타입.
// 모든 정책·영수증·지급내역서 샘플은 가상 데이터다(isFictional: true). 실제 약관·상품·고객 데이터가 아니다.

export type VisitType = "outpatient" | "inpatient";

export type PayoutType = "indemnity" | "fixed";

export interface PolicyTerm {
  id: string;
  name: string;
  shortName: string;
  clause: string;
  category: string;
  lineKey: "selfPay" | "nonCovered" | "prescription" | "inpatientDaily" | "fixedVisit";
  /** 기본은 실손(indemnity). 정액(fixed)이면 진료비와 무관하게 fixedAmount 를 지급한다. */
  payoutType?: PayoutType;
  /** 정액형 담보의 1회 정액 지급액 */
  fixedAmount?: number;
  perVisitLimit?: number;
  perDayLimit?: number;
  annualLimit: number;
  copayRate: number;
  accepted: boolean;
  clauseText: string;
}

export interface PolicyGap {
  name: string;
  note: string;
}

/**
 * 누적 갱신거절 한도 3분기 상태(가상 샘플 메타).
 *  · stated  : 이 증권의 가상 약관 원문에 누적 한도 금액이 명시됨 → 게이지·잔여·근거 표시
 *  · none    : 약관 원문 대조 완료 · 그런 누적 한도 규정 없음 → 「누적 한도 규정 없음(약관 기준)」 + 누적 지급 합계만
 *  · unknown : 약관·증권 원문 미확인(약관 미연결) → 「누적 한도 미확인 — 약관·증권 원문 확인 필요」 + 누적 지급 합계만
 */
export interface PolicyCumulativeLimit {
  state: "stated" | "none" | "unknown";
  /** stated 일 때만: 누적 의료비(실손) 한도 금액 */
  medical?: number | null;
  /** stated 일 때만: 누적 입원일당 한도 금액 */
  daily?: number | null;
  /** 게이지 옆에 병기할 근거 */
  basis?: string;
}

export interface Policy {
  sampleId: string;
  isFictional: boolean;
  /** 100% 익명 가상 샘플(이름·병원·진료과·의사·날짜·질환명 없음) */
  anonymous?: boolean;
  label: string;
  insurer: {
    brandName: string;
    displayName: string;
    genrankEntitySlug: string;
  };
  productName: string;
  policyNumber: string;
  enrolledAt: string;
  generation: string;
  summary: string;
  /** 이 증권에 연결된 기본 질병·진료 샘플 ID (없으면 기본 급성 기관지염) */
  defaultDiseaseId?: string;
  /** 세부 항목까지 있는 영수증 샘플 ID (S-04 익명 시나리오) */
  receiptSampleId?: string;
  statementSampleId: string;
  /** 약관 원문 대조 여부(가상 샘플 메타) */
  termsVerified?: boolean;
  /** 누적 갱신거절 한도 3분기 상태 */
  cumulativeLimit?: PolicyCumulativeLimit;
  terms: PolicyTerm[];
  gaps: PolicyGap[];
  usedThisYear: Record<string, number>;
}

export interface Disease {
  id: string;
  name: string;
  code: string;
  visitType: VisitType;
  days: number;
  amounts: {
    selfPay: number;
    nonCovered: number;
    prescription: number;
  };
  /** 특정 샘플 증권 전용 질병 샘플이면 그 증권 ID (예: S-04 익명 외래 진료 샘플) */
  policySampleId?: string;
}

export interface StatementSample {
  sampleId: string;
  isFictional: boolean;
  policySampleId: string;
  format: string;
  rawText: string;
  paidLines: { termId: string; label: string; amount: number }[];
  paidTotal: number;
}

export interface ReceiptSample {
  sampleId: string;
  isFictional: boolean;
  visitDate: string;
  visitType: VisitType;
  disease: { name: string; code: string; note: string };
  policySampleId: string;
  lines: { id: string; termId: string; label: string; amount: number }[];
  paidTotal: number;
  expectedResult: {
    lines: { termId: string; gross: number; deduct: number; expected: number }[];
    deductTotal: number;
    expectedTotal: number;
  };
}

/** 세부 항목(영수증 본인부담 기준)까지 있는 익명 영수증 샘플. 날짜·병원·진료과·의사 정보가 없다. */
export interface ItemizedReceiptSample {
  sampleId: string;
  isFictional: boolean;
  anonymous?: boolean;
  policySampleId: string;
  label: string;
  visitType: VisitType;
  /** 진료비 총액 = 공단부담 + 환자부담 */
  totalBilled: number;
  publicShare: number;
  patientPaid: number;
  lines: { id: string; label: string; amount: number; termId: string }[];
  /** 담보별 합계 (차감 항목 포함) */
  totals: { selfPay: number; nonCovered: number };
  note: string;
}
