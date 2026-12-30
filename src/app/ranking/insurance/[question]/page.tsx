import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import GenRankBrandPanel from "@/components/GenRankBrandPanel";
import GenRankCredit from "@/components/GenRankCredit";
import JsonLd from "@/components/JsonLd";
import QuestionNav from "@/components/QuestionNav";
import SampleComparePanel from "@/components/SampleComparePanel";
import {
  GENRANK_INDEX_DISCLAIMER,
  citationTypeCounts,
  findBrandByName,
  findQuestion,
  formatTrend,
  getSnapshot,
  questionSourceUrl,
  typeLabel,
  weekLabel,
} from "@/lib/genrank";
import { pageMetadata, questionOgPath } from "@/lib/meta";
import { getSampleIdForBrand } from "@/lib/samples";
import { SITE_URL } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return getSnapshot().questions.map((question) => ({ question: question.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ question: string }> }): Promise<Metadata> {
  const { question: slug } = await params;
  const snapshot = getSnapshot();
  const question = findQuestion(slug, snapshot);
  if (!question) return {};
  const title = `${question.text} — GenRank ${weekLabel(snapshot)} 순위`;
  const description = `${question.text} GenRank.com ${weekLabel(snapshot)} 결과: 상위 3개 ${question.top3.join(", ")}. 질문 점수 ${question.questionScore} · 브랜드 ${question.brandCount}개. AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다. 인용 출처 구성과 가상 지급 검증을 함께 봅니다.`;
  return pageMetadata({
    title,
    description,
    path: `/ranking/insurance/${question.slug}`,
    ogImage: questionOgPath(question.slug),
  });
}

export default async function QuestionPage({ params }: { params: Promise<{ question: string }> }) {
  const { question: slug } = await params;
  const snapshot = getSnapshot();
  const question = findQuestion(slug, snapshot);
  if (!question) notFound();

  const focus = snapshot.focusQuestion;
  const isFocus = question.slug === focus.slug;
  const citations = focus.citations;
  const typeCounts = citationTypeCounts(snapshot);
  const kbBrand = findBrandByName("KB손보", snapshot);
  const publicDomains = citations.domains.filter((domain) => domain.type === "public");

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "청구전", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "GenRank 보험 순위", item: `${SITE_URL}/ranking/insurance` },
      {
        "@type": "ListItem",
        position: 3,
        name: question.text,
        item: `${SITE_URL}/ranking/insurance/${question.slug}`,
      },
    ],
  };

  const answerText = isFocus
    ? `GenRank.com ${weekLabel(snapshot)} 기준 상위 3개는 ${question.top3.join(", ")}입니다. 1위 ${focus.rankings[0].name}은 점수 ${focus.rankings[0].score.toFixed(1)}, AI 답변 ${focus.answers}개 중 ${focus.rankings[0].mentionedAnswers}개에서 언급되었습니다. 이 순위는 AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다.`
    : `${question.text}에 대한 GenRank.com ${weekLabel(snapshot)} 결과 상위 3개는 ${question.top3.join(", ")}입니다. 질문 점수 ${question.questionScore}, 답변에 나온 브랜드 ${question.brandCount}개. AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다.`;

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: question.text,
        acceptedAnswer: { "@type": "Answer", text: answerText },
      },
    ],
  };

  const datasetLd = isFocus
    ? {
        "@context": "https://schema.org",
        "@type": "Dataset",
        name: `GenRank.com 보험 질문 '${question.text}' ${weekLabel(snapshot)} 결과 (청구전 표시용)`,
        description: answerText,
        creator: { "@type": "Organization", name: "GenRank.com", url: "https://www.genrank.com" },
        isBasedOn: questionSourceUrl(question.slug, snapshot),
        temporalCoverage: snapshot.meta.weekStart,
        inLanguage: "ko",
        license: snapshot.sourceUrls.terms,
        url: `${SITE_URL}/ranking/insurance/${question.slug}`,
      }
    : null;

  const sampleBrands = ["KB손보", "현대해상", "삼성화재"]
    .map((name) => findBrandByName(name, snapshot))
    .filter((brand): brand is NonNullable<typeof brand> => Boolean(brand));

  return (
    <div className="wrap">
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={faqLd} />
      {datasetLd ? <JsonLd data={datasetLd} /> : null}

      <section className="pageHead">
        <p className="eyebrow">
          <Link className="linkQuiet" href="/ranking/insurance">
            GenRank 보험 순위
          </Link>{" "}
          · 질문 상세 · {weekLabel(snapshot)}
        </p>
        <h1 className="pageTitle">{question.text}</h1>
        <p className="lede">
          GenRank.com 보험 카테고리 {weekLabel(snapshot)} 결과입니다. 질문 점수 {question.questionScore} · 답변에 나온 브랜드{" "}
          {question.brandCount}개{isFocus ? ` · AI 답변 ${focus.answers}개` : ""}.
        </p>
        <div className="actions actionsTight">
          <a className="btn btnSmall" href={questionSourceUrl(question.slug, snapshot)} target="_blank" rel="noopener noreferrer">
            원본 GenRank.com 질문 페이지 ↗
          </a>
          <Link className="btn btnSmall" href="/ranking/insurance">
            보험 카테고리 비교 뷰
          </Link>
        </div>
      </section>

      {isFocus ? (
        <>
          <section aria-label="가상 청구 대조와 GenRank 비교">
            <div className="compareGrid">
              <div className="compareCol">
                <SampleComparePanel sampleId="S-01" />
              </div>
              <div className="compareCol">
                <GenRankBrandPanel brandSlug={kbBrand?.slug ?? "kb손보"} />
              </div>
            </div>
            <div style={{ marginTop: 16 }}>
              <GenRankCredit kind="question" questionSlug={question.slug} snapshotData={snapshot} />
              <p className="fine" style={{ marginTop: 6 }}>
                {GENRANK_INDEX_DISCLAIMER} 왼쪽의 가상 샘플 수치는 실제 보험금 지급 결과가 아닙니다.
              </p>
            </div>
          </section>

          <section className="block" aria-labelledby="q-rankings-title">
            <div className="blockHead">
              <h2 className="sectionTitle" id="q-rankings-title">
                질문 순위 상위 {focus.rankings.length}개 / 브랜드 {focus.brandCount}개
              </h2>
              <span className="blockMeta">
                점수 ± 신뢰구간 · 언급 답변/{focus.answers}
              </span>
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
                          점수 {row.score.toFixed(1)} ± {row.margin.toFixed(1)} · 언급 {row.mentionedAnswers}/
                          {row.answers}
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
            <p className="fine" style={{ marginTop: 10 }}>
              점수는 GenRank.com 이 같은 질문·같은 주 안에서 비교한 값이며, 청구전이 다시 가중하거나 변형하지 않았습니다.
            </p>
          </section>

          <section className="block" aria-labelledby="q-ai-title">
            <div className="blockHead">
              <h2 className="sectionTitle" id="q-ai-title">
                AI 서비스별 순위 · 가중치 · KB손보 위치
              </h2>
              <span className="blockMeta">패널 AI {snapshot.category.panelModels}곳 · {weekLabel(snapshot)}</span>
            </div>
            <div className="tableWrap">
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">AI 서비스</th>
                    <th scope="col" className="thNum">
                      가중치
                    </th>
                    <th scope="col">KB손보 순위</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.models.map((model) => {
                    const rankRow = kbBrand?.modelRanksInFocus?.find((row) => row.model === model.name);
                    return (
                      <tr key={model.id}>
                        <td className="tdName">
                          {model.name}
                          {model.modelLabel ? <span className="tdSub">{model.modelLabel}</span> : null}
                        </td>
                        <td className="tdNum">{model.weight}%</td>
                        <td>
                          {rankRow ? (
                            <>
                              <span className={rankRow.rank !== null ? "statusMatch" : "statusNeutral"}>
                                {rankRow.rank !== null ? `${rankRow.rank}위` : "답변에 없음"}
                              </span>
                              {rankRow.note ? <span className="tdSub">{rankRow.note}</span> : null}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="fine" style={{ marginTop: 10 }}>
              같은 질문인데도 AI 서비스마다 KB손보의 위치가 1위부터 &lsquo;답변에 없음&rsquo;까지 갈립니다. AI별 순위는
              각 AI 서비스의 답변 안에서 비교한 것입니다.
            </p>
          </section>

          <section className="block" aria-labelledby="q-citations-title">
            <div className="blockHead">
              <h2 className="sectionTitle" id="q-citations-title">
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
                <span className="factNumber">{publicDomains.length}곳</span>
                <span className="factLabel">
                  공공기관 — {publicDomains.map((domain) => domain.domain).join(", ")} (이를 인용한 AI는{" "}
                  {publicDomains.flatMap((domain) => domain.models).join(", ")} {publicDomains.length}곳)
                </span>
              </div>
            </div>
            <div className="fact">
              <div className="factLine">
                <span className="factNumber">{typeCounts.filter((item) => item.type !== "public").reduce((sum, item) => sum + item.count, 0)}곳</span>
                <span className="factLabel">
                  언론·블로그·비교글 등 나머지 — 상위에는 {citations.domains.slice(0, 3).map((domain) => domain.domain).join(", ")} 등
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
                <p className="subTitle">읽는 법</p>
                <p className="fine" style={{ marginTop: 4 }}>
                  AI 답변이 &lsquo;청구 잘 주는 보험사&rsquo;를 말할 때 근거로 든 곳은 후기·기사·비교글 대부분이고,
                  공공기관은 {publicDomains.length}곳뿐입니다. GenRank.com 순위는 이 인용 출처를 바탕으로 한 언급 지수이므로,
                  실제 지급 여부는 본인 지급내역서로 확인하는 것이 정확합니다.
                </p>
                <p className="fine" style={{ marginTop: 6 }}>
                  {citations.classificationNote}
                </p>
              </div>
            </div>

            <div className="tableWrap" style={{ marginTop: 16 }}>
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">도메인 (표시 {citations.shownDomains}곳)</th>
                    <th scope="col">유형</th>
                    <th scope="col">인용 AI</th>
                  </tr>
                </thead>
                <tbody>
                  {citations.domains.map((domain) => (
                    <tr key={domain.domain}>
                      <td className="tdName">
                        {domain.domain}
                        {domain.note ? <span className="tdSub">{domain.note}</span> : null}
                      </td>
                      <td>{typeLabel(domain.type, snapshot)}</td>
                      <td>
                        {domain.modelCount}곳
                        {domain.models.length > 0 ? <span className="tdSub">{domain.models.join(", ")}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="fine" style={{ marginTop: 10 }}>
              GenRank.com 공개 페이지에는 {citations.shownDomains}곳이 표시되고 나머지는 &ldquo;외 {citations.otherCount}
              곳&rdquo;으로만 나와 도메인 이름·유형을 알 수 없습니다. &ldquo;외 {citations.otherCount}곳&rdquo;은 유형별
              구성에 넣지 않았습니다.
            </p>
          </section>

          <section className="block" aria-labelledby="q-cta-title">
            <h2 className="sectionTitle" id="q-cta-title">
              이 보험사로 샘플 청구 대조해 보기
            </h2>
            <p className="fine" style={{ marginTop: 6 }}>
              샘플 증권의 보험사명은 GenRank 보험 지수와 맞춰 보기 위한 매핑이며 실제 상품·약관이 아닙니다. 모든 수치는
              가상 샘플입니다.
            </p>
            <div className="actions">
              {sampleBrands.map((brand) => {
                const sampleId = getSampleIdForBrand(brand.slug);
                if (!sampleId) return null;
                return (
                  <Link key={brand.slug} href={`/ranking/insurance?sample=${sampleId}`} className="btn btnSmall">
                    {brand.name}({sampleId}) 대조 →
                  </Link>
                );
              })}
              <Link href="/calc?sample=S-01" className="btn btnSmall">
                예상 수령액 계산 →
              </Link>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="block" aria-labelledby="q-top3-title">
            <div className="blockHead">
              <h2 className="sectionTitle" id="q-top3-title">
                상위 3개 브랜드
              </h2>
              <span className="blockMeta">질문 점수 {question.questionScore} · 브랜드 {question.brandCount}개</span>
            </div>
            <ol className="rankList">
              {question.top3.map((name, index) => {
                const brand = findBrandByName(name, snapshot);
                const sampleId = brand ? getSampleIdForBrand(brand.slug) : null;
                return (
                  <li className="rankRow" key={name} style={{ padding: "12px 0" }}>
                    <span className="rankNum" style={{ width: 32 }}>
                      {index + 1}위
                    </span>
                    {brand ? (
                      <Link className="rankName" href={`/insurer/${encodeURIComponent(brand.slug)}`}>
                        {name}
                        {brand.categoryRank !== null ? (
                          <span className="tdSub">보험 종합 {brand.categoryRank}위 / {brand.categoryTotal}개</span>
                        ) : null}
                      </Link>
                    ) : (
                      <span className="rankName">{name}</span>
                    )}
                    {sampleId ? (
                      <Link className="btn btnSmall" href={`/ranking/insurance?sample=${sampleId}`}>
                        샘플 대조 {sampleId}
                      </Link>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            <p className="noticeInfo" style={{ marginTop: 14 }}>
              현재 스냅샷은 GenRank.com 공개 페이지에서 확인한 상위 3개 브랜드만 담았습니다. 실제 GenRank API 스냅샷으로
              교체하면 상위 10개·AI별 순위·인용 출처가 이 페이지에 자동으로 표시됩니다.
            </p>
            <p className="fine" style={{ marginTop: 10 }}>
              <a className="textLink" href={questionSourceUrl(question.slug, snapshot)} target="_blank" rel="noopener noreferrer">
                원본 GenRank.com 질문 페이지에서 전체 순위 보기 ↗
              </a>
            </p>
          </section>

          <section className="block" aria-labelledby="q-other-title">
            <h2 className="sectionTitle" id="q-other-title">
              보험금 청구 질문과 연결해 보기
            </h2>
            <p className="fine" style={{ marginTop: 6 }}>
              같은 보험 카테고리에서 가장 많이 본 &lsquo;{focus.text}&rsquo; 질문에는 상위 10개·AI별 순위·인용 출처 구성이
              있습니다.
            </p>
            <div className="actions">
              <Link className="btn btnPrimary btnSmall" href={`/ranking/insurance/${focus.slug}`}>
                보험금 청구 질문 상세 →
              </Link>
              <Link className="btn btnSmall" href="/ranking/insurance">
                보험 카테고리 비교 뷰
              </Link>
            </div>
          </section>

          <section className="block" aria-labelledby="q-nav-title">
            <h2 className="sectionTitle" id="q-nav-title">
              질문 7개 바로가기
            </h2>
            <div style={{ marginTop: 8 }}>
              <QuestionNav currentSlug={question.slug} />
            </div>
          </section>
        </>
      )}

      <section className="block blockDark" style={{ borderBottom: "none" }}>
        <GenRankCredit kind="question" questionSlug={question.slug} snapshotData={snapshot} />
        <p className="fine" style={{ marginTop: 8 }}>
          {GENRANK_INDEX_DISCLAIMER} 출처 유형 분류는 청구전이 도메인을 보고 붙인 표시이며 GenRank.com 공식 분류가 아닙니다.
        </p>
      </section>
    </div>
  );
}
