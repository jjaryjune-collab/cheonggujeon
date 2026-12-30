"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  { href: "/calc", label: "① 병원 가기 전", shortLabel: "① 가기 전" },
  { href: "/receipt", label: "② 병원 다녀온 뒤", shortLabel: "② 다녀온 뒤" },
  { href: "/verify", label: "③ 청구한 뒤", shortLabel: "③ 청구한 뒤" },
  { href: "/coverage", label: "④ 보장분석", shortLabel: "④ 보장분석" },
  { href: "/ranking/insurance", label: "GenRank 보험 순위", shortLabel: "보험 순위" },
  { href: "/guide", label: "가상 샘플 안내", shortLabel: "샘플 안내" },
];

export default function SiteNav() {
  const pathname = usePathname() ?? "/";
  return (
    <nav className="nav" aria-label="주요 메뉴">
      {NAV_ITEMS.map((item) => {
        const active =
          item.href === "/ranking/insurance"
            ? pathname.startsWith("/ranking/insurance") || pathname.startsWith("/insurer")
            : pathname === item.href;
        return (
          <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined}>
            <span className="navFull">{item.label}</span>
            <span className="navShort" aria-hidden="true">
              {item.shortLabel}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
