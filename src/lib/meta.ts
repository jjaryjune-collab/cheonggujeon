import type { Metadata } from "next";
import { SITE_NAME, absoluteUrl } from "./site";

interface PageMetadataOptions {
  title: string;
  description: string;
  path: string;
  ogImage?: string;
  /** true 면 title 을 템플릿 없이 그대로 쓴다(첫 화면 등) */
  absoluteTitle?: boolean;
}

export function pageMetadata({
  title,
  description,
  path,
  ogImage = "/og/home.png",
  absoluteTitle = false,
}: PageMetadataOptions): Metadata {
  const url = absoluteUrl(path);
  const socialTitle = absoluteTitle ? title : `${title} | ${SITE_NAME}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      locale: "ko_KR",
      siteName: SITE_NAME,
      url,
      title: socialTitle,
      description,
      images: [{ url: ogImage, width: 1200, height: 630, alt: socialTitle }],
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
      images: [ogImage],
    },
  };
}

export function brandOgPath(slug: string): string {
  let hash = 0;
  for (const ch of slug) {
    hash = (Math.imul(hash, 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return `/og/brand-${hash.toString(16).padStart(8, "0")}.png`;
}

export function questionOgPath(slug: string): string {
  return `/og/question-${slug}.png`;
}
