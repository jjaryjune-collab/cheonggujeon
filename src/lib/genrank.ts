// GenRank.com 보험 카테고리 스냅샷 로더.
// 실제 API 스냅샷으로 교체할 때는 아래 import 한 줄(그리고 스냅샷 JSON 의 동일 스키마)만 바꾸면 된다.
import snapshotJson from "@/data/genrank_snapshot.json";

export interface GenRankMeta {
  source: string;
  week: string;
  weekStart: string;
  methodologyVersion: string;
  language: string;
  fetchedAt: string;
  snapshotKind: string;
  isMock: boolean;
  isStale: boolean;
  notice: string;
}

export interface GenRankRanking {
  slug: string;
  name: string;
  rank: number;
  score: number;
  trend: number[] | null;
}

export interface GenRankQuestion {
  slug: string;
  text: string;
  questionScore: number;
  brandCount: number;
  top3: string[];
  hasDetail: boolean;
}

export interface GenRankFocusRanking {
  slug: string;
  name: string;
  rank: number;
  mentionedAnswers: number;
  answers: number;
  score: number;
  margin: number;
}

export interface GenRankCitationDomain {
  domain: string;
  type: string;
  modelCount: number;
  models: string[];
  note: string | null;
}

export interface GenRankBrandQuestionRank {
  slug: string;
  rank: number;
  score: number | null;
  mentionedAnswers: number | null;
  answers: number | null;
}

export interface GenRankBrand {
  slug: string;
  name: string;
  brandUrl: string;
  categoryRank: number | null;
  categoryTotal: number;
  categoryScore: number | null;
  categoryTrend: number[] | null;
  profileClaim?: string;
  questionRanks: GenRankBrandQuestionRank[];
  modelRanksInFocus: { model: string; rank: number | null; note: string | null }[] | null;
  citedSources: { domain: string; type: string; count: number }[] | null;
  citedSourcesNote: string | null;
}

export interface GenRankSnapshot {
  meta: GenRankMeta;
  category: {
    key: string;
    name: string;
    brandCount: number;
    questionCount: number;
    panelModels: number;
    url: string;
    weekUrl: string;
  };
  weeks: string[];
  rankings: GenRankRanking[];
  questions: GenRankQuestion[];
  focusQuestion: {
    slug: string;
    text: string;
    questionScore: number;
    brandCount: number;
    answers: number;
    url: string;
    rankings: GenRankFocusRanking[];
    questionTrends: Record<string, number[]>;
    citations: {
      classification: string;
      classificationNote: string;
      totalDomains: number;
      shownDomains: number;
      otherCount: number;
      typeLabels: Record<string, string>;
      domains: GenRankCitationDomain[];
    };
  };
  models: { id: string; name: string; weight: number; modelLabel: string | null }[];
  brands: Record<string, GenRankBrand>;
  sourceUrls: {
    category: string;
    weekCategory: string;
    methodology: string;
    terms: string;
    contest: string;
    questionBase: string;
    brandBase: string;
  };
}

export const snapshot: GenRankSnapshot = snapshotJson as unknown as GenRankSnapshot;

export function getSnapshot(): GenRankSnapshot {
  return snapshot;
}

export function weekLabel(snapshotData: GenRankSnapshot = snapshot): string {
  return `${snapshotData.meta.week}주`;
}

export function weekStartLabel(snapshotData: GenRankSnapshot = snapshot): string {
  return `${snapshotData.meta.weekStart} 측정`;
}

/** 화면에 그대로 보이는 귀속 문구. "출처: GenRank.com" 텍스트 노드를 포함한다. */
export function creditLine(snapshotData: GenRankSnapshot = snapshot): string {
  const { week, weekStart, methodologyVersion } = snapshotData.meta;
  return `출처: GenRank.com · 측정 주 ${week}주 (${weekStart} 측정, 방법론 v${methodologyVersion})`;
}

export const GENRANK_INDEX_DISCLAIMER =
  "GenRank.com 순위는 AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다.";

export const SAMPLE_DISCLAIMER =
  "가상 샘플 데이터만 사용합니다. 실제 보험금 계산·보험사 추천·가입 권유가 아닙니다.";

export function questionSourceUrl(slug: string, snapshotData: GenRankSnapshot = snapshot): string {
  return `${snapshotData.sourceUrls.questionBase}${slug}`;
}

export function findQuestion(slug: string, snapshotData: GenRankSnapshot = snapshot): GenRankQuestion | undefined {
  return snapshotData.questions.find((question) => question.slug === slug);
}

export function findFocusRanking(slug: string, snapshotData: GenRankSnapshot = snapshot): GenRankFocusRanking | undefined {
  return snapshotData.focusQuestion.rankings.find((ranking) => ranking.slug === slug);
}

export function findBrand(slug: string, snapshotData: GenRankSnapshot = snapshot): GenRankBrand | undefined {
  return snapshotData.brands[slug];
}

export function brandSlugFromParam(param: string): string {
  try {
    return decodeURIComponent(param);
  } catch {
    return param;
  }
}

/** 표시 이름(KB손보 등)으로 브랜드 상세를 찾는다 */
export function findBrandByName(name: string, snapshotData: GenRankSnapshot = snapshot): GenRankBrand | undefined {
  const brands = Object.values(snapshotData.brands);
  return (
    brands.find((brand) => brand.name === name) ??
    brands.find((brand) => brand.slug.toLowerCase() === name.toLowerCase())
  );
}

export function formatTrend(trend: number[] | null | undefined): string {
  if (!trend || trend.length === 0) return "—";
  return trend.join(" → ");
}

export function typeLabel(type: string, snapshotData: GenRankSnapshot = snapshot): string {
  return snapshotData.focusQuestion.citations.typeLabels[type] ?? type;
}

export interface CitationTypeCount {
  type: string;
  label: string;
  count: number;
  domains: string[];
}

/** 집중 질문 답변의 인용 출처를 청구전이 분류한 유형별로 센다(GenRank 발표 수치가 아닌 청구전 계산). */
export function citationTypeCounts(snapshotData: GenRankSnapshot = snapshot): CitationTypeCount[] {
  const { domains, typeLabels } = snapshotData.focusQuestion.citations;
  const map = new Map<string, { count: number; domains: string[] }>();
  for (const domain of domains) {
    const entry = map.get(domain.type) ?? { count: 0, domains: [] };
    entry.count += 1;
    entry.domains.push(domain.domain);
    map.set(domain.type, entry);
  }
  return Array.from(map.entries())
    .map(([type, entry]) => ({
      type,
      label: typeLabels[type] ?? type,
      count: entry.count,
      domains: entry.domains,
    }))
    .sort((a, b) => b.count - a.count);
}

/** 브랜드가 속한 질문별 순위를 찾는다 */
export function brandQuestionRank(brand: GenRankBrand, questionSlug: string): GenRankBrandQuestionRank | undefined {
  return brand.questionRanks.find((row) => row.slug === questionSlug);
}
