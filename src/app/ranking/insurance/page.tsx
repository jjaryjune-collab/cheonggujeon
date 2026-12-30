import Link from "next/link";
import GenRankBrandPanel from "@/components/GenRankBrandPanel";
import GenRankCredit from "@/components/GenRankCredit";
import JsonLd from "@/components/JsonLd";
import QuestionNav from "@/components/QuestionNav";
import SampleComparePanel from "@/components/SampleComparePanel";
import {
  GENRANK_INDEX_DISCLAIMER,
  citationTypeCounts,
  findBrand,
  findFocusRanking,
  formatTrend,
  getSnapshot,
  weekLabel,
} from "@/lib/genrank";
import { pageMetadata } from "@/lib/meta";
import { POLICIES, getRankingPolicy } from "@/lib/samples";
import { SITE_URL } from "@/lib/site";

export const metadata = pageMetadata({
  title: "보험금 청구 잘 주는 보험사? AI 6곳 순위와 내 지급 검증",
  description:
    "GenRank.com 보험 카테고리 2026-53주 순위와 '보험금 청구 빠르고 잘 주는 보험사' 질문 결과, AI 답변의 인용 출처를 확인하고 가상 샘플로 지급내역서를 대조해 보세요.",
  path: "/ranking/insurance",
  ogImage: "/og/ranking.png",
});

export default async function RankingInsurancePage({
  searchParams,
}: {
  searchParams: Promise<{ sample?: string }>;
}) {
  const params = await searchParams;
  const snapshot = getSnapshot();
  // GenRank 브랜드와 연결된 증권만 비교 열에 올린다(브랜드 없는 익명 샘플 S-04 제외).
  const rankingPolicies = POLICIES.filter((item) => item.insurer.genrankEntitySlug);
  const policy = getRankingPolicy(params.sample);
  const brandSlug = policy.insurer.genrankEntitySlug;
  const focus = snapshot.focusQuestion;
  const citations = focus.citations;
  const typeCounts = citationTypeCounts(snapshot);
  const publicCount = citations.domains.filter((d) => d.type === "public").length;
  const kbBrand = findBrand("kb손보", snapshot);
  const kbFocus = findFocusRanking("kb손보", snapshot);

  const datasetLd = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: `GenRank.com 보험 카테고리 ${weekLabel(snapshot)} 스냅샷 (청구전 표시용)`,
    description: `GenRank.com 보험 카테고리 ${weekLabel(snapshot)} 종합 순위 상위 ${snapshot.rankings.length}개, 질문 ${snapshot.questions.length}개 요약, 집중 질문 상위 10개와 인용 출처 구성을 서버에서 렌더한 페이지입니다.`,
    creator: { "@type": "Organization", name: "GenRank.com", url: "https://www.genrank.com" },
    isBasedOn: snapshot.category.url,
    temporalCoverage: snapshot.meta.weekStart,
    inLanguage: "ko",
    license: snapshot.sourceUrls.terms,
    url: `${SITE_URL}/ranking/insurance`,
  };

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "청구전", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "GenRank 보험 순위", item: `${SITE_URL}/ranking/insurance` },
    ],
  };

  return (
    <div className="wrap">
      <JsonLd data={datasetLd} />
      <JsonLd data={breadcrumbLd} />

      <section className="pageHead">
        <p className="eyebrow">GenRank 비교 뷰 · AI 추천 vs 지급 대조</p>
        <h1 className="pageTitle">AI는 무엇을 보고 &lsquo;청구 잘 주는 보험사&rsquo;를 골랐나</h1>
        <p className="lede">
          왼쪽은 가상 샘플 청구의 예상 수령액·실지급액 대조이고, 오른쪽은 GenRank.com 보험 지수의{" "}
          {weekLabel(snapshot)}({snapshot.meta.weekStart} 측정) 수치입니다. 왼쪽 수치는 가상 샘플 데모, 오른쪽 수치는
          GenRank.com 원본입니다.
        </p>
        <p className="sampleSwitch">
          <span>가상 증권 기준 브랜드 바꾸기:</span>
          {rankingPolicies.map((item) => (
            <Link
              key={item.sampleId}
              href={`/ranking/insurance?sample=${item.sampleId}`}
              aria-current={item.sampleId === policy.sampleId ? "page" : undefined}
            >
              {item.sampleId} · {item.insurer.brandName}
            </Link>
          ))}
        </p>
      </section>

      <section aria-label="가상 청구 대조와 GenRank 보험 지수 비교">
        <div className="compareGrid">
          <div className="compareCol">
            <SampleComparePanel sampleId={policy.sampleId} />
          </div>
          <div className="compareCol">
            <GenRankBrandPanel brandSlug={brandSlug} />
          </div>
        </div>
        <div style={{ marginTop: 16 }}>
          <GenRankCredit kind="category" snapshotData={snapshot} />
          <p className="fine" style={{ marginTop: 6 }}>
            {GENRANK_INDEX_DISCLAIMER} 왼쪽의 가상 샘플 수치는 실제 보험금 지급 결과가 아닙니다.
          </p>
        </div>
      </section>

      <section className="block" aria-labelledby="category-rank-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="category-rank-title">
            보험 카테고리 종합 순위 · 상위 {snapshot.rankings.length}개 / 전체 {snapshot.category.brandCount}개 브랜드
          </h2>
          <span className="blockMeta">{weekLabel(snapshot)} · 방법론 v{snapshot.meta.methodologyVersion}</span>
        </div>
        <div className="tableWrap">
          <table className="table table--compact">
            <thead>
              <tr>
                <th scope="col">순위</th>
                <th scope="col">브랜드</th>
                <th scope="col" className="thNum">
                  지수
                </th>
                <th scope="col" className="hideSm">
                  4주 추이
                </th>
              </tr>
            </thead>
            <tbody>
              {snapshot.rankings.map((row) => (
                <tr key={row.slug}>
                  <td className="tdNum" style={{ textAlign: "left" }}>
                    {row.rank}
                  </td>
                  <td className="tdName">
                    <Link className="linkQuiet" href={`/insurer/${encodeURIComponent(row.slug)}`}>
                      {row.name}
                    </Link>
                    <span className="tdSub showSmOnly">4주 추이 {formatTrend(row.trend)}</span>
                  </td>
                  <td className="tdNum">{row.score.toFixed(1)}</td>
                  <td className="hideSm num">{formatTrend(row.trend)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="fine" style={{ marginTop: 10 }}>
          브랜드 이름을 누르면 브랜드별 질문 순위·인용 출처를 볼 수 있습니다. 전체 {snapshot.category.brandCount}개 중
          상위 {snapshot.rankings.length}개만 저장 스냅샷에 담았습니다.{" "}
          <a className="textLink" href={snapshot.sourceUrls.weekCategory} target="_blank" rel="noopener noreferrer">
            원본 {weekLabel(snapshot)} 보험 카테고리 페이지 ↗
          </a>
        </p>
      </section>

      <section className="block" aria-labelledby="questions-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="questions-title">
            보험 카테고리 질문 {snapshot.questions.length}개
          </h2>
          <span className="blockMeta">질문 점수 순 · 각 질문 페이지에서 상세 확인</span>
        </div>
        <ul className="bareList">
          {snapshot.questions.map((question) => (
            <li key={question.slug}>
              <Link className="linkQuiet" href={`/ranking/insurance/${question.slug}`}>
                <strong>{question.text}</strong>
              </Link>
              <span className="fine">
                {" "}
                · 질문 점수 {question.questionScore} · 답변에 나온 브랜드 {question.brandCount}개
              </span>
              <span className="tdSub" style={{ marginTop: 3 }}>
                상위 3: {question.top3.join(" · ")}
                {question.hasDetail ? " · AI별 순위·인용 출처 있음" : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="block" aria-labelledby="focus-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="focus-title">
            &lsquo;{focus.text}&rsquo; 상위 10개
          </h2>
          <Link href={`/ranking/insurance/${focus.slug}`} className="textLink">
            질문 상세 페이지 →
          </Link>
        </div>
        <div className="tableWrap">
          <table className="table table--compact">
            <thead>
              <tr>
                <th scope="col">순위</th>
                <th scope="col">브랜드</th>
                <th scope="col" className="thNum">
                  점수
                </th>
                <th scope="col" className="thNum">
                  언급 답변
                </th>
                <th scope="col" className="hideSm">
                  4주 추이
                </th>
              </tr>
            </thead>
            <tbody>
              {focus.rankings.map((row) => (
                <tr key={row.slug}>
                  <td className="tdNum" style={{ textAlign: "left" }}>
                    {row.rank}
                  </td>
                  <td className="tdName">
                    <Link className="linkQuiet" href={`/insurer/${encodeURIComponent(row.slug)}`}>
                      {row.name}
                    </Link>
                    <span className="tdSub showSmOnly">
                      점수 {row.score.toFixed(1)} ± {row.margin.toFixed(1)} · 언급 {row.mentionedAnswers}/{row.answers}
                    </span>
                  </td>
                  <td className="tdNum">
                    {row.score.toFixed(1)}
                    <span className="tdSub">± {row.margin.toFixed(1)}</span>
                  </td>
                  <td className="tdNum">
                    {row.mentionedAnswers}/{row.answers}
                  </td>
                  <td className="hideSm num">{formatTrend(focus.questionTrends[row.slug])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="block" aria-labelledby="citations-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="citations-title">
            이 질문 답변의 인용 출처 구성 <span className="tag">청구전 계산</span>
          </h2>
          <span className="blockMeta">
            {citations.totalDomains}곳 = 표시 {citations.shownDomains}곳 + 외 {citations.otherCount}곳
          </span>
        </div>

        <div className="fact">
          <div className="factLine">
            <span className="factNumber">{citations.totalDomains}곳</span>
            <span className="factLabel">답변이 인용한 출처 도메인 전체</span>
          </div>
        </div>
        <div className="fact">
          <div className="factLine">
            <span className="factNumber">{publicCount}곳</span>
            <span className="factLabel">
              공공기관 — {citations.domains.filter((d) => d.type === "public").map((d) => d.domain).join(", ")} (이를
              인용한 AI는 ChatGPT 1곳)
            </span>
          </div>
        </div>

        <div className="grid2" style={{ marginTop: 14 }}>
          <div>
            <p className="subTitle">유형별 구성 (청구전 분류)</p>
            <ul className="dashList" style={{ marginTop: 4 }}>
              {typeCounts.map((item) => (
                <li key={item.type}>
                  {item.label} {item.count}곳
                </li>
              ))}
              <li>분류 미표시(외 {citations.otherCount}곳)</li>
            </ul>
          </div>
          <div>
            <p className="subTitle">표시된 상위 출처</p>
            <ol className="rankList" style={{ marginTop: 4 }}>
              {citations.domains.slice(0, 4).map((domain) => (
                <li className="rankRow" key={domain.domain} style={{ padding: "6px 0" }}>
                  <span className="rankName">{domain.domain}</span>
                  <span className="rankSub">AI {domain.modelCount}곳</span>
                </li>
              ))}
            </ol>
            <p className="fine" style={{ marginTop: 6 }}>
              {citations.classificationNote}
            </p>
          </div>
        </div>

        <p className="fine" style={{ marginTop: 12 }}>
          전체 도메인 표·AI 서비스별 순위는{" "}
          <Link className="textLink" href={`/ranking/insurance/${focus.slug}`}>
            질문 상세 페이지
          </Link>
          에 있습니다.
        </p>
      </section>

      <section className="block" aria-labelledby="all-questions-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="all-questions-title">
            질문별 페이지 바로가기
          </h2>
          <span className="blockMeta">질문 {snapshot.questions.length}개 · 측정 주 {weekLabel(snapshot)}</span>
        </div>
        <QuestionNav />
        <p className="fine" style={{ marginTop: 10 }}>
          KB손보는 보험 종합 {kbBrand?.categoryRank}위 · 청구 질문 {kbFocus?.rank}위이며, 같은 브랜드라도 질문마다 순위가
          다릅니다.
        </p>
      </section>

      <section className="block blockDark" aria-labelledby="how-title" style={{ borderBottom: "none" }}>
        <h2 className="sectionTitle" id="how-title">
          이 화면의 GenRank.com 데이터는 어떻게 쓰나
        </h2>
        <ul className="dashList" style={{ marginTop: 8 }}>
          <li>모든 페이지는 저장된 주간 스냅샷 JSON을 서버에서 렌더합니다. 방문 때마다 GenRank API를 부르지 않습니다.</li>
          <li>GenRank.com 수치 옆에는 측정 주({weekLabel(snapshot)} · {snapshot.meta.weekStart} 측정)와 원본 페이지 링크를 붙입니다.</li>
          <li>출처 유형 구성·유형별 개수는 청구전이 계산한 값이며 GenRank.com 발표 수치와 다른 박스에 &ldquo;청구전 계산&rdquo;으로 표시합니다.</li>
          <li>
            현재 스냅샷은 {snapshot.meta.isMock ? "공개 페이지에서 확인한 2026-53주 목업 스냅샷" : "실제 API 스냅샷"}이며, 실제
            API 스냅샷으로 교체하면 같은 화면이 주간 갱신됩니다.
          </li>
        </ul>
        <p className="fine" style={{ marginTop: 10 }}>
          {GENRANK_INDEX_DISCLAIMER}{" "}
          <a className="textLink" href={snapshot.sourceUrls.terms} target="_blank" rel="noopener noreferrer">
            GenRank.com 데이터 이용 조건 ↗
          </a>
        </p>
      </section>
    </div>
  );
}
