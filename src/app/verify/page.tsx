import Link from "next/link";
import PastClaimsPanel from "@/components/PastClaimsPanel";
import ReconcilePanel from "@/components/ReconcilePanel";
import { pageMetadata } from "@/lib/meta";
import { POLICIES, getPolicy } from "@/lib/samples";

export const metadata = pageMetadata({
  title: "③ 청구한 뒤 — 지급내역서·카톡 대조와 누적 한도 게이지",
  description:
    "청구한 뒤 받은 지급내역서·카톡 지급 알림을 예상 수령액과 대조해 정상 지급·과소·누락·확인 필요를 판정합니다. 지급내역서 PDF를 일괄 업로드하면 (접수번호, 지급회차) 기준으로 병합해 누적 지급 합계와 한도 게이지를 보여 줍니다.",
  path: "/verify",
  ogImage: "/og/verify.png",
});

export default async function VerifyPage({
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
          <span className="isActive">③ 청구한 뒤</span>
          <span className="stepSep">→</span>
          <span>④ 보장분석</span>
        </p>
        <h1 className="pageTitle">③ 청구한 뒤 — 맞게 나왔는지 대조·검증</h1>
        <p className="lede">
          받은 지급내역서·카톡·문자 지급 안내를 예상 수령액과 항목별로 대조하고, 지급내역서 PDF를 일괄 업로드해 지금까지 받은 보험금 누적과
          한도 게이지를 확인합니다. 카톡·텍스트 대조는 AI 없이 브라우저에서만 계산되고 원문은 저장하지 않아요.
        </p>
      </section>

      <ReconcilePanel policies={POLICIES} initialSampleId={policy.sampleId} />

      <hr className="sectionRule" />

      <PastClaimsPanel policies={POLICIES} initialSampleId={policy.sampleId} />

      <p className="fine" style={{ marginTop: 18 }}>
        <Link className="textLink" href="/receipt">
          ② 병원 다녀온 뒤 영수증 →
        </Link>{" "}
        ·{" "}
        <Link className="textLink" href="/coverage">
          ④ 보장분석 →
        </Link>{" "}
        ·{" "}
        <Link className="textLink" href="/guide">
          가상 샘플 안내 →
        </Link>
      </p>
    </div>
  );
}
