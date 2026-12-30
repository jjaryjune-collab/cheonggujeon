import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import GenRankCredit from "@/components/GenRankCredit";
import JsonLd from "@/components/JsonLd";
import QuestionNav from "@/components/QuestionNav";
import {
  GENRANK_INDEX_DISCLAIMER,
  brandSlugFromParam,
  findBrand,
  findFocusRanking,
  formatTrend,
  getSnapshot,
  typeLabel,
  weekLabel,
} from "@/lib/genrank";
import { brandOgPath, pageMetadata } from "@/lib/meta";
import { getSampleIdForBrand } from "@/lib/samples";
import { SITE_URL } from "@/lib/site";

export const dynamicParams = false;

/** 받침 유무에 따라 '은/는' 조사를 붙인다 */
function withTopic(name: string): string {
  const last = name.charCodeAt(name.length - 1);
  const hasFinal = last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 !== 0;
  return `${name}${hasFinal ? "은" : "는"}`;
}

export function generateStaticParams() {
  return Object.values(getSnapshot().brands).map((brand) => ({ brand: brand.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ brand: string }> }): Promise<Metadata> {
  const { brand: raw } = await params;
  const snapshot = getSnapshot();
  const brand = findBrand(brandSlugFromParam(raw), snapshot);
  if (!brand) return {};
  const focus = findFocusRanking(brand.slug, snapshot);
  const rankText = brand.categoryRank !== null ? `보험 ${brand.categoryRank}위` : "보험 순위 밖";
  const title = `${brand.name} AI 추천 순위 — ${rankText}${focus ? `·청구 질문 ${focus.rank}위` : ""} (${weekLabel(snapshot)})`;
  const description = `${withTopic(brand.name)} GenRank.com 보험 카테고리 ${weekLabel(snapshot)}에서 ${rankText}${
    brand.categoryScore !== null ? `(지수 ${brand.categoryScore.toFixed(1)})` : ""
  }${focus ? `, '보험금 청구 빠르고 잘 주는 보험사' 질문 ${focus.rank}위(점수 ${focus.score.toFixed(1)})` : ""}. AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다.`;
  return pageMetadata({
    title,
    description,
    path: `/insurer/${encodeURIComponent(brand.slug)}`,
    ogImage: brandOgPath(brand.slug),
  });
}

export default async function InsurerPage({ params }: { params: Promise<{ brand: string }> }) {
  const { brand: raw } = await params;
  const snapshot = getSnapshot();
  const brand = findBrand(brandSlugFromParam(raw), snapshot);
  if (!brand) notFound();

  const focus = findFocusRanking(brand.slug, snapshot);
  const sampleId = getSampleIdForBrand(brand.slug);

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "청구전", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "GenRank 보험 순위", item: `${SITE_URL}/ranking/insurance` },
      {
        "@type": "ListItem",
        position: 3,
        name: brand.name,
        item: `${SITE_URL}/insurer/${encodeURIComponent(brand.slug)}`,
      },
    ],
  };

  const organizationLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: brand.name,
    url: brand.brandUrl,
    description: `${brand.name} GenRank.com 보험 카테고리 ${weekLabel(snapshot)} 언급 지수 순위 페이지 (청구전 표시용)`,
  };

  return (
    <div className="wrap">
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={organizationLd} />

      <section className="pageHead">
        <p className="eyebrow">
          <Link className="linkQuiet" href="/ranking/insurance">
            GenRank 보험 순위
          </Link>{" "}
          · 보험사 브랜드 · {weekLabel(snapshot)} · 방법론 v{snapshot.meta.methodologyVersion}
        </p>
        <h1 className="pageTitle">{brand.name} AI 추천 순위</h1>
        <p className="lede">
          GenRank.com 보험 카테고리 {brand.categoryRank !== null ? `${brand.categoryRank}위 / ${brand.categoryTotal}개` : "순위 밖"}
          {brand.categoryScore !== null ? ` · 지수 ${brand.categoryScore.toFixed(1)}` : ""}. 이 수치는 AI 6곳이 브랜드를
          언급한 빈도를 집계한 AI 언급 지수입니다.
        </p>
      </section>

      <section className="block" style={{ paddingTop: 8 }} aria-label="브랜드 요약">
        <div className="grid2">
          <div>
            <div className="keyNumber">
              <span className="keyNumberValue">
                {brand.categoryRank !== null ? `${brand.categoryRank}위` : "순위 밖"}
              </span>
              <span className="keyNumberUnit">
                / {brand.categoryTotal}개{brand.categoryScore !== null ? ` · ${brand.categoryScore.toFixed(1)}` : ""}
              </span>
            </div>
            <p className="fine">보험 카테고리 종합 순위 (AI 언급 지수)</p>
            {brand.profileClaim ? (
              <p className="fine" style={{ marginTop: 6 }}>
                {brand.profileClaim}
              </p>
            ) : null}
          </div>
          <div>
            <dl className="kvList">
              <dt>4주 추이</dt>
              <dd>
                {formatTrend(brand.categoryTrend)}{" "}
                {brand.categoryTrend ? <span className="fine">({snapshot.weeks.join(" → ")})</span> : null}
              </dd>
              <dt>청구 질문</dt>
              <dd>
                {focus
                  ? `${focus.rank}위 / ${snapshot.focusQuestion.brandCount}개 · 점수 ${focus.score.toFixed(1)} · 언급 ${focus.mentionedAnswers}/${focus.answers}`
                  : "상위 10개 밖"}
              </dd>
              <dt>원본</dt>
              <dd>
                <a className="textLink" href={brand.brandUrl} target="_blank" rel="noopener noreferrer">
                  {brand.name} 브랜드 페이지 ↗
                </a>
              </dd>
            </dl>
          </div>
        </div>
      </section>

      <section className="block" aria-labelledby="b-questions-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="b-questions-title">
            질문별 순위
          </h2>
          <span className="blockMeta">GenRank.com {weekLabel(snapshot)} · 확인된 질문만 표시</span>
        </div>
        {brand.questionRanks.length > 0 ? (
          <div className="tableWrap">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th scope="col">질문</th>
                  <th scope="col" className="thNum">
                    순위
                  </th>
                  <th scope="col" className="hideSm">
                    점수
                  </th>
                  <th scope="col" className="hideSm">
                    언급 답변
                  </th>
                </tr>
              </thead>
              <tbody>
                {brand.questionRanks.map((row) => {
                  const question = snapshot.questions.find((q) => q.slug === row.slug);
                  return (
                    <tr key={row.slug}>
                      <td className="tdName">
                        <Link className="linkQuiet" href={`/ranking/insurance/${row.slug}`}>
                          {question?.text ?? row.slug}
                        </Link>
                      </td>
                      <td className="tdNum">
                        {row.rank}위
                        <span className="tdSub showSmOnly">
                          {row.score !== null ? `점수 ${row.score.toFixed(1)}` : "점수 —"}
                          {row.mentionedAnswers !== null && row.answers !== null
                            ? ` · 언급 ${row.mentionedAnswers}/${row.answers}`
                            : ""}
                        </span>
                      </td>
                      <td className="tdNum hideSm">{row.score !== null ? row.score.toFixed(1) : "—"}</td>
                      <td className="tdNum hideSm">
                        {row.mentionedAnswers !== null && row.answers !== null
                          ? `${row.mentionedAnswers}/${row.answers}`
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="noticeInfo">이 스냅샷에 {brand.name}의 질문별 순위가 담겨 있지 않습니다.</p>
        )}
        <p className="fine" style={{ marginTop: 10 }}>
          같은 브랜드라도 질문마다 순위가 다릅니다. 질문 이름을 누르면 전체 질문 순위를 볼 수 있습니다.
        </p>
      </section>

      {brand.modelRanksInFocus ? (
        <section className="block" aria-labelledby="b-ai-title">
          <div className="blockHead">
            <h2 className="sectionTitle" id="b-ai-title">
              AI 서비스별 순위 — &lsquo;{snapshot.focusQuestion.text}&rsquo;
            </h2>
            <span className="blockMeta">
              청구 질문 {focus?.rank}위 · 점수 {focus?.score.toFixed(1)}
            </span>
          </div>
          <ul className="bareList">
            {brand.modelRanksInFocus.map((row) => (
              <li
                key={row.model}
                style={{
                  display: "grid",
                  gridTemplateColumns: "48px minmax(0, 1fr)",
                  gap: "1px 8px",
                  padding: "9px 0",
                  borderBottom: "1px solid var(--rule-soft)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 13,
                    color: row.rank !== null ? "var(--green)" : "var(--ink-soft)",
                  }}
                >
                  {row.rank !== null ? `#${row.rank}` : "없음"}
                </span>
                <span style={{ fontWeight: 600, fontSize: 15 }}>{row.model}</span>
                {row.note ? (
                  <span className="fine" style={{ gridColumn: "2", lineHeight: 1.5 }}>
                    {row.note}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {brand.citedSources ? (
        <section className="block" aria-labelledby="b-sources-title">
          <div className="blockHead">
            <h2 className="sectionTitle" id="b-sources-title">
              이 브랜드를 언급한 답변의 인용 출처
            </h2>
            <span className="blockMeta">상위 {brand.citedSources.length}곳</span>
          </div>
          <div className="tableWrap">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th scope="col">도메인</th>
                  <th scope="col">유형 (청구전 분류)</th>
                  <th scope="col" className="thNum">
                    인용 횟수
                  </th>
                </tr>
              </thead>
              <tbody>
                {brand.citedSources.map((source) => (
                  <tr key={source.domain}>
                    <td className="tdName">{source.domain}</td>
                    <td>{typeLabel(source.type, snapshot)}</td>
                    <td className="tdNum">{source.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="fine" style={{ marginTop: 10 }}>
            {brand.citedSourcesNote} 출처 유형은 청구전이 도메인을 보고 붙인 분류이며 GenRank.com 공식 분류가 아닙니다.
          </p>
        </section>
      ) : (
        <section className="block">
          <p className="noticeInfo">
            이 스냅샷에는 {brand.name}의 인용 출처 집계가 담겨 있지 않습니다.{" "}
            <a className="textLink" href={brand.brandUrl} target="_blank" rel="noopener noreferrer">
              원본 브랜드 페이지에서 확인 ↗
            </a>
          </p>
        </section>
      )}

      {sampleId ? (
        <section className="block" aria-labelledby="b-sample-title">
          <h2 className="sectionTitle" id="b-sample-title">
            {brand.name}(가상 샘플 {sampleId})로 지급 대조해 보기
          </h2>
          <p className="fine" style={{ marginTop: 6 }}>
            가상 샘플 증권의 보험사명은 GenRank 보험 지수와 맞춰 보기 위한 매핑이며 실제 상품·약관이 아닙니다. 모든 수치는 가상
            샘플입니다.
          </p>
          <div className="actions">
            <Link className="btn btnPrimary btnSmall" href={`/ranking/insurance?sample=${sampleId}`}>
              AI 추천과 지급 대조 나란히 보기 →
            </Link>
            <Link className="btn btnSmall" href={`/verify?sample=${sampleId}`}>
              지급내역서 대조
            </Link>
            <Link className="btn btnSmall" href={`/calc?sample=${sampleId}`}>
              예상 수령액 계산
            </Link>
          </div>
        </section>
      ) : null}

      <section className="block" aria-labelledby="b-nav-title">
        <h2 className="sectionTitle" id="b-nav-title">
          보험 카테고리 질문 7개
        </h2>
        <div style={{ marginTop: 8 }}>
          <QuestionNav />
        </div>
      </section>

      <section className="block blockDark" style={{ borderBottom: "none" }}>
        <GenRankCredit kind="brand" brandSlug={brand.slug} snapshotData={snapshot} />
        <p className="fine" style={{ marginTop: 8 }}>
          {GENRANK_INDEX_DISCLAIMER}
        </p>
      </section>
    </div>
  );
}
