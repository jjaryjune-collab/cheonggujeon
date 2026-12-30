import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateLimitNote,
  aggregateLimitState,
  canonicalClaim,
  canonicalizeClaims,
  categoryLabel,
  claimReceiptKey,
  classifyClaimCategory,
  dedupePaymentRecords,
  isSameClaim,
  isSummaryClaim,
  limitEvidenceBasis,
  mergeClaimGroup,
  mergeClaimRows,
  normClaimSeq,
  normReceiptNo,
  summarizeClaims,
  type ClaimRow,
} from "./paymentClaims";

// 모든 금액·접수번호는 가상 더미(테스트 전용)다.

test("접수번호·회차 정규화와 (접수번호, 지급회차) 1차 키", () => {
  assert.equal(normReceiptNo(" 접수번호: 12-0000001 "), "12-0000001");
  assert.equal(normClaimSeq("2회차"), "2");
  assert.equal(normClaimSeq("002"), "2");
  // 접수번호 끝 -002 는 회차와 숫자가 같을 때만 중복 표기로 보고 떼어낸다
  assert.equal(claimReceiptKey({ receiptNo: "12-0000001-002", claimSeq: 2 }), claimReceiptKey({ receiptNo: "12-0000001", claimSeq: 2 }));
  // 접수번호 자체 일련번호(-002)는 회차 1과 섞지 않는다
  assert.notEqual(claimReceiptKey({ receiptNo: "21-00000001-002", claimSeq: 1 }), claimReceiptKey({ receiptNo: "21-00000001", claimSeq: 1 }));
  // 회차가 다르면 같은 접수번호라도 다른 건
  assert.notEqual(claimReceiptKey({ receiptNo: "12-0000001", claimSeq: 1 }), claimReceiptKey({ receiptNo: "12-0000001", claimSeq: 2 }));
  // 회차가 없으면 키 없음(내용 규칙으로 폴백)
  assert.equal(claimReceiptKey({ receiptNo: "12-0000001" }), "");
});

test("총합 줄 + 세부 영수증 줄 → 1건 병합(금액은 총합 줄 기준 · 2배 합산 차단)", () => {
  const total: ClaimRow = { receiptNo: "AA-001", claimSeq: 1, rowKind: "total", coverageName: "질병통원의료비", treatmentDate: "2024-01-10", paidAmount: 10000 };
  const d1: ClaimRow = { receiptNo: "AA-001", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-01-10", paidAmount: 3000 };
  const d2: ClaimRow = { receiptNo: "AA-001", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-01-10", paidAmount: 7000 };
  const m = mergeClaimRows([total, d1, d2]);
  assert.equal(m.claims.length, 1);
  assert.equal(m.claims[0].paidAmount, 10000);
  assert.equal(m.claims[0].needsCheck, false);
  assert.equal(m.claims[0].mergedFrom, 3);
  assert.equal(m.needsCheckCount, 0);
  // 순서가 달라도(세부 먼저) 같은 결과
  const rev = mergeClaimRows([d2, total, d1]);
  assert.equal(rev.claims.length, 1);
  assert.equal(rev.claims[0].paidAmount, 10000);
});

test("총합 줄 금액 ≠ 세부 합 → 1건 유지 + 확인 필요(needsCheck) 배지", () => {
  const total: ClaimRow = { receiptNo: "BB-001", claimSeq: 1, rowKind: "total", coverageName: "질병통원의료비", treatmentDate: "2024-02-01", paidAmount: 12000 };
  const d1: ClaimRow = { receiptNo: "BB-001", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-02-01", paidAmount: 3000 };
  const d2: ClaimRow = { receiptNo: "BB-001", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-02-01", paidAmount: 7000 };
  const m = mergeClaimRows([total, d1, d2]);
  assert.equal(m.claims.length, 1);
  assert.equal(m.claims[0].paidAmount, 12000);
  assert.equal(m.claims[0].needsCheck, true);
  assert.match(String(m.claims[0].checkReason), /총합 줄 12,000원 ≠ 세부 영수증 합 10,000원/);
  assert.equal(m.needsCheckCount, 1);
});

test("총합 줄 없이 세부 줄만 여럿 → 금액을 합쳐 1건으로 병합", () => {
  const a: ClaimRow = { receiptNo: "CC-001", claimSeq: 1, rowKind: "detail", coverageName: "질병입원의료비", treatmentDate: "2024-03-01", paidAmount: 5000 };
  const b: ClaimRow = { receiptNo: "CC-001", claimSeq: 1, rowKind: "detail", coverageName: "질병입원의료비", treatmentDate: "2024-03-01", paidAmount: 2500 };
  const m = mergeClaimRows([a, b]);
  assert.equal(m.claims.length, 1);
  assert.equal(m.claims[0].paidAmount, 7500);
  assert.equal(m.claims[0].needsCheck, false);
});

test("요약·소계·누계 행은 지급건에서 제거한다", () => {
  assert.equal(isSummaryClaim({ rowKind: "summary", coverageName: "질병통원의료비", paidAmount: 1000 }), true);
  assert.equal(isSummaryClaim({ coverageName: "합계", paidAmount: 1000 }), true);
  assert.equal(isSummaryClaim({ note: "누계" }), true);
  assert.equal(isSummaryClaim({ coverageName: "질병통원의료비", note: "통원 1일", paidAmount: 10000 }), false);
  const mixed = mergeClaimRows([
    { coverageName: "질병통원의료비", treatmentDate: "2024-01-10", paidAmount: 10000 },
    { coverageName: "합계", paidAmount: 10000 },
    { note: "누계", paidAmount: 10000 },
  ]);
  assert.equal(mixed.claims.length, 1);
  assert.equal(mixed.droppedSummary, 2);
});

test("담보 구분: 담보명 규칙 확정(정액 오분류 제거 · 모르면 unknown)", () => {
  assert.equal(classifyClaimCategory({ coverageName: "", note: "", category: "unknown" }), "unknown");
  assert.equal(classifyClaimCategory({ coverageName: "상해의료비(본인부담100%)", category: "fixed" }), "medical");
  assert.equal(classifyClaimCategory({ coverageName: "질병입원일당(1일이상)", category: "medical" }), "daily_allowance");
  assert.equal(classifyClaimCategory({ coverageName: "부인과질병수술비", category: "medical" }), "fixed");
  assert.equal(classifyClaimCategory({ coverageName: "", note: "질병통원의료비 통원 1일", category: "unknown" }), "medical");
  assert.equal(categoryLabel("daily_allowance"), "입원일당");
  assert.equal(categoryLabel("unknown"), "구분 불명");
});

test("SHA-256 내용 중복 차단: 같은 내용의 줄은 두 번 세지 않는다", () => {
  const row: ClaimRow = { receiptNo: "DD-001", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-04-01", paidAmount: 12345 };
  const merged = mergeClaimRows([row, { ...row }]);
  assert.equal(merged.claims.length, 1);
  assert.equal(merged.claims[0].paidAmount, 12345);
  // 같은 내용(이름만 다른 파일)을 다시 병합해도 1건 유지 — 반복 실행 안전
  const again = mergeClaimRows(merged.claims.concat([{ ...row }]));
  assert.equal(again.claims.length, 1);
  assert.equal(again.claims[0].paidAmount, 12345);
});

test("접수번호 없는 옛 기록: 진단명 포함관계는 같은 건, 다른 금액은 다른 건", () => {
  const a: ClaimRow = { coverageName: "질병통원의료비", treatmentDate: "2024-05-01", diagnosis: "급성 기관지염", paidAmount: 8000 };
  const b: ClaimRow = { coverageName: "질병통원의료비", treatmentDate: "2024-05-01", diagnosis: "상세불명의 급성 기관지염", paidAmount: 8000 };
  const c: ClaimRow = { coverageName: "질병통원의료비", treatmentDate: "2024-05-01", diagnosis: "급성 기관지염", paidAmount: 9000 };
  assert.equal(isSameClaim(a, b), true);
  assert.equal(mergeClaimRows([a, b]).claims.length, 1);
  assert.equal(mergeClaimRows([a, c]).claims.length, 2);
  assert.equal(canonicalizeClaims([a, b]).length, 1);
});

test("합산: 실손 게이지와 입원일당 게이지를 분리하고 정액·구분 불명은 게이지 제외", () => {
  const claims = canonicalizeClaims([
    { receiptNo: "E1", claimSeq: 1, coverageName: "질병통원의료비", paidAmount: 1000 },
    { receiptNo: "E2", claimSeq: 1, coverageName: "질병입원일당", paidAmount: 2000 },
    { receiptNo: "E3", claimSeq: 1, coverageName: "부인과질병수술비", paidAmount: 3000 },
    { receiptNo: "E4", claimSeq: 1, coverageName: "알수없는담보", paidAmount: 4000 },
  ]);
  const st = summarizeClaims(claims);
  assert.equal(st.sum, 10000);
  assert.equal(st.gaugeMedical, 1000);
  assert.equal(st.gaugeDaily, 2000);
  assert.equal(st.gaugeExcluded, 7000);
  assert.equal(st.byCat.medical.sum, 1000);
  assert.equal(st.byCat.daily_allowance.sum, 2000);
  assert.equal(st.byCat.fixed.sum, 3000);
  assert.equal(st.byCat.unknown.sum, 4000);
  assert.equal(st.lineCount, 4);
  assert.equal(st.uniqueCount, 4);
});

test("총합+세부 병합 시 요약 합계는 총합 1건만 잡고 세부 줄 수(lineCount)는 병합 전 줄 수를 센다", () => {
  const rows: ClaimRow[] = [
    { receiptNo: "F1", claimSeq: 1, rowKind: "total", coverageName: "질병통원의료비", treatmentDate: "2024-06-01", paidAmount: 10000 },
    { receiptNo: "F1", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-06-01", paidAmount: 3000 },
    { receiptNo: "F1", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-06-01", paidAmount: 7000 },
  ];
  const st = summarizeClaims(mergeClaimRows(rows).claims);
  assert.equal(st.sum, 10000);
  assert.equal(st.count, 1);
  assert.equal(st.uniqueCount, 1);
  assert.equal(st.lineCount, 3);
});

test("저장된 기록 자가 치유(dedupePaymentRecords): 요약 행 제거 · 중복 병합", () => {
  const records: ClaimRow[] = [
    { id: "1", receiptNo: "G1", claimSeq: 1, rowKind: "total", coverageName: "질병통원의료비", treatmentDate: "2024-07-01", paidAmount: 10000 },
    { id: "2", receiptNo: "G1", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-07-01", paidAmount: 3000 },
    { id: "3", receiptNo: "G1", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-07-01", paidAmount: 7000 },
    { id: "4", coverageName: "합계", paidAmount: 10000 },
  ];
  const out = dedupePaymentRecords(records);
  assert.equal(out.kept.length, 1);
  assert.equal(out.kept[0].paidAmount, 10000);
  assert.equal(out.removed >= 1, true);
  assert.equal(canonicalClaim({ receiptNo: " G1 ", claimSeq: "1회차", paidAmount: "10,000원" }).paidAmount, 10000);
});

test("누적 한도 게이지 3분기: 명시(stated) / 규정 없음(none) / 미확인(unknown)", () => {
  // 명시: 약관·증권 원문에 금액이 있을 때만 stated
  assert.equal(aggregateLimitState({ termsVerified: true }, 100000000), "stated");
  assert.equal(limitEvidenceBasis({ productName: "가상 종합보험", termsVerified: true }), "약관 원문 기준");
  assert.equal(limitEvidenceBasis({ productName: "가상 종합보험", termsVerified: true, limitBasis: "증권·약관 원문 기준" }), "증권·약관 원문 기준");
  assert.equal(limitEvidenceBasis({ productName: "가상 실손", termsVerified: true }), "약관 원문 기준");
  // 규정 없음: 약관 대조 완료 · 금액 없음
  assert.equal(aggregateLimitState({ termsVerified: true }, null), "none");
  assert.equal(aggregateLimitState({ termsVerified: true }, "none"), "none");
  // 미확인: 약관 미연결
  assert.equal(aggregateLimitState({ termsVerified: false }, null), "unknown");
  assert.equal(aggregateLimitState(undefined, null), "unknown");
  assert.equal(aggregateLimitNote("none"), "누적 한도 규정 없음(약관 기준)");
  assert.equal(aggregateLimitNote("unknown"), "누적 한도 미확인 — 약관·증권 원문 확인 필요");
  // 1억 하드코딩 없음: 금액 없이 stated가 되는 경로가 없어야 한다
  assert.notEqual(aggregateLimitState({ termsVerified: true }, undefined), "stated");
});

test("mergeClaimGroup 직접 호출 — 이미 병합된 1건에 세부 줄이 늦게 와도 재검증", () => {
  const merged: ClaimRow = {
    receiptNo: "H1",
    claimSeq: 1,
    rowKind: "total",
    coverageName: "질병통원의료비",
    treatmentDate: "2024-08-01",
    paidAmount: 10000,
    detailSum: 3000,
    mergedFrom: 2,
    needsCheck: true,
  };
  const late: ClaimRow = { receiptNo: "H1", claimSeq: 1, rowKind: "detail", coverageName: "질병통원의료비", treatmentDate: "2024-08-01", paidAmount: 7000 };
  const m = mergeClaimGroup([merged, late]);
  assert.ok(m);
  assert.equal(m?.paidAmount, 10000);
  assert.equal(m?.detailSum, 10000);
  assert.equal(m?.needsCheck, false);
});
