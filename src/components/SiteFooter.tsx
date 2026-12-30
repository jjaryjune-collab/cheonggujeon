import Link from "next/link";
import GenRankCredit from "./GenRankCredit";
import { GENRANK_INDEX_DISCLAIMER, SAMPLE_DISCLAIMER, getSnapshot } from "@/lib/genrank";

export default function SiteFooter() {
  const snapshot = getSnapshot();
  return (
    <footer className="siteFooter">
      <div className="wrap footerGrid">
        <div>
          <p className="footerBrand">청구전</p>
          <p className="footerTagline">병원 가기 전엔 예상 수령액, 청구한 뒤엔 실제 지급액을 대조합니다.</p>
          <p className="fine footerBlock">{SAMPLE_DISCLAIMER}</p>
          <p className="fine">
            입력한 증권·영수증·지급내역서는 브라우저 안에서만 계산되고 어디에도 저장·전송되지 않습니다.
          </p>
          <p className="fine footerBlock footerMeta">
            <Link href="/guide">가상 샘플 안내</Link> ·{" "}
            <a href={snapshot.sourceUrls.terms} target="_blank" rel="noopener noreferrer">
              GenRank.com 데이터 이용 조건
            </a>{" "}
            ·{" "}
            <a href={snapshot.sourceUrls.methodology} target="_blank" rel="noopener noreferrer">
              방법론
            </a>{" "}
            ·{" "}
            <a href={snapshot.sourceUrls.contest} target="_blank" rel="noopener noreferrer">
              GenRank 2027 공모전
            </a>
          </p>
        </div>
        <div className="footerCredit">
          <GenRankCredit kind="site" />
          <p className="fine">{GENRANK_INDEX_DISCLAIMER}</p>
          {snapshot.meta.isMock ? (
            <p className="fine">
              현재 GenRank 수치는 2026-12-29 GenRank.com 공개 페이지에서 확인한 2026-53주 목업 스냅샷입니다. 실제 API
              스냅샷으로 교체하면 같은 화면이 주간 갱신됩니다.
            </p>
          ) : (
            <p className="fine">
              GenRank 수치는 저장된 스냅샷({snapshot.meta.week}주)을 서버에서 렌더하며, 매주 월요일 갱신 배치로 새 측정 주가
              반영됩니다.
            </p>
          )}
        </div>
      </div>
    </footer>
  );
}
