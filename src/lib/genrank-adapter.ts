// 청구전 — GenRank.com API 연동 어댑터
// · 화면(SSR/CSR)은 이 어댑터가 정리한 스냅샷만 읽는다. 페이지 방문 시 GenRank API 호출 0.
// · 주간 배치(scripts/fetch-genrank.mjs)만 process.env.GENRANK_API_KEY 로 https://www.genrank.com/api/v2 를 호출한다.
// · 모든 응답에 "출처: GenRank.com" 귀속 문구(credit)와 원본 URL 을 함께 담는다.

import { creditLine, GENRANK_INDEX_DISCLAIMER, getSnapshot, type GenRankSnapshot } from "@/lib/genrank";

export const GENRANK_API_BASE = "https://www.genrank.com/api/v2";

export interface GenRankAdapterPayload {
  ok: true;
  source: "GenRank.com";
  credit: string;
  disclaimer: string;
  week: string;
  weekStart: string;
  methodologyVersion: string;
  isMock: boolean;
  category: {
    key: string;
    name: string;
    brandCount: number;
    questionCount: number;
    url: string;
    weekUrl: string;
  };
  rankings: { rank: number; slug: string; name: string; score: number; trend: number[] | null }[];
  questions: { slug: string; text: string; top3: string[]; hasDetail: boolean }[];
  focusQuestion: {
    slug: string;
    text: string;
    answers: number;
    brandCount: number;
    url: string;
    top: { rank: number; slug: string; name: string; score: number; mentionedAnswers: number }[];
    citations: {
      totalDomains: number;
      typeLabels: Record<string, string>;
      domains: { domain: string; type: string; modelCount: number }[];
    };
  };
  sourceUrls: GenRankSnapshot["sourceUrls"];
  fetchedAt: string;
}

/** 스냅샷 → GenRank 어댑터 응답(모든 화면·/api/genrank 공용). */
export function buildGenRankPayload(snapshot: GenRankSnapshot = getSnapshot()): GenRankAdapterPayload {
  const focus = snapshot.focusQuestion;
  return {
    ok: true,
    source: "GenRank.com",
    credit: creditLine(snapshot),
    disclaimer: GENRANK_INDEX_DISCLAIMER,
    week: snapshot.meta.week,
    weekStart: snapshot.meta.weekStart,
    methodologyVersion: snapshot.meta.methodologyVersion,
    isMock: snapshot.meta.isMock,
    category: {
      key: snapshot.category.key,
      name: snapshot.category.name,
      brandCount: snapshot.category.brandCount,
      questionCount: snapshot.category.questionCount,
      url: snapshot.category.url,
      weekUrl: snapshot.category.weekUrl,
    },
    rankings: snapshot.rankings.map((r) => ({ rank: r.rank, slug: r.slug, name: r.name, score: r.score, trend: r.trend })),
    questions: snapshot.questions.map((q) => ({ slug: q.slug, text: q.text, top3: q.top3, hasDetail: q.hasDetail })),
    focusQuestion: {
      slug: focus.slug,
      text: focus.text,
      answers: focus.answers,
      brandCount: focus.brandCount,
      url: focus.url,
      top: focus.rankings.slice(0, 10).map((r) => ({
        rank: r.rank,
        slug: r.slug,
        name: r.name,
        score: r.score,
        mentionedAnswers: r.mentionedAnswers,
      })),
      citations: {
        totalDomains: focus.citations.totalDomains,
        typeLabels: focus.citations.typeLabels,
        domains: focus.citations.domains.map((d) => ({ domain: d.domain, type: d.type, modelCount: d.modelCount })),
      },
    },
    sourceUrls: snapshot.sourceUrls,
    fetchedAt: snapshot.meta.fetchedAt,
  };
}

/**
 * 서버 전용(선택): 실 API가 키와 함께 설정됐을 때만 쓰는 최소 어댑터.
 * - 키는 process.env.GENRANK_API_KEY 에서만 읽고 값은 절대 로그·응답에 넣지 않는다.
 * - 주간 배치(scripts/fetch-genrank.mjs)가 스냅샷을 만들 때 쓰며, 페이지 렌더에서는 호출하지 않는다.
 */
export async function genrankFetch(pathname: string, init?: { timeoutMs?: number }): Promise<unknown | null> {
  const key = process.env.GENRANK_API_KEY;
  if (!key) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init?.timeoutMs ?? 15000);
  try {
    const sep = pathname.includes("?") ? "&" : "?";
    const url = `${GENRANK_API_BASE}${pathname.startsWith("/") ? pathname : "/" + pathname}${sep}language=ko`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
