import Link from "next/link";
import GenRankCredit from "@/components/GenRankCredit";
import { GENRANK_INDEX_DISCLAIMER, getSnapshot, weekLabel } from "@/lib/genrank";
import { calculateExpected, verifyPayment } from "@/lib/insurance/engine";
import { formatSignedWon, formatWon } from "@/lib/insurance/format";
import { parsePaymentStatement } from "@/lib/insurance/parser";
import { pageMetadata } from "@/lib/meta";
import { defaultInputs, getPolicy, getStatementForPolicy } from "@/lib/samples";

const HOME_TITLE = "청구전 — 병원 가기 전 예상 수령액, 청구 후 실제 지급액 대조";
const HOME_DESCRIPTION =
  "가상 샘플 증권·영수증·지급내역서로 보험금 예상 수령액을 계산하고 실제 지급액과 대조해 누락된 처방조제·비급여를 찾아냅니다. GenRank.com 보험 지수 2026-53주와 AI 답변의 인용 출처도 함께 봅니다.";

export const metadata = pageMetadata({
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
  path: "/",
  ogImage: "/og/home.png",
  absoluteTitle: true,
});

const FLOW_STEPS = [
  { num: 1, label: "병원 가기 전", sub: "증권·약관 + 궁금한 질병 → 예상 수령액", href: "/calc" },
  { num: 2, label: "병원 다녀온 뒤", sub: "영수증(이미지/PDF) → 예상 지급액", href: "/receipt" },
  { num: 3, label: "청구한 뒤", sub: "지급내역서·카톡 대조 + 누적 한도 게이지", href: "/verify" },
  { num: 4, label: "보장분석", sub: "내 보험 보장 한 번에 정리", href: "/coverage" },
];

export default function HomePage() {
  const snapshot = getSnapshot();
  const focus = snapshot.focusQuestion;
  const focusTop4 = focus.rankings.slice(0, 4);
  const categoryTop3 = snapshot.rankings.slice(0, 3);

  // 첫 화면 예시는 서버에서 가상 샘플 S-01 과 P-01 로 계산한다(같은 계산 엔진).
  const policy = getPolicy("S-01");
  const calc = calculateExpected(policy, defaultInputs());
  const parsed = parsePaymentStatement(getStatementForPolicy(policy).rawText);
  const verify = parsed.ok ? verifyPayment(calc, parsed.statement, policy) : null;

  return (
    <div className="wrap">
      <section className="hero">
        <p className="eyebrow">가상 샘플 보험금 검증 계산기 · 실제 보험금 계산 아님</p>
        <h1 className="heroTitle">
          병원 가기 전엔 예상 수령액,
          <br />
          청구한 뒤엔 실제 지급액을 대조합니다.
        </h1>
        <p className="lede">
          병원 가기 전엔 증권·약관과 질병으로 예상 수령액을 계산하고, 병원에 다녀온 뒤엔 영수증으로 예상 지급액을, 청구한 뒤엔 지급내역서·카톡
          지급 안내를 예상과 대조합니다. 그 옆에 GenRank.com 보험 지수와 AI 답변이 인용한 출처 구성을 나란히 둡니다.
        </p>
        <div className="heroActions">
          <Link href="/calc?sample=S-01&demo=1" className="btn btnPrimary">
            가상 샘플로 30초 계산
          </Link>
          <Link href="/verify?sample=S-01" className="btn">
            지급내역서 대조해 보기
          </Link>
        </div>
        <p className="fine">
          샘플 증권 4종 중 고르고, 영수증·지급내역서는 샘플 형식만 붙여넣으면 됩니다. 가상 샘플 데이터만 사용하며 실제
          보험금 계산이 아닙니다.
        </p>
      </section>

      <section aria-label="이용 순서">
        <ol className="flow">
          {FLOW_STEPS.map((step) => (
            <li className="flowItem" key={step.num}>
              <span className="flowNum" aria-hidden="true">
                {step.num}
              </span>
              <div>
                <Link href={step.href} className="flowLink">
                  {step.label}
                </Link>
                <span className="flowSub">{step.sub}</span>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="block" aria-labelledby="home-genrank-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="home-genrank-title">
            지금 GenRank.com 보험 순위 · {weekLabel(snapshot)} ({snapshot.meta.weekStart} 측정)
          </h2>
          <Link href="/ranking/insurance" className="textLink">
            GenRank 보험 순위 전체 →
          </Link>
        </div>

        <div className="grid2">
          <div>
            <p className="subTitle">
              &lsquo;{focus.text}&rsquo;
            </p>
            <p className="fine" style={{ marginBottom: 6 }}>
              답변에 나온 브랜드 {focus.brandCount}개 · AI 답변 {focus.answers}개 기준
            </p>
            <ol className="rankList">
              {focusTop4.map((row) => (
                <li className="rankRow" key={row.slug}>
                  <span className="rankNum">{row.rank}위</span>
                  <Link className="rankName" href={`/insurer/${encodeURIComponent(row.slug)}`}>
                    {row.name}
                  </Link>
                  <span className="rankSub">
                    언급 {row.mentionedAnswers}/{row.answers}
                  </span>
                  <span className="rankScore">{row.score.toFixed(1)}</span>
                </li>
              ))}
            </ol>
            <p className="fine" style={{ marginTop: 8 }}>
              <Link className="textLink" href={`/ranking/insurance/${focus.slug}`}>
                이 질문의 상위 10개·AI별 순위·인용 출처 보기 →
              </Link>
            </p>
          </div>

          <div>
            <p className="subTitle">보험 종합 순위 (브랜드 {snapshot.category.brandCount}개)</p>
            <p className="fine" style={{ marginBottom: 6 }}>
              보험 카테고리 언급 지수 · {snapshot.meta.methodologyVersion} 방법론
            </p>
            <ol className="rankList">
              {categoryTop3.map((row) => (
                <li className="rankRow" key={row.slug}>
                  <span className="rankNum">{row.rank}위</span>
                  <Link className="rankName" href={`/insurer/${encodeURIComponent(row.slug)}`}>
                    {row.name}
                  </Link>
                  <span className="rankSub">4주 추이 {row.trend ? row.trend.join("→") : "—"}</span>
                  <span className="rankScore">{row.score.toFixed(1)}</span>
                </li>
              ))}
            </ol>
            <p className="fine" style={{ marginTop: 8 }}>
              <Link className="textLink" href="/ranking/insurance">
                카테고리 순위·질문 7개 전체 보기 →
              </Link>
            </p>
          </div>
        </div>

        <div style={{ marginTop: 18 }}>
          <GenRankCredit kind="category" snapshotData={snapshot} />
          <p className="fine" style={{ marginTop: 6 }}>
            {GENRANK_INDEX_DISCLAIMER}
          </p>
        </div>
      </section>

      <section className="block" aria-labelledby="home-example-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="home-example-title">
            예시 · 가상 샘플 S-01 (KB손보 가상 샘플 증권)
          </h2>
          <span className="blockMeta">급성 기관지염 통원 · 영수증 결제액 {formatWon(calc.billedTotal)}</span>
        </div>

        {verify ? (
          <>
            <div className="amountRow">
              <div className="amountItem">
                <span className="amountLabel">예상 지급액</span>
                <span className="amountValue">{formatWon(verify.expectedTotal)}</span>
              </div>
              <div className="amountItem">
                <span className="amountLabel">지급내역서</span>
                <span className="amountValue">{formatWon(verify.paidTotal)}</span>
              </div>
              <div className="amountItem">
                <span className="amountLabel">차액</span>
                <span className={`amountValue ${verify.diff < 0 ? "neg" : verify.diff > 0 ? "pos" : ""}`}>
                  {formatSignedWon(verify.diff)}
                </span>
              </div>
              <div className="amountItem">
                <span className="amountLabel">판정</span>
                <span className="amountValue" style={{ fontSize: 18 }}>
                  처방조제 6,400원 청구 누락
                </span>
              </div>
            </div>
            <p className="resultDetail">{verify.detail}</p>
            <div className="actions actionsTight">
              <Link href="/verify?sample=S-01" className="btn btnPrimary btnSmall">
                대조 결과 보기 →
              </Link>
              <Link href="/calc?sample=S-01&demo=1" className="btn btnSmall">
                내 조건으로 계산하기
              </Link>
            </div>
          </>
        ) : null}
      </section>

      <section className="block blockDark" aria-labelledby="home-scope-title">
        <div className="blockHead">
          <h2 className="sectionTitle" id="home-scope-title">
            이 앱이 하는 것과 하지 않는 것
          </h2>
          <Link href="/guide" className="textLink">
            가상 샘플 안내 →
          </Link>
        </div>
        <div className="grid2">
          <div>
            <p className="subTitle">하는 것</p>
            <ul className="dashList">
              <li>① 병원 가기 전 — 증권·약관과 궁금한 질병으로 담보별 예상 수령액과 공제액을 계산합니다.</li>
              <li>② 병원 다녀온 뒤 — 영수증·세부내역서를 방문별로 묶어 예상 지급액을 계산합니다.</li>
              <li>③ 청구한 뒤 — 지급내역서·카톡 지급 안내를 예상과 대조해 누락·과소·초과를 표시하고, PDF를 일괄 업로드해 누적 한도 게이지를 봅니다.</li>
              <li>④ 보장분석 — 가상 증권의 남은 한도와 빈틈 담보, 누적 한도 3분기 상태를 표로 보여 줍니다.</li>
              <li>GenRank.com 보험 지수의 원본 수치와 그 답변이 인용한 출처 구성을 나란히 보여 줍니다.</li>
            </ul>
          </div>
          <div>
            <p className="subTitle">하지 않는 것</p>
            <ul className="dashList">
              <li>실제 보험금을 계산하거나 보험금 청구를 대행하지 않습니다.</li>
              <li>보험사를 추천하거나 가입을 권유하지 않습니다.</li>
              <li>입력한 증권·영수증·지급내역서를 수집·저장·전송하지 않습니다.</li>
              <li>GenRank.com 순위를 보험금 지급 품질·판매·지급률 순위로 해석하지 않습니다.</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
