import CoverageClient from "@/components/CoverageClient";
import { pageMetadata } from "@/lib/meta";
import { POLICIES, getPolicy } from "@/lib/samples";

export const metadata = pageMetadata({
  title: "④ 보장분석 — 내 보험 보장 한 번에 정리",
  description:
    "가상 샘플 증권 4종의 담보별 한도와 올해 사용액, 남은 한도, 없는 담보(빈틈)와 누적 한도 3분기 상태(명시·규정 없음·미확인)를 표로 정리합니다. 3일 입원 시나리오로 빈틈 담보가 0원이 되는 순간도 확인합니다.",
  path: "/coverage",
  ogImage: "/og/coverage.png",
});

export default async function CoveragePage({
  searchParams,
}: {
  searchParams: Promise<{ sample?: string }>;
}) {
  const params = await searchParams;
  const policy = getPolicy(params.sample);

  return (
    <div className="wrap">
      <section className="pageHead">
        <p className="steps" aria-label="4단계 진행">
          <span>① 병원 가기 전</span>
          <span className="stepSep">→</span>
          <span>② 병원 다녀온 뒤</span>
          <span className="stepSep">→</span>
          <span>③ 청구한 뒤</span>
          <span className="stepSep">→</span>
          <span className="isActive">④ 보장분석</span>
        </p>
        <h1 className="pageTitle">④ 보장분석 — 내 보험 보장 한 번에 정리</h1>
        <p className="lede">
          샘플 증권을 바꾸면 담보별 한도·올해 사용액·남은 한도와 없는 담보가 바로 바뀝니다. 누적 갱신거절 한도는 약관 원문에 금액이 명시된
          증권만 게이지·근거를 표시하고, 규정이 없거나 약관이 연결되지 않았으면 그 사실을 그대로 알려 줍니다. 모든 수치는 가상 약관 기준이며 실제
          증권·상품과 무관합니다.
        </p>
      </section>

      <CoverageClient initialSampleId={policy.sampleId} policies={POLICIES} />
    </div>
  );
}
