import Link from "next/link";
import SiteNav from "./SiteNav";

export default function SiteHeader() {
  return (
    <header className="siteHeader">
      <div className="wrap headerRow">
        <Link href="/" className="brand" aria-label="청구전 첫 화면">
          <span className="brandMark" aria-hidden="true" />
          <span>청구전</span>
        </Link>
        <SiteNav />
      </div>
    </header>
  );
}
