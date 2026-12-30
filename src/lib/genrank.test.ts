import assert from "node:assert/strict";
import test from "node:test";
import {
  citationTypeCounts,
  creditLine,
  findBrand,
  findFocusRanking,
  findQuestion,
  formatTrend,
  getSnapshot,
  questionSourceUrl,
  weekLabel,
} from "./genrank";

test("귀속 문구에 '출처: GenRank.com' 과 측정 주·방법론이 그대로 들어 있다", () => {
  const line = creditLine();
  assert.equal(line, "출처: GenRank.com · 측정 주 2026-53주 (2026-12-27 측정, 방법론 v7.3)");
  assert.ok(line.includes("출처: GenRank.com"));
  assert.equal(weekLabel(), "2026-53주");
});

test("스냅샷 기본 구조: 질문 7개, 집중 질문 상세 10개, 종합 순위 12개", () => {
  const snapshot = getSnapshot();
  assert.equal(snapshot.questions.length, 7);
  assert.equal(new Set(snapshot.questions.map((q) => q.slug)).size, 7);
  const focus = snapshot.questions.find((q) => q.hasDetail);
  assert.equal(focus?.slug, "financial-insurance-best-general-3");
  assert.equal(snapshot.focusQuestion.rankings.length, 10);
  assert.equal(snapshot.focusQuestion.rankings[0].slug, "kb손보");
  assert.equal(snapshot.focusQuestion.rankings[0].rank, 1);
  assert.equal(snapshot.rankings.length, 12);
  assert.equal(snapshot.rankings[0].rank, 1);
  assert.equal(snapshot.rankings[0].name, "현대해상");
  assert.equal(snapshot.focusQuestion.answers, 24);
  assert.equal(snapshot.focusQuestion.rankings[0].mentionedAnswers, 18);
});

test("인용 출처: 21곳 = 표시 12 + 외 9, 공공기관은 consumer.knia.or.kr 한 곳", () => {
  const snapshot = getSnapshot();
  const citations = snapshot.focusQuestion.citations;
  assert.equal(citations.totalDomains, 21);
  assert.equal(citations.domains.length + citations.otherCount, citations.totalDomains);
  assert.equal(citations.shownDomains, citations.domains.length);
  const publicDomains = citations.domains.filter((d) => d.type === "public");
  assert.equal(publicDomains.length, 1);
  assert.equal(publicDomains[0].domain, "consumer.knia.or.kr");
  assert.equal(publicDomains[0].modelCount, 1);
  assert.deepEqual(publicDomains[0].models, ["ChatGPT"]);
  const counts = citationTypeCounts();
  const publicCount = counts.find((c) => c.type === "public");
  assert.equal(publicCount?.count, 1);
  assert.equal(counts.reduce((sum, c) => sum + c.count, 0), citations.domains.length);
});

test("브랜드 매핑: KB손보 보험 3위·청구 질문 1위, 현대해상 1위, 삼성화재 2위", () => {
  const kb = findBrand("kb손보");
  assert.ok(kb);
  assert.equal(kb.categoryRank, 3);
  assert.equal(kb.categoryScore, 261.4);
  assert.equal(findFocusRanking("kb손보")?.rank, 1);
  assert.equal(findFocusRanking("현대해상")?.rank, 2);
  assert.equal(findBrand("현대해상")?.categoryRank, 1);
  assert.equal(findBrand("삼성화재")?.categoryRank, 2);
  assert.equal(formatTrend(kb.categoryTrend), "4 → 4 → 3 → 3");
  assert.equal(formatTrend(null), "—");
  assert.equal(findBrand("없는브랜드"), undefined);
});

test("원본 링크는 GenRank.com 공개 페이지 형식이다", () => {
  const snapshot = getSnapshot();
  assert.match(snapshot.category.url, /^https:\/\/www\.genrank\.com\/ko-kr\/c\/services-financial-insurance$/);
  assert.equal(questionSourceUrl("financial-insurance-best-general-3"), "https://www.genrank.com/ko-kr/q/financial-insurance-best-general-3");
  assert.equal(questionSourceUrl("trusted-insurance-companies-ko"), "https://www.genrank.com/ko-kr/q/trusted-insurance-companies-ko");
  assert.ok(findQuestion("trusted-insurance-companies-ko"));
  assert.match(snapshot.sourceUrls.terms, /genrank\.com\/terms/);
  for (const brand of Object.values(snapshot.brands)) {
    assert.match(brand.brandUrl, /^https:\/\/www\.genrank\.com\/ko-kr\/e\//);
  }
});
