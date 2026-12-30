import { NextResponse } from "next/server";
import { getSnapshot } from "@/lib/genrank";

export const dynamic = "force-static";

/** 스냅샷 주·생성 시각만 돌려준다. 키·비밀값은 어디에도 넣지 않는다. */
export function GET() {
  const snapshot = getSnapshot();
  return NextResponse.json({
    ok: true,
    service: "cheonggujeon",
    snapshot: {
      source: snapshot.meta.source,
      week: snapshot.meta.week,
      weekStart: snapshot.meta.weekStart,
      fetchedAt: snapshot.meta.fetchedAt,
      isMock: snapshot.meta.isMock,
      isStale: snapshot.meta.isStale,
    },
  });
}
