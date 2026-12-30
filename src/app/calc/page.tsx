import Link from "next/link";
import CalcClient from "@/components/CalcClient";
import ProfilePanel from "@/components/ProfilePanel";
import { pageMetadata } from "@/lib/meta";
import { DISEASES, ITEMIZED_RECEIPTS, POLICIES, getDefaultDiseaseForPolicy, getPolicy } from "@/lib/samples";

export const metadata = pageMetadata({
  title: "① 병원 가기 전 — 증권·약관과 궁금한 질병으로 예상 수령액",
  description:
    "병원 가기 전, 가상 샘플 증권·약관이나 내가 올린 증권·약관 프로필에 궁금한 질병·진료비를 넣어 예상 보험수령액을 계산합니다. 예: 43,100원 (S-01 급성 기관지염), 208,403원 (S-04 익명 외래 샘플). 입력값은 브라우저에서만 계산합니다.",
  path: "/calc",
  ogImage: "/og/calc.png",
});

export default async function CalcPage({
  searchParams,
}: {
  searchParams: Promise<{ sample?: string; demo?: string }>;
}) {
  const params = await searchParams;
  const policy = getPolicy(params.sample);
  const demo = params.demo === "1";
  const defaultDisease = getDefaultDiseaseForPolicy(policy);

  return (
    <div className="wrap">
      <section className="pageHead">
        <p className="steps" aria-label="4단계 진행">
          <span className="isActive">① 병원 가기 전</span>
          <span className="stepSep">→</span>
          <span>② 병원 다녀온 뒤</span>
          <span className="stepSep">→</span>
          <span>③ 청구한 뒤</span>
          <span className="stepSep">→</span>
          <span>④ 보장분석</span>
        </p>
        <h1 className="pageTitle">① 병원 가기 전 — 예상 수령액</h1>
        <p className="lede">
          증권·약관과 궁금한 질병을 넣으면 담보별 예상 보험수령액과 공제액이 바로 계산됩니다. 아래 <strong>가상 샘플 증권 4종</strong>으로 먼저
          계산해 보거나, <strong>내 증권·약관</strong>을 올려 그 문서에서 읽은 보상률·공제·한도로 계산할 수 있어요.
        </p>
      </section>

      <CalcClient
        initialSampleId={policy.sampleId}
        initialDiseaseId={defaultDisease.id}
        policies={POLICIES}
        diseases={DISEASES}
        receipts={ITEMIZED_RECEIPTS}
        demo={demo}
      />

      <p className="fine" style={{ marginTop: 18 }}>
        가상 샘플 약관 수치입니다. 실제 약관·상품과 다릅니다. ·{" "}
        <Link className="textLink" href="/guide#receipt-format">
          가상 샘플 안내
        </Link>{" "}
        · 계산은 브라우저에서만 처리됩니다.
      </p>

      <ProfilePanel samplePolicy={POLICIES[0]} />
    </div>
  );
}
