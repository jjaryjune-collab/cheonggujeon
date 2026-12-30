import assert from "node:assert/strict";
import test from "node:test";
import { parsePaymentStatement } from "./parser";
import { getStatementForPolicy, getPolicy } from "../samples";

test("샘플 지급내역서 P-01 을 항목·합계·날짜까지 읽는다", () => {
  const raw = getStatementForPolicy(getPolicy("S-01")).rawText;
  const result = parsePaymentStatement(raw);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.statement.insurer, "KB손보(가상)");
  assert.equal(result.statement.claimDate, "2026-12-22");
  assert.equal(result.statement.paidDate, "2026-12-24");
  assert.equal(result.statement.declaredTotal, 36700);
  assert.deepEqual(result.statement.lines, [
    { label: "질병통원(외래)", amount: 13600 },
    { label: "질병통원(비급여)", amount: 23100 },
  ]);
});

test("윈도 줄바꿈·불릿·전각 콜론·합계 콜론도 읽는다", () => {
  const raw = [
    "[가상 지급내역서·샘플]",
    "보험사： KB손보(가상)",
    "청구일： 2026.12.22",
    "지급일： 2026/12/24",
    "- 질병통원(외래) 13,600원",
    "• 처방조제 6,400원",
    "지급 합계: 20,000원",
  ].join("\r\n");
  const result = parsePaymentStatement(raw);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.statement.claimDate, "2026-12-22");
  assert.equal(result.statement.paidDate, "2026-12-24");
  assert.equal(result.statement.declaredTotal, 20000);
  assert.equal(result.statement.lines.length, 2);
  assert.deepEqual(result.statement.lines[1], { label: "처방조제", amount: 6400 });
});

test("합계 표기가 없으면 declaredTotal 은 null 이다", () => {
  const result = parsePaymentStatement("1. 질병통원(외래) 13,600원");
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.statement.declaredTotal, null);
  assert.equal(result.statement.lines.length, 1);
});

test("샘플 형식이 아니면 오류 메시지를 돌려준다", () => {
  const result = parsePaymentStatement("어제 병원 갔다왔는데 보험금이 3만원 들어왔어요");
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /샘플 형식과 달라 항목을 읽지 못했습니다/);
});

test("빈 입력은 오류를 돌려준다", () => {
  const result = parsePaymentStatement("   \n  ");
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /비어 있습니다/);
});

test("P-04 익명 샘플은 날짜 없이도 항목·합계를 읽는다", () => {
  const raw = getStatementForPolicy(getPolicy("S-04")).rawText;
  const result = parsePaymentStatement(raw);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.statement.insurer, "익명 가상 증권(가상)");
  assert.equal(result.statement.claimDate, null);
  assert.equal(result.statement.paidDate, null);
  assert.equal(result.statement.declaredTotal, 167986);
  assert.deepEqual(result.statement.lines, [
    { label: "실손(급여 본인부담)", amount: 137986 },
    { label: "실손(비급여)", amount: 30000 },
  ]);
});
