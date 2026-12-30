import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLimitGauges,
  computeProfileExpected,
  normalizeProfile,
  sampleLimitLike,
  type PolicyProfile,
} from "./profileCalc";

// 가상 더미 프로필 — 실제 약관·증권이 아니다.
const demoProfile: PolicyProfile = normalizeProfile({
  id: "test-profile",
  source: "terms_upload",
  insurer: "가상보험",
  productName: "가상 종합보험 A형 (테스트)",
  generation: "gen1",
  generationLabel: "1세대 실손(가상)",
  termsVerified: true,
  estimateOnly: false,
  limits: {
    coveredReimbursementRate: 1,
    uncoveredReimbursementRate: 1,
    deductiblePerVisit: { clinic: 5000, hospital: 5000, generalHospital: 5000, tertiary: 5000 },
    medicalAnnualLimit: null,
    roomDiffRate: 0.5,
    cumulativeMedicalReject: 100000000,
    cumulativeDailyReject: 10000000,
  },
  exclusions: ["보신용 한약재"],
  notes: [],
});

test("프로필 계산: 통원 1일 공제 5,000을 빼고 급여 100%·비급여 100% 지급", () => {
  const r = computeProfileExpected(demoProfile, {
    cause: "disease",
    visit: "out",
    nhi: "yes",
    covered: 100000,
    uncovered: 20000,
    drug: 0,
    excluded: 0,
    roomDiff: 0,
    days: 1,
    hosp: "general",
    diagnosis: "가상 질병",
  });
  assert.equal(r.total, 120000);
  assert.equal(r.net, 115000);
  assert.equal(r.deduct, 5000);
  assert.equal(r.needsConfirm, false);
  assert.equal(r.needsTerms, false);
  assert.ok(r.items.some((it) => it.key === "visitDed" && it.val === -5000));
});

test("프로필 계산: 보상률이 없으면 100%로 가정하지 않고 '약관 원문 확인 필요'로 멈춘다", () => {
  const noRate = normalizeProfile({ ...demoProfile, limits: { ...demoProfile.limits, coveredReimbursementRate: null } });
  const r = computeProfileExpected(noRate, {
    cause: "disease",
    visit: "out",
    nhi: "yes",
    covered: 100000,
    uncovered: 0,
    drug: 0,
    excluded: 0,
    roomDiff: 0,
    days: 1,
    hosp: "general",
  });
  assert.equal(r.needsTerms, true);
  assert.equal(r.net, null);
  assert.deepEqual(r.rateMissing, ["급여 보상률"]);
});

test("프로필 계산: 판독값이 unknown이면 임의 기본값으로 덮지 않고 확인 필요로 멈춘다", () => {
  const r = computeProfileExpected(demoProfile, {
    cause: "unknown",
    visit: "unknown",
    nhi: "unknown",
    covered: 50000,
    uncovered: 0,
    drug: 0,
    excluded: 0,
    roomDiff: 0,
    days: 1,
    hosp: "general",
  });
  assert.equal(r.needsConfirm, true);
  assert.equal(r.net, null);
  assert.deepEqual(r.confirmFields, ["cause", "visit", "nhi"]);
});

test("프로필 계산: 입원은 통원 공제 없이·상급병실료 차액은 보상률만 반영", () => {
  const r = computeProfileExpected(demoProfile, {
    cause: "disease",
    visit: "in",
    nhi: "yes",
    covered: 100000,
    uncovered: 0,
    drug: 0,
    excluded: 0,
    roomDiff: 100000,
    days: 3,
    hosp: "tertiary",
  });
  // 급여 100,000 × 1 + 병실차액 100,000 × 0.5 = 150,000
  assert.equal(r.net, 150000);
});

test("누적 한도 게이지 3분기: 명시(stated) — 근거 병기 + 2.50%·잔여 97,500,000원·입원일당 분리", () => {
  const g = buildLimitGauges(demoProfile, 2500000, 1200000);
  assert.equal(g.medical.state, "stated");
  assert.equal(g.medical.cap, 100000000);
  assert.ok(g.medical.headline.includes("2,500,000원"));
  assert.ok(g.medical.headline.includes("1억 원"));
  assert.ok(g.medical.headline.includes("2.50%"));
  assert.ok(g.medical.headline.includes("잔여 97,500,000원"));
  assert.ok(g.medical.headline.includes("약관 원문 기준"));
  assert.equal(g.daily.state, "stated");
  assert.equal(g.daily.cap, 10000000);
  assert.ok(g.daily.headline.includes("1,200,000원"));
  assert.ok(g.daily.headline.includes("12.00%"));
  // 합산 금액(실손 + 입원일당)을 게이지 한 줄에 섞지 않는다
  assert.equal(g.medical.headline.includes("3,700,000"), false);
});

test("누적 한도 게이지 3분기: 규정 없음(none) — 문구 + 누적 지급 합계만, 1억 미노출", () => {
  const noneProfile = normalizeProfile({ ...demoProfile, limits: { ...demoProfile.limits, cumulativeMedicalReject: null, cumulativeDailyReject: null } });
  const g = buildLimitGauges(noneProfile, 2500000, 1200000);
  assert.equal(g.medical.state, "none");
  assert.equal(g.medical.cap, null);
  assert.equal(g.medical.pct, null);
  assert.ok(g.medical.headline.includes("누적 한도 규정 없음(약관 기준)"));
  assert.ok(g.medical.headline.includes("실손 누적 지급 합계 2,500,000원"));
  assert.equal(g.medical.headline.includes("1억"), false);
  assert.ok(g.daily.headline.includes("누적 한도 규정 없음(약관 기준)"));
});

test("누적 한도 게이지 3분기: 미확인(unknown) — 문구 + 누적 지급 합계만, 1억 미노출", () => {
  const unlinked = normalizeProfile({ ...demoProfile, termsVerified: false, limits: { ...demoProfile.limits, cumulativeMedicalReject: null, cumulativeDailyReject: null } });
  const g = buildLimitGauges(unlinked, 2500000, 1200000);
  assert.equal(g.medical.state, "unknown");
  assert.equal(g.medical.cap, null);
  assert.ok(g.medical.headline.includes("누적 한도 미확인 — 약관·증권 원문 확인 필요"));
  assert.ok(g.medical.headline.includes("실손 누적 지급 합계 2,500,000원"));
  assert.equal(g.medical.headline.includes("1억"), false);
  // 프로필이 아예 없어도 unknown(1억 하드코딩 금지)
  const g0 = buildLimitGauges(null, 1000, 2000);
  assert.equal(g0.medical.state, "unknown");
  assert.equal(g0.medical.headline.includes("1억"), false);
});

test("가상 샘플 증권 메타: S-01 명시 · S-02 규정 없음 · S-03 미확인 3분기", () => {
  const s01 = sampleLimitLike({ productName: "가상 실손 S-01", termsVerified: true, cumulativeLimit: { state: "stated", medical: 100000000, daily: 10000000, basis: "S-01 가상 약관 제12조 기준" } });
  const s02 = sampleLimitLike({ productName: "가상 실손 S-02", termsVerified: true, cumulativeLimit: { state: "none", medical: null, daily: null } });
  const s03 = sampleLimitLike({ productName: "가상 실손 S-03", termsVerified: false, cumulativeLimit: { state: "unknown", medical: null, daily: null } });
  assert.equal(buildLimitGauges(s01, 0, 0).medical.state, "stated");
  assert.equal(buildLimitGauges(s01, 0, 0).medical.headline.includes("S-01 가상 약관 제12조 기준"), true);
  assert.equal(buildLimitGauges(s02, 0, 0).medical.state, "none");
  assert.equal(buildLimitGauges(s02, 0, 0).daily.state, "none");
  assert.equal(buildLimitGauges(s03, 0, 0).medical.state, "unknown");
  assert.equal(buildLimitGauges(s03, 0, 0).daily.state, "unknown");
});
