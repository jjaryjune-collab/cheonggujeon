import { NextResponse } from "next/server";
import { buildGenRankPayload } from "@/lib/genrank-adapter";

export const dynamic = "force-static";

/**
 * GenRank.com 어댑터 엔드포인트.
 * 저장된 주간 스냅샷을 "출처: GenRank.com" 귀속 문구와 함께 JSON 으로 돌려준다.
 * GenRank API 키는 이 응답·브라우저에 내려가지 않는다(주간 배치 스크립트만 사용).
 */
export function GET() {
  const payload = buildGenRankPayload();
  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
