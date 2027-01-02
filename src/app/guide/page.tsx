import Link from "next/link";
import GenRankCredit from "@/components/GenRankCredit";
import { GENRANK_INDEX_DISCLAIMER, SAMPLE_DISCLAIMER, getSnapshot } from "@/lib/genrank";
import { formatPercent, formatWon } from "@/lib/insurance/format";
import { pageMetadata } from "@/lib/meta";
import { POLICIES, RECEIPT_SAMPLES, STATEMENTS } from "@/lib/samples";

export const metadata = pageMetadata({
  title: "가상 샘플 안내 — 사용하는 데이터와 사용하지 않는 것",
  description:
    "청구전이 쓰는 가상 샘플 증권 4종·영수증·지급내역서 형식, GenRank.com 데이터 이용 조건과 귀속, 입력값 처리 방식, 면책 문구를 한 곳에 안내합니다.",
  path: "/guide",
  ogImage: "/og/guide.png",
});

export default function GuidePage() {
  const snapshot = getSnapshot();
  const receipt = RECEIPT_SAMPLES[0];

  return (
    <div className="wrap">
      <section className="pageHead">
        <p className="eyebrow">가상 샘플 안내</p>
        <h1 className="pageTitle">이 앱은 가상 샘플로만 계산합니다</h1>
        <p className="lede">
          청구전의 증권·약관·영수증·지급내역서는 모두 데모용으로 새로 만든 가상 데이터입니다. 실제 보험사 상품·약관·고객
          데이터는 사용하지 않으며, 보험사 이름은 GenRank.com 공개 지수와 맞춰 보기 위한 표시로만 씁니다.
        </p>
      </section>

      <section className="block" aria-labelledby="guide-policies-title">
        <h2 className="sectionTitle" id="guide-policies-title">
          가상 샘플 증권 4종
        </h2>
        <p className="fine" style={{ marginTop: 6 }}>
          증권번호는 모두 SAMPLE- 로 시작하고, 약관 조항은 &ldquo;가상약관&rdquo;으로 표기합니다. 수치는 실제 상품과
          무관합니다. S-04는 개인 식별 정보가 없는 100% 익명 가상 샘플로, 일반화된 가상 실손 2개(급여·비급여)와
          정액 1개 담보 구조만 사용합니다.
        </p>

        {POLICIES.map((policy) => (
          <div className="clauseBox" key={policy.sampleId}>
            <div className="clauseHead">
              <span className="clauseTitle">
                {policy.sampleId} · {policy.insurer.displayName} — {policy.productName}
              </span>
              <span className="tag">가상 샘플</span>
            </div>
            <p className="fine">
              증권번호 {policy.policyNumber} · 가입일 {policy.enrolledAt} · {policy.summary}
            </p>
            <div className="tableWrap" style={{ marginTop: 10 }}>
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">담보 · 근거(가상)</th>
                    <th scope="col" className="thNum">
                      1회·1일
                    </th>
                    <th scope="col" className="thNum">
                      연간 한도
                    </th>
                    <th scope="col" className="thNum">
                      공제율
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {policy.terms.map((term) => (
                    <tr key={term.id}>
                      <td className="tdName">
                        {term.name}
                        <span className="tdSub">{term.clause}</span>
                      </td>
                      <td className="tdNum">{formatWon(term.perVisitLimit ?? term.perDayLimit ?? 0)}</td>
                      <td className="tdNum">{formatWon(term.annualLimit)}</td>
                      <td className="tdNum">{formatPercent(term.copayRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="fine" style={{ marginTop: 8 }}>
              없는 담보: {policy.gaps.map((gap) => gap.name).join(", ")}
            </p>
          </div>
        ))}
      </section>

      <section className="block" id="statement-format" aria-labelledby="guide-statement-title">
        <h2 className="sectionTitle" id="guide-statement-title">
          지급내역서·카톡 문자 샘플 형식
        </h2>
        <p className="fine" style={{ marginTop: 6 }}>
          ③ 청구한 뒤 화면의 카톡·문자 대조는 아래 예시 같은 &ldquo;[보험사] 보험금 지급 안내&rdquo; 형식의 자유 텍스트를 읽습니다. 보험사·진료일·담보 줄(이름 + 금액)·총 지급액이 있으면 되고, 여러 줄은 &ldquo; / &rdquo;로 구분합니다.
          인식한 담보 이름이 예상 담보와 다르면(CG 대조 규칙) 이름이 유사한 담보끼리 묶고, 보험사·날짜가 어긋나면 판정하지 않고 &ldquo;확인 필요&rdquo;로 멈춥니다.
        </p>
        <pre className="reclaimPreview" style={{ margin: "8px 0 0", fontFamily: "inherit" }}>
{`[KB손해보험] 보험금 지급 안내
· 진료일: 2026-12-20
· 지급일: 2026-12-24
· 지급내역: 질병통원의료비(외래) 13,600원 / 질병통원의료비(비급여) 23,100원
· 총 지급액: 36,700원`}
        </pre>
        <p className="fine" style={{ marginTop: 8 }}>
          위 예시는 가상 샘플 S-01(예상 43,100원)에서 처방조제 6,400원이 빠진 &ldquo;누락 담보 의심&rdquo; 사례이며, ③ 화면의 [가상 샘플 알림 문구
          채우기] 버튼이 같은 형식의 문구를 만들어 줍니다. 차액은 <strong>실지급 − 예상</strong> 기준이라 이 예시는 <strong>−6,400원</strong>(덜 받음)으로 표시되고, 과다 지급이면 +(플러스), 일치하면 0원으로 표시됩니다. 재청구 문구에 적히는 금액은 돌려받을 돈(양수) 그대로입니다. 아래 지급내역서 샘플(sample-v1)은 홈 화면 예시와 샘플 비교 카드에서 쓰는 형식입니다. 어느 쪽이든
          붙여넣은 글은 브라우저 밖으로 나가지 않으며 저장되지 않습니다.
        </p>
        <div className="grid2" style={{ marginTop: 12 }}>
          {STATEMENTS.map((statement) => (
            <div key={statement.sampleId}>
              <p className="subTitle">
                {statement.sampleId} · {POLICIES.find((p) => p.sampleId === statement.policySampleId)?.insurer.displayName}
              </p>
              <pre className="reclaimPreview" style={{ margin: "6px 0 0", fontFamily: "inherit" }}>
                {statement.rawText}
              </pre>
            </div>
          ))}
        </div>
        <p className="fine" style={{ marginTop: 10 }}>
          P-01은 처방조제가 빠진 누락, P-02는 비급여가 적게 지급된 과소, P-03은 예상과 일치하며, P-04는 익명 가상 샘플
          S-04의 지급내역서(실손 비급여 과소·정액 누락)입니다. 붙여넣은 글은 브라우저 밖으로 나가지 않으며 저장되지
          않습니다.
        </p>
      </section>

      <section className="block" id="receipt-format" aria-labelledby="guide-receipt-title">
        <h2 className="sectionTitle" id="guide-receipt-title">
          영수증 샘플 형식 (R-01)
        </h2>
        <p className="fine" style={{ marginTop: 6 }}>
          예상 수령액 계산기에서는 영수증의 세 금액(급여 본인부담·비급여·처방조제)만 입력합니다. R-01은 급성 기관지염 통원
          샘플이고, 가상 증권 S-01 기준 예상 지급액은 {formatWon(receipt.expectedResult.expectedTotal)}입니다. 익명 샘플
          S-04의 세부 항목 영수증 R-04(진찰료·검사료·영상진단료·CT진단료·선별급여·끝수처리)는 계산기 화면에서 진료비
          총액·공단부담·환자부담과 함께 표시됩니다.
        </p>
        <div className="tableWrap" style={{ marginTop: 10, maxWidth: 620 }}>
          <table className="table table--compact">
            <thead>
              <tr>
                <th scope="col">영수증 항목 (가상)</th>
                <th scope="col" className="thNum">
                  금액
                </th>
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.label}</td>
                  <td className="tdNum">{formatWon(line.amount)}</td>
                </tr>
              ))}
              <tr className="totalRow">
                <td>영수증 결제액</td>
                <td className="tdNum">{formatWon(receipt.paidTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="block" aria-labelledby="guide-genrank-title">
        <h2 className="sectionTitle" id="guide-genrank-title">
          GenRank.com 데이터 이용과 출처
        </h2>
        <div className="grid2" style={{ marginTop: 10 }}>
          <div>
            <ul className="dashList">
              <li>GenRank.com 보험 카테고리의 공개 지수만 사용하며, 화면에 &ldquo;출처: GenRank.com&rdquo;과 측정 주, 원본 링크를 함께 표시합니다.</li>
              <li>GenRank.com 수치를 변형·재가중하거나 GenRank.com의 발표처럼 제시하지 않습니다. 청구전이 계산한 값(출처 유형 구성 등)은 &ldquo;청구전 계산&rdquo;으로 따로 표시합니다.</li>
              <li>GenRank.com이 청구전을 보증한다는 뜻이 아니며, 순위는 AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수입니다.</li>
              <li>지수 전체를 다시 배포하지 않고, 보험 카테고리 1개 부분만 앱 표시용 스냅샷으로 저장합니다.</li>
            </ul>
          </div>
          <div>
            <GenRankCredit kind="category" snapshotData={snapshot} />
            <p className="fine" style={{ marginTop: 8 }}>
              현재 스냅샷은 2026-12-29에 GenRank.com 공개 페이지에서 확인한 2026-53주 수치로 만든 목업이며, 실제 GenRank API
              스냅샷으로 교체하면 같은 화면이 주간 갱신됩니다.
            </p>
            <p className="fine" style={{ marginTop: 6 }}>
              <a className="textLink" href={snapshot.sourceUrls.terms} target="_blank" rel="noopener noreferrer">
                데이터 이용 조건 ↗
              </a>{" "}
              ·{" "}
              <a className="textLink" href={snapshot.sourceUrls.methodology} target="_blank" rel="noopener noreferrer">
                방법론 ↗
              </a>{" "}
              ·{" "}
              <a className="textLink" href={snapshot.sourceUrls.contest} target="_blank" rel="noopener noreferrer">
                GenRank 2027 공모전 ↗
              </a>
            </p>
          </div>
        </div>
      </section>

      <section className="block" aria-labelledby="guide-privacy-title">
        <h2 className="sectionTitle" id="guide-privacy-title">
          입력값과 개인정보
        </h2>
        <ul className="dashList" style={{ marginTop: 8 }}>
          <li>로그인이 없고, 입력한 금액·지급내역서·계산 결과를 서버에 저장하지 않습니다. 카톡·문자 대조와 가상 샘플 계산은 브라우저 안에서만 이뤄지고 입력 원문은 저장하지 않습니다.</li>
          <li>문서 판독(영수증·증권·약관·지급내역서 PDF/이미지)은 판독 서버 키가 연결돼 있을 때만 요청합니다. 이때도 원본 PDF 파일이 아니라 페이지 이미지(JPEG)·쪽별 텍스트만 보내고, 암호 PDF 비밀번호는 그 브라우저 메모리에서만 잠금을 푸는 데 쓰며 서버로 보내거나 localStorage에 저장하지 않습니다(판독이 끝나거나 창을 닫으면 메모리에서 지웁니다).</li>
          <li>판독 결과(지급내역서 누적 기록·약관 프로필)는 이 브라우저의 localStorage에만 저장되며, [목록 비우기]·[프로필 지우기]로 바로 지울 수 있습니다.</li>
          <li>암호 PDF 여러 개는 [같은 비밀번호로 남은 암호 PDF 모두 열기]를 켜면 한 번만 입력해 일괄로 열고, 새 파일마다 다시 물어봅니다.</li>
          <li>예상 계산기 입력값은 같은 브라우저 탭의 sessionStorage에만 남고 탭을 닫으면 사라집니다.</li>
          <li>재청구 문구 복사는 이 기기의 클립보드에만 저장되며 어디로도 전송되지 않습니다.</li>
          <li>페이지 방문 중 GenRank API를 호출하지 않습니다. GenRank 호출은 주 1회 스냅샷 갱신 배치에서만 일어납니다.</li>
        </ul>
      </section>

      <section className="block blockDark" style={{ borderBottom: "none" }} aria-labelledby="guide-notice-title">
        <h2 className="sectionTitle" id="guide-notice-title">
          꼭 읽어 주세요
        </h2>
        <p className="resultDetail" style={{ marginTop: 8 }}>
          {SAMPLE_DISCLAIMER} 이 앱은 보험금 청구를 대행하지 않으며, 보험사를 추천하거나 가입을 권유하지 않습니다.
        </p>
        <p className="resultDetail">{GENRANK_INDEX_DISCLAIMER}</p>
        <div className="actions">
          <Link href="/calc?sample=S-01&demo=1" className="btn btnPrimary btnSmall">
            가상 샘플로 30초 계산 →
          </Link>
          <Link href="/verify?sample=S-01&demo=1" className="btn btnSmall">
            지급내역서 대조해 보기
          </Link>
        </div>
      </section>
    </div>
  );
}
