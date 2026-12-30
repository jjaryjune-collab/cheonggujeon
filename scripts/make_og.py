#!/usr/bin/env python3
"""청구전 OG 이미지(1200x630 PNG) 생성 스크립트.
실행: python3 scripts/make_og.py   (Noto Sans KR 폰트 필요, 경로는 FONT_DIR 환경변수)
"""
from __future__ import annotations

import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "public", "og")
FONT_DIR = os.environ.get("FONT_DIR", "/workspace/fonts")
SNAP_PATH = os.path.join(ROOT, "src", "data", "genrank_snapshot.json")

INK = (17, 18, 17)
SOFT = (77, 78, 74)
PAPER = (246, 245, 241)
RULE = (217, 214, 206)
GREEN = (31, 91, 58)
RED = (179, 38, 30)

W, H = 1200, 630
MARGIN = 72


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "NotoSansKR-Bold.ttf" if bold else "NotoSansKR-Regular.ttf"
    return ImageFont.truetype(os.path.join(FONT_DIR, name), size)


def text_w(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.FreeTypeFont) -> int:
    box = draw.textbbox((0, 0), text, font=fnt)
    return box[2] - box[0]


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    lines: list[str] = []
    cur = ""
    for ch in text:
        if ch == "\n":
            lines.append(cur)
            cur = ""
            continue
        test = cur + ch
        if text_w(draw, test, fnt) <= max_w:
            cur = test
        else:
            lines.append(cur)
            cur = ch
    if cur:
        lines.append(cur)
    return lines


def brand_hash(slug: str) -> str:
    h = 0
    for ch in slug:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return f"{h:08x}"


def render(path: str, eyebrow: str, title: str, sub: str, credit: str | None = None, accent: tuple[int, int, int] = INK):
    img = Image.new("RGB", (W, H), PAPER)
    d = ImageDraw.Draw(img)

    # header
    d.rectangle([MARGIN, 58, MARGIN + 18, 76], fill=INK)
    d.text((MARGIN + 30, 48), "청구전", font=font(34, True), fill=INK)
    tag = "가상 샘플 보험금 검증 계산기"
    f_tag = font(20, False)
    d.text((W - MARGIN - text_w(d, tag, f_tag), 56), tag, font=f_tag, fill=SOFT)
    d.line([MARGIN, 108, W - MARGIN, 108], fill=RULE, width=2)

    # eyebrow
    f_eye = font(24, True)
    d.text((MARGIN, 150), eyebrow, font=f_eye, fill=accent)

    # title
    f_title = font(58, True)
    lines = wrap(d, title, f_title, W - MARGIN * 2)[:3]
    y = 200
    for line in lines:
        d.text((MARGIN, y), line, font=f_title, fill=INK)
        y += 74

    # sub
    f_sub = font(27, False)
    sub_lines = wrap(d, sub, f_sub, W - MARGIN * 2)[:2]
    y = max(y + 12, 430)
    for line in sub_lines:
        d.text((MARGIN, y), line, font=f_sub, fill=SOFT)
        y += 38

    # footer
    d.line([MARGIN, H - 92, W - MARGIN, H - 92], fill=RULE, width=2)
    if credit:
        f_credit = font(22, True)
        d.text((MARGIN, H - 68), credit, font=f_credit, fill=INK)
    f_url = font(20, False)
    url = "cheonggujeon.vercel.app"
    d.text((W - MARGIN - text_w(d, url, f_url), H - 65), url, font=f_url, fill=SOFT)

    img.save(path, "PNG", optimize=True)


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(SNAP_PATH, encoding="utf-8") as fh:
        snap = json.load(fh)
    week = snap["meta"]["week"]
    week_start = snap["meta"]["weekStart"]
    version = snap["meta"]["methodologyVersion"]
    credit = f"출처: GenRank.com · 측정 주 {week}주 ({week_start} 측정, 방법론 v{version})"

    render(os.path.join(OUT_DIR, "home.png"), "청구 전 예상 수령액 · 청구 후 지급 대조",
           "병원 가기 전엔 예상 수령액,\n청구한 뒤엔 실제 지급액을 대조합니다.",
           "가상 샘플 증권·영수증·지급내역서로 계산하고 GenRank.com 보험 지수와 인용 출처를 나란히 봅니다.")
    render(os.path.join(OUT_DIR, "calc.png"), "① 증권·약관 → ② 질병·영수증 → ③ 예상 수령액",
           "청구 전 예상 수령액",
           "가상 증권 3종 · 담보별 지급액·공제액 · 예: 43,100원 (S-01 급성 기관지염)")
    render(os.path.join(OUT_DIR, "verify.png"), "④ 지급 검증 · 지급내역서 대조",
           "예상 43,100원 → 실지급 36,700원\n차액 −6,400원 · 처방조제 누락",
           "지급내역서·카톡 문자를 붙여넣어 항목별 대조 · 재청구 문구 복사",
           accent=RED)
    render(os.path.join(OUT_DIR, "coverage.png"), "⑤ 보장분석 · 담보 한도와 빈틈",
           "가상 증권의 남은 한도와\n빈틈 담보 점검",
           "질병입원·통원·처방조제 한도, 3일 입원 시나리오, 없는 담보(입원일당·수술비)")
    render(os.path.join(OUT_DIR, "guide.png"), "가상 샘플 안내",
           "이 앱은 가상 샘플로만 계산합니다",
           "가상 증권 3종 · 지급내역서 형식 · GenRank.com 출처 표기 · 개인정보 처리")
    render(os.path.join(OUT_DIR, "ranking.png"), "GenRank 비교 뷰 · AI 추천 vs 지급 대조",
           "AI는 무엇을 보고 '청구 잘 주는 보험사'를 골랐나",
           f"왼쪽: 가상 샘플 대조 · 오른쪽: GenRank.com 보험 지수 {week}주 · 인용 출처 구성",
           credit)

    for q in snap["questions"]:
        title = q["text"]
        top3 = " · ".join(q["top3"])
        render(os.path.join(OUT_DIR, f"question-{q['slug']}.png"),
               f"GenRank 보험 질문 · {week}주 ({week_start} 측정)",
               title,
               f"상위 3개: {top3} · 질문 점수 {q['questionScore']} · 브랜드 {q['brandCount']}개",
               credit)

    for brand in snap["brands"].values():
        rank = brand["categoryRank"]
        rank_txt = f"보험 {rank}위 / {brand['categoryTotal']}개" if rank is not None else "보험 순위 밖"
        score_txt = f" · 지수 {brand['categoryScore']}" if brand.get("categoryScore") is not None else ""
        focus_row = next((r for r in snap["focusQuestion"]["rankings"] if r["slug"] == brand["slug"]), None)
        focus_txt = f" · 청구 질문 {focus_row['rank']}위" if focus_row else ""
        render(os.path.join(OUT_DIR, f"brand-{brand_hash(brand['slug'])}.png"),
               f"GenRank 보험사 브랜드 · {week}주",
               f"{brand['name']} AI 추천 순위",
               f"{rank_txt}{score_txt}{focus_txt}",
               credit)

    print("og images:", len(os.listdir(OUT_DIR)))


if __name__ == "__main__":
    sys.exit(main())
