import Link from "next/link";
import { findBrand, findFocusRanking, formatTrend, getSnapshot, typeLabel, weekLabel } from "@/lib/genrank";

/** GenRank 비교 뷰의 오른쪽 열: GenRank.com 보험 지수 원본 수치(저장 스냅샷에서 서버 렌더). */
export default function GenRankBrandPanel({ brandSlug }: { brandSlug: string }) {
  const snapshot = getSnapshot();
  const brand = findBrand(brandSlug, snapshot);
  const focus = findFocusRanking(brandSlug, snapshot);

  if (!brand) {
    return (
      <div>
        <div className="colHead">
          <strong>오른쪽 · GenRank.com 보험 지수</strong>
          <span>{weekLabel(snapshot)}</span>
        </div>
        <p className="noticeInfo">이 보험사는 보험 카테고리 스냅샷에 없습니다. 원본 GenRank.com에서 확인하세요.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="colHead">
        <strong>오른쪽 · GenRank.com 보험 지수</strong>
        <span>
          {weekLabel(snapshot)} · 방법론 v{snapshot.meta.methodologyVersion}
        </span>
      </div>

      <div className="keyNumber">
        <span className="keyNumberValue">{brand.categoryRank !== null ? `${brand.categoryRank}위` : "순위 밖"}</span>
        <span className="keyNumberUnit">
          / {brand.categoryTotal}개{brand.categoryScore !== null ? ` · ${brand.categoryScore.toFixed(1)}` : ""}
        </span>
      </div>
      <p className="fine">보험 카테고리 종합 · {brand.name} (AI 언급 지수)</p>

      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
        <p className="fine">&lsquo;{snapshot.focusQuestion.text}&rsquo;</p>
        {focus ? (
          <div className="keyNumber">
            <span className="keyNumberValue">{focus.rank}위</span>
            <span className="keyNumberUnit">
              / {snapshot.focusQuestion.brandCount}개 · {focus.score.toFixed(1)} · AI 답변 {focus.answers}개 중{" "}
              {focus.mentionedAnswers}개 언급
            </span>
          </div>
        ) : (
          <p className="fine">이 질문 상위 10개 밖입니다.</p>
        )}
      </div>

      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
        <p className="subTitle" style={{ fontSize: 14 }}>
          AI 서비스별 순위 (같은 질문)
        </p>
        {brand.modelRanksInFocus ? (
          <ul className="bareList" style={{ marginTop: 4 }}>
            {brand.modelRanksInFocus.map((row) => (
              <li
                key={row.model}
                style={{
                  display: "grid",
                  gridTemplateColumns: "44px minmax(0, 1fr)",
                  gap: "1px 8px",
                  padding: "7px 0",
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
                <span style={{ fontWeight: 600, fontSize: 14.5, lineHeight: 1.4 }}>{row.model}</span>
                {row.note ? (
                  <span className="fine" style={{ gridColumn: "2", lineHeight: 1.5 }}>
                    {row.note}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="fine" style={{ marginTop: 4 }}>
            이 스냅샷에는 {brand.name}의 AI별 순위가 담겨 있지 않습니다.{" "}
            <a className="textLink" href={brand.brandUrl} target="_blank" rel="noopener noreferrer">
              원본 브랜드 페이지 ↗
            </a>
          </p>
        )}
      </div>

      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
        <p className="subTitle" style={{ fontSize: 14 }}>
          다른 질문에서 {brand.name}
        </p>
        <ul className="bareList" style={{ marginTop: 2 }}>
          {brand.questionRanks
            .filter((row) => row.slug !== snapshot.focusQuestion.slug)
            .map((row) => {
              const question = snapshot.questions.find((q) => q.slug === row.slug);
              return (
                <li key={row.slug}>
                  <Link className="linkQuiet" href={`/ranking/insurance/${row.slug}`}>
                    {question?.text ?? row.slug}
                  </Link>{" "}
                  <strong className="num">{row.rank}위</strong>
                  {row.score !== null ? <span className="num"> · {row.score.toFixed(1)}</span> : null}
                </li>
              );
            })}
        </ul>
        {brand.questionRanks.length === 0 ? <p className="fine">이 스냅샷에 질문별 순위가 담기지 않은 브랜드입니다.</p> : null}
      </div>

      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
        <dl className="kvList">
          <dt>4주 추이</dt>
          <dd>
            {formatTrend(brand.categoryTrend)} <span className="fine">({snapshot.weeks.join(" → ")})</span>
          </dd>
          <dt>원본</dt>
          <dd>
            <a className="textLink" href={brand.brandUrl} target="_blank" rel="noopener noreferrer">
              {brand.name} 브랜드 페이지 ↗
            </a>
          </dd>
        </dl>
      </div>

      <p className="fine" style={{ marginTop: 10 }}>
        출처 유형 분류는 청구전 분류 기준입니다(예: {typeLabel("public", snapshot)}·{typeLabel("comparison", snapshot)}).
      </p>
    </div>
  );
}
