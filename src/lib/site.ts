export const SITE_NAME = "청구전";

/** 메타데이터·sitemap·OG 절대 URL 기준. 배포 시 NEXT_PUBLIC_SITE_URL 로 바꾼다. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://cheonggujeon.vercel.app").replace(/\/$/, "");

export function absoluteUrl(path: string): string {
  if (path.startsWith("http")) return path;
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}
