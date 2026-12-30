#!/usr/bin/env python3
"""청구전 2단계b — 미리보기 시트(preview_sheet.png) + UI 수정 전/후 시트(ui_fix_before_after.png) 생성."""
from __future__ import annotations

import json
import os

from PIL import Image, ImageDraw, ImageFont

OUT_ROOT = "/workspace/downloads/cheonggujeon_stage2b_2026-12-29"
SHOTS = os.path.join(OUT_ROOT, "screenshots")
VIDEO = os.path.join(OUT_ROOT, "video")
OLD_SHOTS = "/workspace/downloads/cheonggujeon_stage2_2026-12-29/screenshots"
FONT_DIR = "/workspace/projects/cheonggujeon/src/fonts"

PAPER = (246, 245, 241)
INK = (17, 18, 17)
INK_SOFT = (77, 78, 74)
INK_FAINT = (118, 118, 111)
RULE = (217, 214, 206)
RED = (179, 38, 30)
GREEN = (31, 91, 58)


def font(weight: str, size: int):
    name = {"bold": "Pretendard-Bold.otf", "semi": "Pretendard-SemiBold.otf", "med": "Pretendard-Medium.otf"}[weight]
    return ImageFont.truetype(os.path.join(FONT_DIR, name), size)


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt, max_w: int):
    words = text.split(" ")
    lines, cur = [], ""
    for w in words:
        cand = (cur + " " + w).strip()
        if draw.textlength(cand, font=fnt) <= max_w:
            cur = cand
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def make_preview_sheet():
    manifest = json.load(open(os.path.join(VIDEO, "video_manifest.json"), encoding="utf-8"))
    W, H = 1920, 1080
    im = Image.new("RGB", (W, H), PAPER)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 8], fill=INK)

    d.text((56, 34), "청구전 · 9:16 실녹화 미리보기", font=font("bold", 46), fill=INK)
    d.text(
        (56, 96),
        "390×844 모바일 뷰포트 실제 조작 녹화  ·  출력 1080×1920 (9:16 종이색 여백 패딩 96px)  ·  30fps CFR  ·  H.264 yuv420p  ·  2026-12-29",
        font=font("med", 22),
        fill=INK_SOFT,
    )
    d.text((56, 130), "S-04 익명 가상 샘플 · 가상 샘플 · 실제 보험금 계산 아님 · 출처: GenRank.com (푸터 상시 표기)", font=font("med", 22), fill=INK_SOFT)
    d.line([56, 166, W - 56, 166], fill=INK, width=2)

    steps = [
        ("step1.png", "① 익명 증권·약관 → 예상 수령액", "샘플 증권 S-01→S-02→S-03→S-04 선택 · 질병 ‘익명 외래 진료 샘플(가상)’ · 가상약관 제3조 1항 패널 열기 · 예상 208,403원", "slot_app_step1.mp4"),
        ("step2.png", "② 영수증 230,220원 → 세부 항목 → 예상 수령액", "총액 427,665원 · 공단부담 197,445원 · 환자부담 230,220원 · 세부 6항목(진찰료·검사료·영상진단료·CT진단료·선별급여·끝수처리) 합계 0원 오차", "slot_app_step2.mp4"),
        ("step3.png", "③ 지급내역서 대조 · 차액 · 재청구 문구 복사", "예상 208,403 → 실지급 167,986 · 차액 −40,417원 · 실손(비급여) 과소 · 정액(통원 1회당) 누락 · ‘복사됨’ + 재청구 문구", "slot_app_step3.mp4"),
        ("step4.png", "④ 보장분석 — 한도·남은 한도·빈틈 담보", "실손 급여 4,612,000원 · 실손 비급여 1,903,600원 · 정액 510,000원 남음 · 빈틈 담보 입원일당·수술비 0원 · 3일 입원 가상 시나리오", "slot_app_step4.mp4"),
    ]
    fw, fh = 372, 661  # 9:16
    gap = 36
    total_w = 4 * fw + 3 * gap
    x0 = (W - total_w) // 2
    y0 = 186
    for i, (snap, title, desc, clip) in enumerate(steps):
        x = x0 + i * (fw + gap)
        img = Image.open(os.path.join(SHOTS, snap)).convert("RGB").resize((fw, fh), Image.LANCZOS)
        d.rectangle([x - 1, y0 - 1, x + fw, y0 + fh], outline=RULE, width=1)
        im.paste(img, (x, y0))
        d.rectangle([x, y0, x + 70, y0 + 4], fill=INK)
        ty = y0 + fh + 10
        for line in wrap(d, title, font("bold", 19), fw)[:2]:
            d.text((x, ty), line, font=font("bold", 19), fill=INK)
            ty += 25
        ty += 2
        for line in wrap(d, desc, font("med", 15), fw)[:3]:
            d.text((x, ty), line, font=font("med", 15), fill=INK_SOFT)
            ty += 20
        dur = manifest.get(f"step{i + 1}", {}).get("duration_sec", "?")
        d.text((x, y0 + fh - 26), f"{clip} · {dur}s", font=font("semi", 14), fill=(255, 255, 255))

    d.line([56, H - 96, W - 56, H - 96], fill=RULE, width=2)
    all_item = manifest.get("all", {})
    d.text(
        (56, H - 78),
        f"통합본 slot_app_all_4steps.mp4 · {all_item.get('duration_sec', '?')}s · {all_item.get('width')}×{all_item.get('height')} · {all_item.get('nb_frames')} frames · MD5 {all_item.get('md5', '')[:8]}…   |   개별 클립 4종 + 통합본 1종 = 5종 (video/)",
        font=font("semi", 19),
        fill=INK,
    )
    d.text((56, H - 46), "원본 프레임 780×1688 (390×844 · deviceScaleFactor 2) → 888×1920 확대 후 1080×1920 종이색(#F6F5F1) 패딩 · 왜곡·늘어남 없음 · 가상 샘플 데이터만 사용", font=font("med", 17), fill=INK_FAINT)
    out = os.path.join(SHOTS, "preview_sheet.png")
    im.save(out)
    print("saved", out, im.size)


def make_fix_sheet():
    W = 1720
    rows = [
        (
            "① 상단 메뉴(390×844) — 가로 스크롤·잘림 → 축약 라벨 + 줄바꿈 허용(잘림 0)",
            os.path.join(OLD_SHOTS, "home-390.png"),
            os.path.join(SHOTS, "home-390-fixed.png"),
            (0, 0, 390, 92),
            2.0,
        ),
        (
            "② 증권 <select> (390×844, /verify) — 끝 글자 잘림 → 옵션 라벨 간결화(ID·증권명) + 제품명·요약은 아래 안내 줄",
            os.path.join(OLD_SHOTS, "verify-390.png"),
            os.path.join(SHOTS, "verify-390-fixed.png"),
            (0, 330, 390, 500),
            2.0,
        ),
        (
            "③ /ranking/insurance 좌측 대조 표(1280) — 지급 ‘0’ → ‘0원’ (+ 모든 금액 셀 ‘원’ 단위 통일)",
            os.path.join(OLD_SHOTS, "ranking-compare-1280.png"),
            os.path.join(SHOTS, "ranking-compare-1280-fixed.png"),
            (0, 150, 470, 400),
            1.0,
        ),
    ]
    pad = 40
    blocks = []
    for title, old, new, box, scale in rows:
        o = Image.open(old).convert("RGB").crop(box)
        n = Image.open(new).convert("RGB").crop(box)
        if scale != 1.0:
            o = o.resize((int(o.width * scale), int(o.height * scale)), Image.LANCZOS)
            n = n.resize((int(n.width * scale), int(n.height * scale)), Image.LANCZOS)
        blocks.append((title, o, n))

    dummy = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    H = pad
    for title, o, n in blocks:
        H += 44 + max(o.height, n.height) + 24
    im = Image.new("RGB", (W, H), PAPER)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 8], fill=INK)
    d.text((pad, 22), "청구전 · UI 수정 전/후 (390×844 · 1280) — 2026-12-29", font=font("bold", 30), fill=INK)
    y = 78
    for title, o, n in blocks:
        d.text((pad, y), title, font=font("bold", 20), fill=INK)
        y += 32
        d.text((pad, y), "수정 전", font=font("semi", 17), fill=RED)
        d.text((pad + o.width + 60, y), "수정 후", font=font("semi", 17), fill=GREEN)
        y += 24
        d.rectangle([pad - 1, y - 1, pad + o.width, y + o.height], outline=RULE)
        im.paste(o, (pad, y))
        nx = pad + o.width + 60
        d.rectangle([nx - 1, y - 1, nx + n.width, y + n.height], outline=RULE)
        im.paste(n, (nx, y))
        y += max(o.height, n.height) + 24
    out = os.path.join(SHOTS, "ui_fix_before_after.png")
    im.save(out)
    print("saved", out, im.size)


if __name__ == "__main__":
    make_preview_sheet()
    make_fix_sheet()
