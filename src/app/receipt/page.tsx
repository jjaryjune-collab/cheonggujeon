import Link from "next/link";
import ReceiptClient from "@/components/ReceiptClient";
import { pageMetadata } from "@/lib/meta";
import { POLICIES, getPolicy } from "@/lib/samples";

export const metadata = pageMetadata({
  title: "② 병원 다녀온 뒤 — 영수증·세부내역서 업로드로 예상 지급액",
  description:
    "병원에 다녀온 뒤 영수증·진료비 세부내역서(이미지/PDF)를 올리면 방문(진료일 × 병원)별로 묶어 예상 지급액을 계산합니다. 암호 PDF는 비밀번호 일괄 적용으로 한 번만 입력하고, 약국 영수증은 같은 날 병원 방문에 자동 귀속합니다.",
  path: "/receipt",
  ogImage: "/og/calc.png",
});

export default async function ReceiptPage({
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
          <span className="isActive">② 병원 다녀온 뒤</span>
          <span className="stepSep">→</span>
          <span>③ 청구한 뒤</span>
          <span className="stepSep">→</span>
          <span>④ 보장분석</span>
        </p>
        <h1 className="pageTitle">② 병원 다녀온 뒤 — 영수증으로 예상 지급액</h1>
        <p className="lede">
          영수증·진료비 세부내역서·약국 영수증(이미지/PDF)을 여러 개 올리면 같은 진료일·병원 방문끼리 묶어 방문별 예상 지급액을 계산합니다. 같은
          금액의 영수증과 세부내역서가 함께 있으면 세부내역서 1건만 반영하고, 약국 영수증은 같은 날 처방 병원에 자동으로 붙여요.
        </p>
      </section>

      <ReceiptClient policies={POLICIES} initialSampleId={policy.sampleId} />

      <p className="fine" style={{ marginTop: 18 }}>
        <Link className="textLink" href="/verify">
          청구한 뒤 지급내역서 대조 →
        </Link>{" "}
        ·{" "}
        <Link className="textLink" href="/calc">
          병원 가기 전 예상 수령액 →
        </Link>
      </p>
    </div>
  );
}
