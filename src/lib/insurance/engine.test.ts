import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeCoverage,
  buildGapScenario,
  calculateExpected,
  visitTypeLabel,
  verifyPayment,
} from "./engine";
import { parsePaymentStatement } from "./parser";
import { formatSignedWon, formatWon, parseInputAmount } from "./format";
import { DISEASES, buildInputsForDisease, buildDefaultInputsForPolicy, getDisease, getDiseasesForPolicy, getPolicy, getReceiptSampleForPolicy, getStatementForPolicy, POLICIES } from "../samples";
import type { ParsedStatement } from "./engine";
import type { Policy } from "./types";

const defaultStmt = (): ParsedStatement => ({
  insurer: "KB손보(가상)",
  claimDate: "2026-12-22",
  paidDate: "2026-12-24",
  lines: [
    { label: "질병통원(외래)", amount: 13600 },
    { label: "질병통원(비급여)", amount: 23100 },
  ],
  declaredTotal: 36700,
});

test("S-01 기본 통원 샘플: 예상 43,100원, 공제 14,900원", () => {
  const policy = getPolicy("S-01");
  const calc = calculateExpected(policy, buildInputsForDisease(getDisease("bronchitis")));
  assert.equal(calc.billedTotal, 58000);
  assert.equal(calc.deductTotal, 14900);
  assert.equal(calc.expectedTotal, 43100);
  assert.deepEqual(
    calc.lines.map((line) => [line.termId, line.expected]),
    [
      ["T1", 13600],
      ["T2", 23100],
      ["T3", 6400],
    ],
  );
});

test("r01 영수증 샘플의 expectedResult 와 엔진 결과가 같다", () => {
  const policy = getPolicy("S-01");
  const calc = calculateExpected(policy, buildInputsForDisease(getDisease("bronchitis")));
  const expected = [
    { termId: "T1", gross: 17000, deduct: 3400, expected: 13600 },
    { termId: "T2", gross: 33000, deduct: 9900, expected: 23100 },
    { termId: "T3", gross: 8000, deduct: 1600, expected: 6400 },
  ];
  assert.deepEqual(
    calc.lines.map((line) => ({ termId: line.termId, gross: line.gross, deduct: line.deduct, expected: line.expected })),
    expected,
  );
});

test("증권을 바꾸면 결과가 달라진다 (S-02 38,400원 · S-03 45,550원)", () => {
  const inputs = buildInputsForDisease(getDisease("bronchitis"));
  const s02 = calculateExpected(getPolicy("S-02"), inputs);
  const s03 = calculateExpected(getPolicy("S-03"), inputs);
  assert.equal(s02.expectedTotal, 38400);
  assert.equal(s03.expectedTotal, 45550);
  assert.deepEqual(
    s02.lines.map((line) => [line.termId, line.expected]),
    [
      ["T1", 13600],
      ["T2", 19800],
      ["T3", 5000],
    ],
  );
});

test("질병을 바꾸면 결과가 달라진다", () => {
  const policy = getPolicy("S-01");
  const bronchitis = calculateExpected(policy, buildInputsForDisease(getDisease("bronchitis")));
  const gastritis = calculateExpected(policy, buildInputsForDisease(getDisease("gastritis")));
  const ankle = calculateExpected(policy, buildInputsForDisease(getDisease("ankle")));
  assert.notEqual(bronchitis.expectedTotal, gastritis.expectedTotal);
  assert.notEqual(gastritis.expectedTotal, ankle.expectedTotal);
  assert.equal(gastritis.expectedTotal, 17600 + 10500 + 9600);
  assert.equal(ankle.expectedTotal, 15200 + 30000 + 4800);
});

test("입원(폐렴 4일)은 질병입원 담보에 1일 한도 × 일수를 적용한다", () => {
  const policy = getPolicy("S-01");
  const calc = calculateExpected(policy, buildInputsForDisease(getDisease("pneumonia")));
  // T4: 60,000 × 4 = 240,000 → 공제 48,000 → 192,000 (1일 한도 50,000 × 4 = 200,000 이하)
  // T2: 50,000 → 공제 15,000 → 35,000 → 1회 한도 30,000
  // T3: 15,000 → 공제 3,000 → 12,000 → 1회 한도 10,000
  assert.equal(calc.billedTotal, 305000);
  assert.deepEqual(
    calc.lines.map((line) => [line.termId, line.expected]),
    [
      ["T4", 192000],
      ["T2", 30000],
      ["T3", 10000],
    ],
  );
  assert.equal(calc.expectedTotal, 232000);
  assert.equal(visitTypeLabel(calc.visitType), "입원");
});

test("1회 한도와 연간 잔여 한도로 잘린다", () => {
  const policy = getPolicy("S-01");
  const capped = calculateExpected(policy, {
    visitType: "outpatient",
    days: 1,
    selfPay: 50000, // 80% = 40,000 → 1회 한도 20,000
    nonCovered: 100000, // 70% = 70,000 → 1회 한도 30,000
    prescription: 0,
  });
  assert.equal(capped.lines[0].expected, 20000);
  assert.equal(capped.lines[0].cappedBy, "visit_limit");
  assert.equal(capped.lines[1].expected, 30000);

  const nearlyUsed: Policy = {
    ...policy,
    usedThisYear: { ...policy.usedThisYear, T1: 2_999_000 },
  };
  const annualCapped = calculateExpected(nearlyUsed, {
    visitType: "outpatient",
    days: 1,
    selfPay: 17000,
    nonCovered: 0,
    prescription: 0,
  });
  assert.equal(annualCapped.lines[0].expected, 1000);
  assert.equal(annualCapped.lines[0].cappedBy, "annual_limit");
});

test("금액이 0이면 담보 행이 생기지 않는다", () => {
  const calc = calculateExpected(getPolicy("S-01"), {
    visitType: "outpatient",
    days: 1,
    selfPay: 0,
    nonCovered: 0,
    prescription: 0,
  });
  assert.equal(calc.lines.length, 0);
  assert.equal(calc.expectedTotal, 0);
});

test("P-01 대조: 예상 43,100 → 실지급 36,700, 차액 −6,400, 처방조제 누락", () => {
  const policy = getPolicy("S-01");
  const calc = calculateExpected(policy, buildInputsForDisease(getDisease("bronchitis")));
  const result = verifyPayment(calc, defaultStmt(), policy);
  assert.equal(result.status, "diff");
  assert.equal(result.expectedTotal, 43100);
  assert.equal(result.paidTotal, 36700);
  assert.equal(result.diff, -6400);
  const t3 = result.lines.find((line) => line.termId === "T3");
  assert.equal(t3?.status, "missing");
  assert.equal(t3?.reason, "지급내역서에 없음");
  assert.equal(result.headline, "예상 43,100원 → 실지급 36,700원 · 차액 −6,400원 · 처방조제 누락");
  assert.equal(
    result.reclaimText,
    "안녕하세요. 2026-12-22 통원 청구 건(가상 샘플)에서 가상약관 제4조 처방조제 6,400원이 지급내역서에 없어 재청구 문의드립니다.",
  );
});

test("P-02 대조: 현대해상 샘플은 비급여가 1,800원 과소 지급", () => {
  const policy = getPolicy("S-02");
  const calc = calculateExpected(policy, buildInputsForDisease(getDisease("bronchitis")));
  const sample = getStatementForPolicy(policy);
  const parsed = parsePaymentStatement(sample.rawText);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const result = verifyPayment(calc, parsed.statement, policy);
  assert.equal(result.expectedTotal, 38400);
  assert.equal(result.paidTotal, 36600);
  assert.equal(result.diff, -1800);
  const t2 = result.lines.find((line) => line.termId === "T2");
  assert.equal(t2?.status, "short");
  assert.match(result.headline, /질병통원\(비급여\) 과소/);
  assert.match(result.reclaimText ?? "", /가상약관 제3조 2항 질병통원\(비급여\) 1,800원/);
});

test("P-03 대조: 삼성화재 샘플은 예상과 지급이 일치한다", () => {
  const policy = getPolicy("S-03");
  const calc = calculateExpected(policy, buildInputsForDisease(getDisease("bronchitis")));
  const parsed = parsePaymentStatement(getStatementForPolicy(policy).rawText);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const result = verifyPayment(calc, parsed.statement, policy);
  assert.equal(result.diff, 0);
  assert.equal(result.status, "match");
  assert.ok(result.lines.every((line) => line.status === "match"));
  assert.equal(result.reclaimText, null);
});

test("대조: 알 수 없는 항목과 합계 표기 불일치를 알려 준다", () => {
  const policy = getPolicy("S-01");
  const calc = calculateExpected(policy, buildInputsForDisease(getDisease("bronchitis")));
  const parsed: ParsedStatement = {
    insurer: null,
    claimDate: null,
    paidDate: null,
    lines: [
      { label: "질병통원(외래)", amount: 13600 },
      { label: "처방조제", amount: 6400 },
      { label: "영양제", amount: 5000 },
    ],
    declaredTotal: 20000,
  };
  const result = verifyPayment(calc, parsed, policy);
  assert.equal(result.unknownLines.length, 1);
  assert.equal(result.paidTotal, 20000);
  assert.equal(result.lineSum, 25000);
  assert.equal(result.declaredTotalMismatch, true);
  assert.match(result.detail, /영양제/);
  assert.match(result.detail, /합계/);
});

test("보장분석: 남은 한도와 빈틈 담보", () => {
  const coverage = analyzeCoverage(getPolicy("S-01"));
  assert.equal(coverage.rows.length, 4);
  assert.equal(coverage.gaps.length, 2);
  const t1 = coverage.rows.find((row) => row.termId === "T1");
  assert.equal(t1?.annualLimit, 3_000_000);
  assert.equal(t1?.usedThisYear, 13600);
  assert.equal(t1?.remainingAnnual, 2_986_400);
  const scenario = buildGapScenario(getPolicy("S-01"));
  assert.equal(scenario.days, 3);
  assert.ok(scenario.calc.expectedTotal > 0);
  assert.ok(scenario.gapRows.every((gap) => gap.pay === 0));
  assert.equal(scenario.inputs.length, 3);
});

test("3일 입원 시나리오 입력: 급여 본인부담만 1일 × 3일, 비급여·처방조제는 3일 합계", () => {
  const scenario = buildGapScenario(getPolicy("S-01"));
  assert.deepEqual(
    scenario.inputs.map((input) => [input.key, input.label, input.basis, input.perDayAmount, input.totalAmount, input.basisText]),
    [
      ["selfPay", "급여 본인부담", "per_day", 60000, 180000, "1일 60,000원 × 3일"],
      ["nonCovered", "비급여", "period_total", null, 50000, "3일 합계"],
      ["prescription", "처방조제", "period_total", null, 15000, "3일 합계"],
    ],
  );
  // S-01 은 질병입원·비급여·처방조제 담보가 모두 있어 3항목 모두 계산에 반영된다.
  assert.ok(scenario.inputs.every((input) => input.included));
  assert.deepEqual(
    scenario.inputs.map((input) => [input.termId, input.gross, input.deduct, input.afterCopay, input.expected, input.cappedBy]),
    [
      ["T4", 180000, 36000, 144000, 144000, null],
      ["T2", 50000, 15000, 35000, 30000, "visit_limit"],
      ["T3", 15000, 3000, 12000, 10000, "visit_limit"],
    ],
  );
  assert.equal(scenario.calc.expectedTotal, 184000);
  // 입력별 expected 합 = 시나리오 합계 (1:1)
  assert.equal(scenario.inputs.reduce((sum, input) => sum + input.expected, 0), scenario.calc.expectedTotal);
  assert.equal(
    scenario.inputs[0].formula,
    "180,000원 − 공제 20% (36,000원) = 144,000원 · 1일 한도 50,000원 × 3일 = 150,000원 이내",
  );
  assert.match(scenario.inputs[1].formula ?? "", /1회 한도 30,000원으로 제한 → 30,000원/);
  assert.match(scenario.inputs[0].reason, /가상약관 제2조 질병입원 담보에 반영/);
});

test("S-04 3일 입원 시나리오: 급여 본인부담·처방조제는 제외(0원), 실손(비급여)만 35,000원", () => {
  const policy = getPolicy("S-04");
  const scenario = buildGapScenario(policy);
  assert.equal(scenario.days, 3);
  assert.equal(scenario.calc.expectedTotal, 35000);
  assert.deepEqual(
    scenario.calc.lines.map((line) => [line.termId, line.gross, line.deduct, line.afterCopay, line.expected]),
    [["T2", 50000, 15000, 35000, 35000]],
  );
  assert.deepEqual(
    scenario.inputs.map((input) => [input.key, input.basis, input.totalAmount, input.included, input.termId, input.expected]),
    [
      ["selfPay", "per_day", 180000, false, null, 0],
      ["nonCovered", "period_total", 50000, true, "T2", 35000],
      ["prescription", "period_total", 15000, false, null, 0],
    ],
  );
  // 제외 사유가 실제 담보 구성과 1:1 — S-04 에는 질병입원 담보도 처방조제 담보도 없다.
  assert.match(scenario.inputs[0].reason, /질병입원 담보가 없어 계산에서 제외\(0원\)/);
  assert.match(scenario.inputs[0].reason, /실손\(급여 본인부담\) 담보는 통원\(외래\) 진료에만 반영/);
  assert.match(scenario.inputs[2].reason, /처방조제 담보가 없어 계산에서 제외\(0원\)/);
  assert.match(scenario.inputs[2].reason, /정액\(통원 1회당\) 담보는 통원\(외래\) 1회당 정액 지급이라 입원에는 반영되지 않습니다/);
  assert.equal(scenario.inputs[1].formula, "50,000원 − 공제 30% (15,000원) = 35,000원 · 1회 한도 50,000원 이내");
  // 포함된 입력의 expected 합 = 시나리오 합계
  assert.equal(
    scenario.inputs.filter((input) => input.included).reduce((sum, input) => sum + input.expected, 0),
    scenario.calc.expectedTotal,
  );
});

test("모든 샘플 증권의 3일 입원 시나리오: 입력별 expected 합 = calc.expectedTotal, 담보 행 1:1", () => {
  assert.deepEqual(
    POLICIES.map((policy) => [policy.sampleId, buildGapScenario(policy).calc.expectedTotal]),
    [
      ["S-01", 184000],
      ["S-02", 115000],
      ["S-03", 195000],
      ["S-04", 35000],
    ],
  );
  for (const policy of POLICIES) {
    const scenario = buildGapScenario(policy);
    assert.equal(scenario.inputs.length, 3);
    assert.equal(scenario.inputs.reduce((sum, input) => sum + input.expected, 0), scenario.calc.expectedTotal);
    assert.deepEqual(
      scenario.inputs.filter((input) => input.included).map((input) => input.termId),
      scenario.calc.lines.map((line) => line.termId),
    );
    for (const input of scenario.inputs) {
      if (input.basis === "per_day") assert.equal(input.totalAmount, (input.perDayAmount ?? 0) * scenario.days);
      if (input.basis === "period_total") assert.equal(input.perDayAmount, null);
    }
  }
});

test("샘플 증권 4종과 지급내역서 샘플이 서로 연결돼 있다", () => {
  assert.equal(POLICIES.length, 4);
  for (const policy of POLICIES) {
    assert.equal(policy.isFictional, true);
    assert.ok(policy.sampleId.startsWith("S-"));
    assert.ok(policy.policyNumber.startsWith("SAMPLE-"));
    const statement = getStatementForPolicy(policy);
    assert.equal(statement.policySampleId, policy.sampleId);
    const parsed = parsePaymentStatement(statement.rawText);
    assert.equal(parsed.ok, true);
  }
  assert.ok(DISEASES.length >= 5);
});

test("금액 서식: 원 단위·부호·입력 파싱", () => {
  assert.equal(formatWon(43100), "43,100원");
  assert.equal(formatSignedWon(-6400), "−6,400원");
  assert.equal(formatSignedWon(2000), "+2,000원");
  assert.equal(formatSignedWon(0), "0원");
  assert.equal(parseInputAmount("17,000"), 17000);
  assert.equal(parseInputAmount(" 8000원 "), 8000);
  assert.equal(parseInputAmount("abc"), null);
  assert.equal(parseInputAmount(""), null);
});

// ---------------------------------------------------------------------------
// S-04 익명 실금액 시나리오 (영상 촬영·테스트용, 100% 익명 가상 샘플)
// ---------------------------------------------------------------------------

test("S-04 영수증 R-04: 총액·공단부담·환자부담과 세부 6항목 합계가 0원 오차로 맞는다", () => {
  const policy = getPolicy("S-04");
  const receipt = getReceiptSampleForPolicy(policy);
  assert.ok(receipt);
  if (!receipt) return;
  assert.equal(receipt.sampleId, "R-04");
  assert.equal(receipt.isFictional, true);
  assert.equal(receipt.anonymous, true);
  assert.equal(receipt.visitType, "outpatient");
  assert.equal(receipt.totalBilled, 427665);
  assert.equal(receipt.publicShare, 197445);
  assert.equal(receipt.patientPaid, 230220);
  assert.equal(receipt.publicShare + receipt.patientPaid, receipt.totalBilled);

  // 세부 6항목: 진찰료·검사료·영상진단료·CT진단료·선별급여·끝수처리
  assert.deepEqual(
    receipt.lines.map((line) => [line.label, line.amount]),
    [
      ["진찰료", 11950],
      ["검사료", 154143],
      ["영상진단료", 6475],
      ["CT진단료", 13810],
      ["선별급여", 43928],
      ["끝수처리", -86],
    ],
  );
  const lineSum = receipt.lines.reduce((sum, line) => sum + line.amount, 0);
  assert.equal(lineSum, 230220);
  assert.equal(lineSum, receipt.patientPaid);
  assert.equal(lineSum, receipt.totalBilled - receipt.publicShare);

  // 담보별 합계: 실손 급여 = 진찰료+검사료+영상진단료+끝수처리, 실손 비급여 = CT진단료+선별급여
  const selfPaySum = receipt.lines.filter((line) => line.termId === "T1").reduce((sum, line) => sum + line.amount, 0);
  const nonCoveredSum = receipt.lines.filter((line) => line.termId === "T2").reduce((sum, line) => sum + line.amount, 0);
  assert.equal(selfPaySum, 172482);
  assert.equal(nonCoveredSum, 57738);
  assert.deepEqual(receipt.totals, { selfPay: selfPaySum, nonCovered: nonCoveredSum });
  assert.equal(selfPaySum + nonCoveredSum, receipt.patientPaid);

  // S-04 전용 질병 샘플의 입력 금액과 영수증 합계가 같다
  const anonDisease = getDisease("anon-outpatient");
  assert.equal(anonDisease.name, "익명 외래 진료 샘플");
  assert.equal(anonDisease.visitType, "outpatient");
  assert.equal(anonDisease.amounts.selfPay, 172482);
  assert.equal(anonDisease.amounts.nonCovered, 57738);
  assert.equal(anonDisease.amounts.prescription, 0);
  assert.equal(anonDisease.amounts.selfPay + anonDisease.amounts.nonCovered, 230220);

  // 익명: 날짜·질환명이 없다
  assert.equal(JSON.stringify(receipt).match(/\d{4}-\d{2}-\d{2}/), null);
  assert.equal(anonDisease.code, "가상");
  assert.equal(receipt.note, "가상 샘플 · 실제 보험금 계산 아님");
});

test("S-04 계산: 실손 급여 137,986 · 실손 비급여 40,417 · 정액 30,000 = 예상 208,403원", () => {
  const policy = getPolicy("S-04");
  assert.equal(policy.isFictional, true);
  assert.equal(policy.anonymous, true);
  assert.equal(policy.insurer.genrankEntitySlug, "");
  assert.equal(policy.enrolledAt, "미기재");
  assert.equal(JSON.stringify(policy).match(/\d{4}-\d{2}-\d{2}/), null);

  const calc = calculateExpected(policy, buildDefaultInputsForPolicy(policy));
  assert.equal(calc.visitType, "outpatient");
  assert.equal(calc.diseaseName, "익명 외래 진료 샘플");
  assert.equal(calc.billedTotal, 230220); // 영수증 결제액 = 환자부담(납부)
  assert.equal(calc.deductTotal, 34496 + 17321); // 20% 공제 + 30% 공제
  assert.equal(calc.expectedTotal, 137986 + 40417 + 30000);
  assert.equal(calc.expectedTotal, 208403);
  assert.deepEqual(
    calc.lines.map((line) => [line.termId, line.name, line.gross, line.deduct, line.expected]),
    [
      ["T1", "실손(급여 본인부담)", 172482, 34496, 137986],
      ["T2", "실손(비급여)", 57738, 17321, 40417],
      ["T3", "정액(통원 1회당)", 0, 0, 30000],
    ],
  );
});

test("S-04 정액 담보: 진료가 없거나 입원이면 정액을 지급하지 않는다", () => {
  const policy = getPolicy("S-04");
  const empty = calculateExpected(policy, { visitType: "outpatient", days: 1, selfPay: 0, nonCovered: 0, prescription: 0 });
  assert.equal(empty.lines.length, 0);
  assert.equal(empty.expectedTotal, 0);

  const inpatient = calculateExpected(policy, {
    visitType: "inpatient",
    days: 3,
    selfPay: 60000,
    nonCovered: 50000,
    prescription: 0,
  });
  assert.ok(inpatient.lines.every((line) => line.termId !== "T3"));
  assert.equal(inpatient.lines.length, 1); // 입원일당 담보가 없어 실손(비급여)만 남는다
  assert.equal(inpatient.lines[0].termId, "T2");
  assert.equal(inpatient.lines[0].expected, 35000);
});

test("P-04 대조: 예상 208,403 → 실지급 167,986, 차액 −40,417, 실손 비급여 과소·정액 누락", () => {
  const policy = getPolicy("S-04");
  const calc = calculateExpected(policy, buildDefaultInputsForPolicy(policy));
  const sample = getStatementForPolicy(policy);
  assert.equal(sample.sampleId, "P-04");
  assert.equal(JSON.stringify(sample).match(/\d{4}-\d{2}-\d{2}/), null); // 날짜 없음
  const parsed = parsePaymentStatement(sample.rawText);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.statement.insurer, "익명 가상 증권(가상)");
  assert.equal(parsed.statement.claimDate, null);
  assert.equal(parsed.statement.declaredTotal, 167986);

  const result = verifyPayment(calc, parsed.statement, policy);
  assert.equal(result.status, "diff");
  assert.equal(result.expectedTotal, 208403);
  assert.equal(result.paidTotal, 167986);
  assert.equal(result.lineSum, 167986);
  assert.equal(result.diff, -40417);
  assert.deepEqual(
    result.lines.map((line) => [line.termId, line.status, line.expected, line.paid]),
    [
      ["T1", "match", 137986, 137986],
      ["T2", "short", 40417, 30000],
      ["T3", "missing", 30000, 0],
    ],
  );
  assert.equal(result.lines[1].reason, "예상보다 10,417원 적음");
  assert.equal(result.lines[2].reason, "지급내역서에 없음");
  assert.equal(result.headline, "예상 208,403원 → 실지급 167,986원 · 차액 −40,417원 · 실손(비급여) 과소");
  assert.match(result.detail, /정액\(통원 1회당\) 30,000원 청구가 지급내역서에 빠진 것으로 보입니다/);
  assert.match(result.detail, /실손\(비급여\)이\(가\) 예상보다 10,417원 적게 지급되었습니다/);
  assert.equal(
    result.reclaimText,
    "안녕하세요. 통원 청구 건(가상 샘플)에서 가상약관 제5조 정액(통원 1회당) 30,000원이 지급내역서에 없어, 가상약관 제3조 2항 실손(비급여) 10,417원이 예상보다 적게 지급되어 재청구 문의드립니다.",
  );
});

test("S-04 보장분석: 실손 2개 + 정액 1개 담보, 빈틈 담보 2개", () => {
  const coverage = analyzeCoverage(getPolicy("S-04"));
  assert.equal(coverage.rows.length, 3);
  assert.deepEqual(
    coverage.rows.map((row) => [row.termId, row.payoutType, row.usedThisYear, row.remainingAnnual]),
    [
      ["T1", "indemnity", 388000, 4612000],
      ["T2", "indemnity", 96400, 1903600],
      ["T3", "fixed", 90000, 510000],
    ],
  );
  assert.equal(coverage.usedTotal, 574400);
  assert.equal(coverage.remainingTotal, 7025600);
  assert.deepEqual(
    coverage.gaps.map((gap) => gap.name),
    ["입원일당", "수술비"],
  );
});

test("증권별 질병 목록: S-04 는 익명 외래 1개, S-01 은 익명 질병을 빼고 5개", () => {
  const s04Diseases = getDiseasesForPolicy(getPolicy("S-04"));
  assert.deepEqual(
    s04Diseases.map((d) => d.id),
    ["anon-outpatient"],
  );
  const s01Diseases = getDiseasesForPolicy(getPolicy("S-01"));
  assert.equal(s01Diseases.length, 5);
  assert.ok(s01Diseases.every((d) => d.id !== "anon-outpatient"));
  assert.equal(getPolicy("S-04").insurer.genrankEntitySlug, "");
});
