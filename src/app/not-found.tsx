import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap">
      <section className="pageHead">
        <p className="eyebrow">404 · 페이지 없음</p>
        <h1 className="pageTitle">찾는 페이지가 없습니다.</h1>
        <p className="lede">주소가 바뀌었거나 없는 샘플 증권·질문·브랜드입니다. 첫 화면이나 GenRank 보험 순위에서 다시 찾아 주세요.</p>
        <div className="actions">
          <Link href="/" className="btn btnPrimary">
            첫 화면으로
          </Link>
          <Link href="/ranking/insurance" className="btn">
            GenRank 보험 순위
          </Link>
        </div>
      </section>
    </div>
  );
}
