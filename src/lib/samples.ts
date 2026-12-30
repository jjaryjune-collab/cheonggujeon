import rawS01 from "@/data/samples/policies/s01.json";
import rawS02 from "@/data/samples/policies/s02.json";
import rawS03 from "@/data/samples/policies/s03.json";
import rawS04 from "@/data/samples/policies/s04.json";
import rawDiseases from "@/data/samples/diseases.json";
import rawP01 from "@/data/samples/statements/p01.json";
import rawP02 from "@/data/samples/statements/p02.json";
import rawP03 from "@/data/samples/statements/p03.json";
import rawP04 from "@/data/samples/statements/p04.json";
import rawR01 from "@/data/samples/receipts/r01.json";
import rawR04 from "@/data/samples/receipts/r04.json";
import type { CalcInputs } from "./insurance/engine";
import type { Disease, ItemizedReceiptSample, Policy, ReceiptSample, StatementSample } from "./insurance/types";

export const POLICIES: Policy[] = [rawS01, rawS02, rawS03, rawS04] as Policy[];
export const DISEASES: Disease[] = rawDiseases as Disease[];
export const STATEMENTS: StatementSample[] = [rawP01, rawP02, rawP03, rawP04] as StatementSample[];
export const RECEIPT_SAMPLES: ReceiptSample[] = [rawR01] as ReceiptSample[];
export const ITEMIZED_RECEIPTS: ItemizedReceiptSample[] = [rawR04] as ItemizedReceiptSample[];

export const DEFAULT_SAMPLE_ID = "S-01";
export const DEFAULT_DISEASE_ID = "bronchitis";

export function getPolicy(sampleId: string | null | undefined): Policy {
  return POLICIES.find((policy) => policy.sampleId === sampleId) ?? POLICIES[0];
}

/** GenRank 브랜드와 연결된 증권만 고른다(익명 샘플 S-04 는 브랜드가 없어 제외). */
export function getRankingPolicy(sampleId: string | null | undefined): Policy {
  const policy = getPolicy(sampleId);
  return policy.insurer.genrankEntitySlug ? policy : POLICIES[0];
}

export function getDisease(diseaseId: string | null | undefined): Disease {
  return DISEASES.find((disease) => disease.id === diseaseId) ?? DISEASES[0];
}

/** 증권 하나에서 고를 수 있는 질병·진료 샘플 목록. 증권 전용 질병(예: S-04 익명 외래)이 있으면 그것만, 없으면 공용 질병 5종을 준다. */
export function getDiseasesForPolicy(policy: Policy, diseases: Disease[] = DISEASES): Disease[] {
  const own = diseases.filter((disease) => disease.policySampleId === policy.sampleId);
  if (own.length > 0) return own;
  return diseases.filter((disease) => !disease.policySampleId);
}

export function getDefaultDiseaseForPolicy(policy: Policy, diseases: Disease[] = DISEASES): Disease {
  const list = getDiseasesForPolicy(policy, diseases);
  const wanted = policy.defaultDiseaseId ?? DEFAULT_DISEASE_ID;
  return list.find((disease) => disease.id === wanted) ?? list[0] ?? diseases[0];
}

export function getStatementForPolicy(policy: Policy): StatementSample {
  return STATEMENTS.find((statement) => statement.sampleId === policy.statementSampleId) ?? STATEMENTS[0];
}

/** 세부 항목 영수증 샘플(S-04 익명 시나리오). 없으면 null */
export function getReceiptSampleForPolicy(policy: Policy): ItemizedReceiptSample | null {
  if (!policy.receiptSampleId) return null;
  return ITEMIZED_RECEIPTS.find((receipt) => receipt.sampleId === policy.receiptSampleId) ?? null;
}

/** 가상 증권의 보험사(GenRank 브랜드)에 연결된 샘플 증권 ID */
export function getSampleIdForBrand(brandSlug: string): string | null {
  const policy = POLICIES.find((p) => p.insurer.genrankEntitySlug === brandSlug);
  return policy ? policy.sampleId : null;
}

/** 셀렉트 옵션 라벨 — 390px 폭에서도 잘리지 않도록 샘플 ID와 증권 이름만 짧게 적는다. */
export function policySelectLabel(policy: Policy): string {
  return `${policy.sampleId} · ${policy.insurer.displayName}`;
}

/** 질병 선택 시 채워지는 기본 입력값 */
export function buildInputsForDisease(disease: Disease): CalcInputs {
  return {
    visitType: disease.visitType,
    days: disease.days,
    selfPay: disease.amounts.selfPay,
    nonCovered: disease.amounts.nonCovered,
    prescription: disease.amounts.prescription,
    diseaseName: disease.name,
    diseaseCode: disease.code,
  };
}

/** 증권별 기본 질병 샘플로 채운 입력값 */
export function buildDefaultInputsForPolicy(policy: Policy): CalcInputs {
  return buildInputsForDisease(getDefaultDiseaseForPolicy(policy));
}

/** 첫 화면·비교 화면에서 쓰는 기본 시나리오: 급성 기관지염(통원) 샘플 값 */
export function defaultInputs(): CalcInputs {
  return buildInputsForDisease(getDisease(DEFAULT_DISEASE_ID));
}
