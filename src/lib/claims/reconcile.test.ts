import assert from "node:assert/strict";
import test from "node:test";
import CGReconcileNS from "./reconcile";

// 4da46ff 대조 엔진 포트 검증 — 모든 문구·금액은 가상 샘플(더미)이다.
const CG = CGReconcileNS as any;

const expected = {
  source: "calc",
  sourceId: "S-01",
  label: "S-01 · 급성 기관지염 (예상)",
  insurer: "KB손보",
  policyId: "S-01",
  policyLabel: "KB손보(가상 샘플) 가상 실손의료비보험 S-01",
  contractDate: "2024-03-01",
  snapshotAt: "2026-12-30T00:00:00+09:00",
  termsVerified: true,
  treatmentDate: "2026-12-20",
  confirmedItems: [
    { coverageName: "질병통원(외래)", category: "medical", amount: 13600 },
    { coverageName: "질병통원(비급여)", category: "medical", amount: 23100 },
    { coverageName: "처방조제", category: "medical", amount: 6400 },
  ],
  needCheckItems: [],
  excludedCount: 0,
};

function noticeText(lines: string, total: string): string {
  return [
    "[KB손해보험] 보험금 지급 안내",
    "· 진료일: 2026-12-20",
    "· 지급일: 2026-12-24",
    `· 지급내역: ${lines}`,
    `· 총 지급액: ${total}`,
  ].join("\n");
}

test("카톡·문자 지급 안내 파서: 보험사·진료일·총액·담보 줄을 읽는다", () => {
  const notices = CG.parsePaidNotice(noticeText("질병통원의료비(외래) 13,600원 / 질병통원의료비(비급여) 23,100원", "36,700원"), { source: "sms" });
  assert.equal(notices.length, 1);
  const n = notices[0];
  assert.equal(n.insurer, "KB손해보험");
  assert.equal(n.treatmentDate, "2026-12-20");
  assert.equal(n.totalPaid, 36700);
  assert.equal(n.lines.length, 2);
  assert.equal(n.lines[0].covRaw, "질병통원의료비");
  assert.equal(n.lines[0].category, "medical");
  assert.equal(n.lines[0].amount, 13600);
});

test("대조 4상태: 누락(처방조제 6,400) → missing_coverage_suspect", () => {
  const n = CG.parsePaidNotice(noticeText("질병통원의료비(외래) 13,600원 / 질병통원의료비(비급여) 23,100원", "36,700원"), { source: "sms" })[0];
  const r = CG.reconcile(expected, n, { keepMaskedText: false });
  assert.equal(r.verdict, "missing_coverage_suspect");
  assert.equal(r.numbers.expectedTotal, 43100);
  assert.equal(r.numbers.paidTotal, 36700);
  // 차액 부호 기준 = 실지급 − 예상 (덜 받았으면 −)
  assert.equal(r.numbers.diff, -6400);
  assert.equal(r.numbers.missingCount, 1);
  assert.equal(r.numbers.missingSum, 6400);
  const missing = r.items.find((it: any) => it.state === "missing");
  assert.equal(missing.coverageName, "처방조제");
  assert.equal(missing.expected, 6400);
  assert.match(String(CG.verdictLabel(r.verdict, r.numbers, r.reasonCode)), /누락 담보 의심/);
});

test("대조 4상태: 일치 → match (차액 0)", () => {
  const n = CG.parsePaidNotice(
    noticeText("질병통원의료비(외래) 13,600원 / 질병통원의료비(비급여) 23,100원 / 처방조제의료비 6,400원", "43,100원"),
    { source: "sms" },
  )[0];
  const r = CG.reconcile(expected, n, { keepMaskedText: false });
  assert.equal(r.verdict, "match");
  assert.equal(r.numbers.diff, 0);
  assert.equal(r.items.every((it: any) => it.state === "match"), true);
  assert.equal(CG.verdictLabel(r.verdict, r.numbers, r.reasonCode), "정상 지급(일치)");
});

test("대조 4상태: 과소 지급 → short_paid_suspect (차액 −3,100)", () => {
  const n = CG.parsePaidNotice(
    noticeText("질병통원의료비(외래) 13,600원 / 질병통원의료비(비급여) 20,000원 / 처방조제의료비 6,400원", "40,000원"),
    { source: "sms" },
  )[0];
  const r = CG.reconcile(expected, n, { keepMaskedText: false });
  assert.equal(r.verdict, "short_paid_suspect");
  assert.equal(r.numbers.diff, -3100);
  assert.equal(r.numbers.shortSum, 3100);
  assert.equal(CG.verdictLabel(r.verdict, r.numbers, r.reasonCode), "과소 지급 의심(차액 −3,100원)");
  const short = r.items.find((it: any) => it.state === "short");
  assert.equal(short.coverageName, "질병통원(비급여)");
  assert.equal(short.paid, 20000);
});

test("대조: 과다 지급 → 차액 +(플러스)·needs_check(over_paid)", () => {
  const n = CG.parsePaidNotice(
    noticeText("질병통원의료비(외래) 13,600원 / 질병통원의료비(비급여) 25,100원 / 처방조제의료비 6,400원", "45,100원"),
    { source: "sms" },
  )[0];
  const r = CG.reconcile(expected, n, { keepMaskedText: false });
  assert.equal(r.verdict, "needs_check");
  assert.equal(r.reasonCode, "over_paid");
  assert.equal(r.numbers.diff, 2000);
  const over = r.items.find((it: any) => it.state === "over");
  assert.equal(over.coverageName, "질병통원(비급여)");
  assert.equal(over.paid, 25100);
});

test("대조 확인 필요: 다른 보험사·날짜 어긋남은 판정하지 않고 확인 필요로 멈춘다", () => {
  const other = CG.parsePaidNotice(
    "[삼성화재] 보험금 지급 안내\n· 진료일: 2026-12-20\n· 지급내역: 질병통원의료비 43,100원\n· 총 지급액: 43,100원",
    { source: "sms" },
  )[0];
  const r1 = CG.reconcile(expected, other, { keepMaskedText: false });
  assert.equal(r1.verdict, "needs_check");
  assert.equal(r1.reasonCode, "insurer_mismatch");
  assert.equal(r1.numbers.referenceOnly, true);

  const oldDate = CG.parsePaidNotice(
    "[KB손해보험] 보험금 지급 안내\n· 진료일: 2026-10-01\n· 지급내역: 질병통원의료비 43,100원\n· 총 지급액: 43,100원",
    { source: "sms" },
  )[0];
  const r2 = CG.reconcile(expected, oldDate, { keepMaskedText: false });
  assert.equal(r2.verdict, "needs_check");
  assert.equal(r2.reasonCode, "date_mismatch");
});

test("PII 마스킹: 주민번호·전화·계좌·이름은 남기지 않는다", () => {
  const masked = CG.maskPII("홍길동 900101-1234567 010-1234-5678 계좌 110-123-456789");
  const flat = JSON.stringify(masked);
  assert.equal(flat.includes("900101-1234567"), false);
  assert.equal(flat.includes("010-1234-5678"), false);
  assert.equal(flat.includes("110-123-456789"), false);
});

test("지급내역 PDF 판독 결과(claims) → PaidNotice 변환 후 같은 대조 엔진에 투입", () => {
  const claims = [
    { coverageName: "질병통원의료비", category: "medical", treatmentDate: "2026-12-20", paidDate: "2026-12-24", paidAmount: 13600, insurer: "KB손해보험" },
    { coverageName: "질병통원의료비", category: "medical", treatmentDate: "2026-12-20", paidDate: "2026-12-24", paidAmount: 23100, insurer: "KB손해보험" },
  ];
  const notices = CG.noticeFromClaims(claims, { fileName: "가상 지급내역서" });
  assert.equal(notices.length, 1);
  assert.equal(notices[0].totalPaid, 36700);
  const r = CG.reconcile(expected, notices[0], { keepMaskedText: false });
  assert.equal(r.verdict, "missing_coverage_suspect");
  assert.equal(r.numbers.diff, -6400);
});

test("4단계 밖 이의신청서 요약 함수는 제거됐다", () => {
  assert.equal("buildTtaejyeoSummary" in CG, false);
  assert.equal("sanitizeResultForSave" in CG, true);
});
