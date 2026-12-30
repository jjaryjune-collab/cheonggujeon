import { Fragment } from "react";
import { creditLine, getSnapshot, questionSourceUrl, type GenRankSnapshot } from "@/lib/genrank";

interface GenRankCreditProps {
  kind?: "site" | "category" | "question" | "brand";
  questionSlug?: string;
  brandSlug?: string;
  snapshotData?: GenRankSnapshot;
}

/**
 * GenRank.com 귀속 컴포넌트.
 * "출처: GenRank.com" 을 사람이 읽는 텍스트 노드로 렌더한다(이미지·JS 렌더 아님).
 * 측정 주·방법론 버전·원본 링크를 함께 붙인다.
 */
export default function GenRankCredit({ kind = "site", questionSlug, brandSlug, snapshotData }: GenRankCreditProps) {
  const snapshot = snapshotData ?? getSnapshot();
  const links: { href: string; label: string }[] = [];

  if (kind === "brand" && brandSlug) {
    const brand = snapshot.brands[brandSlug];
    if (brand) links.push({ href: brand.brandUrl, label: `${brand.name} 브랜드 페이지` });
  }
  links.push({ href: snapshot.category.url, label: "보험 카테고리" });
  if (questionSlug) {
    links.push({ href: questionSourceUrl(questionSlug, snapshot), label: "이 질문" });
  } else if (kind !== "brand") {
    links.push({ href: snapshot.focusQuestion.url, label: "보험금 청구 질문" });
  }
  links.push({ href: snapshot.sourceUrls.weekCategory, label: "2026-53주 기준 페이지" });

  return (
    <div className="credit">
      <p className="creditStrong">{creditLine(snapshot)}</p>
      <p className="creditLinks">
        원본:{" "}
        {links.map((link, index) => (
          <Fragment key={link.href}>
            {index > 0 ? " · " : null}
            <a href={link.href} target="_blank" rel="noopener noreferrer">
              {link.label} ↗
            </a>
          </Fragment>
        ))}
      </p>
    </div>
  );
}
