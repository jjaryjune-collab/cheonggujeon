import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import JsonLd from "@/components/JsonLd";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const pretendard = localFont({
  src: [
    { path: "../fonts/Pretendard-Medium.otf", weight: "400", style: "normal" },
    { path: "../fonts/Pretendard-SemiBold.otf", weight: "600", style: "normal" },
    { path: "../fonts/Pretendard-Bold.otf", weight: "700", style: "normal" },
  ],
  variable: "--font-pretendard",
  display: "swap",
  preload: true,
  fallback: ["-apple-system", "BlinkMacSystemFont", "Apple SD Gothic Neo", "Malgun Gothic", "sans-serif"],
});

const HOME_TITLE = "청구전 — 병원 가기 전 예상 수령액, 청구 후 실제 지급액 대조";
const HOME_DESCRIPTION =
  "가상 샘플 증권·영수증·지급내역서로 보험금 예상 수령액을 계산하고 실제 지급액과 대조해 누락된 처방조제·비급여를 찾아냅니다. GenRank.com 보험 지수 2026-53주와 AI 답변의 인용 출처도 함께 봅니다.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: HOME_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: HOME_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    "실손보험 청구 전 계산",
    "보험금 청구 전 얼마",
    "보험금 지급내역서 대조",
    "처방조제 누락 재청구",
    "GenRank 보험 순위",
    "보험금 청구 빠르고 잘 주는 보험사",
  ],
  authors: [{ name: "청구전" }],
  creator: "청구전",
  openGraph: {
    type: "website",
    locale: "ko_KR",
    siteName: SITE_NAME,
    url: "/",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [{ url: "/og/home.png", width: 1200, height: 630, alt: HOME_TITLE }],
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: ["/og/home.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true },
  },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f6f5f1",
  colorScheme: "light",
};

const WEB_APPLICATION_LD = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "청구전",
  alternateName: "Cheonggujeon",
  url: SITE_URL,
  applicationCategory: "FinanceApplication",
  applicationSubCategory: "보험금 예상 수령액 계산·지급내역서 대조",
  operatingSystem: "Web",
  inLanguage: "ko-KR",
  description: HOME_DESCRIPTION,
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "KRW" },
  featureList: [
    "가상 샘플 증권으로 청구 전 예상 수령액 계산",
    "가상 영수증으로 예상 지급액 산출",
    "가상 지급내역서·카톡 문자를 예상과 항목별 대조",
    "처방조제 누락 시 재청구 문구 복사",
    "가상 증권 담보 한도·빈틈 보장분석",
    "GenRank.com 보험 지수 2026-53주와 인용 출처 구성 비교",
  ],
  publisher: { "@type": "Organization", name: "청구전" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko-KR" className={pretendard.variable}>
      <body>
        <a href="#main" className="skipLink">
          본문으로 건너뛰기
        </a>
        <SiteHeader />
        <main id="main">{children}</main>
        <SiteFooter />
        <JsonLd data={WEB_APPLICATION_LD} />
      </body>
    </html>
  );
}
