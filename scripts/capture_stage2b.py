#!/usr/bin/env python3
"""청구전 2단계b — UI 수정 검증·캡처 + S-04 익명 시나리오 + 9:16 실녹화.

실행 전: npm run build && next start -H 127.0.0.1 -p 4318
실행:
  LD_LIBRARY_PATH=<playwright 의존 라이브러리 경로> python3 scripts/capture_stage2b.py verify
  LD_LIBRARY_PATH=<playwright 의존 라이브러리 경로> python3 scripts/capture_stage2b.py video
  LD_LIBRARY_PATH=<playwright 의존 라이브러리 경로> python3 scripts/capture_stage2b.py all
결과: downloads/cheonggujeon_stage2b_2026-12-29/{checks.json, screenshots/, video/, _raw/}
"""
from __future__ import annotations

import base64
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

BASE = os.environ.get("CHONGGUJEON_BASE", "http://127.0.0.1:4318")
OUT_ROOT = "/workspace/downloads/cheonggujeon_stage2b_2026-12-29"
SHOTS = os.path.join(OUT_ROOT, "screenshots")
VIDEO = os.path.join(OUT_ROOT, "video")
RAW = os.path.join(OUT_ROOT, "_raw_frames")
EXE = "/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"

VIEWPORTS = [("390", 390, 844), ("1280", 1280, 800), ("1440", 1440, 900)]
FOCUS_Q = "financial-insurance-best-general-3"
OTHER_Q = "trusted-insurance-companies-ko"
BRAND_KB = urllib.parse.quote("kb손보")

LAYOUT_CHECK_JS = r"""
() => {
  const innerWidth = window.innerWidth;
  const doc = document.documentElement;
  const pageOverflow = doc.scrollWidth - innerWidth;

  function insideScrollable(el) {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const cs = getComputedStyle(node);
      if (["auto", "scroll"].includes(cs.overflowX) || ["auto", "scroll"].includes(cs.overflowY)) return true;
      node = node.parentElement;
    }
    return false;
  }

  const clipped = [];
  const offscreen = [];
  for (const el of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const text = (el.innerText || "").trim();
    if (text && (cs.overflowX === "hidden" || cs.overflowX === "clip") && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !insideScrollable(el)) {
      clipped.push({ type: "x", tag: el.tagName, cls: String(el.className).slice(0, 60), sw: el.scrollWidth, cw: el.clientWidth, text: text.slice(0, 50) });
    }
    if (text && (cs.overflowY === "hidden" || cs.overflowY === "clip") && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0) {
      clipped.push({ type: "y", tag: el.tagName, cls: String(el.className).slice(0, 60), sh: el.scrollHeight, ch: el.clientHeight, text: text.slice(0, 50) });
    }
    if (rect.right > innerWidth + 1 && rect.width > 0 && !insideScrollable(el) && cs.position !== "fixed") {
      offscreen.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), right: Math.round(rect.right), text: text.slice(0, 40) });
    }
  }

  // 네이티브 <select>: 선택된 옵션 텍스트가 실제로 다 들어가는지 캔버스로 잰다.
  const cvs = document.createElement("canvas");
  const ctx = cvs.getContext("2d");
  const selects = [];
  for (const sel of document.querySelectorAll("select")) {
    const cs = getComputedStyle(sel);
    if (cs.display === "none") continue;
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const text = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent.trim() : "";
    const tw = ctx.measureText(text).width;
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const arrow = 18;
    const avail = sel.clientWidth - padL - padR - arrow;
    selects.push({ id: sel.id, text, textWidth: Math.ceil(tw), avail: Math.ceil(avail), fits: tw <= avail });
  }

  // 상단 메뉴: 스크롤 영역 없이 모든 항목이 메뉴 박스 안에 들어오는지
  const nav = document.querySelector(".nav");
  let navInfo = null;
  if (nav) {
    const nr = nav.getBoundingClientRect();
    const links = [...nav.querySelectorAll("a")].map((a) => {
      const r = a.getBoundingClientRect();
      return { t: a.innerText.trim(), left: Math.round(r.left), right: Math.round(r.right), inNav: r.left >= nr.left - 1 && r.right <= nr.right + 1 };
    });
    const rows = new Set([...nav.querySelectorAll("a")].map((a) => Math.round(a.getBoundingClientRect().top))).size;
    navInfo = {
      scrollW: nav.scrollWidth,
      clientW: nav.clientWidth,
      overflowX: getComputedStyle(nav).overflowX,
      rows,
      links,
      allInside: links.every((l) => l.inNav) && nav.scrollWidth <= nav.clientWidth + 1,
    };
  }

  return {
    innerWidth,
    pageOverflow,
    clipped: clipped.slice(0, 20),
    clippedCount: clipped.length,
    offscreen: offscreen.slice(0, 20),
    offscreenCount: offscreen.length,
    selects,
    selectsAllFit: selects.every((s) => s.fits),
    nav: navInfo,
    hasCredit: document.body.innerText.includes("출처: GenRank.com"),
    hasIndexDisclaimer: document.body.innerText.includes("AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다"),
    hasSampleDisclaimer: document.body.innerText.includes("가상 샘플 데이터만 사용합니다"),
    title: document.title,
    bodyHeight: document.body.scrollHeight,
  };
}
"""


def fetch_html(path: str) -> str:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(BASE + path, timeout=30) as resp:
        return resp.read().decode("utf-8", "replace")


def check_ssr():
    cases = {
        "/": ["출처: GenRank.com", "43,100원", "36,700원", "KB손보", "2026-53주", "가상 증권 4종"],
        "/calc?sample=S-01&demo=1": ["출처: GenRank.com", "43,100원", "가상 샘플 약관", "S-01 · KB손보(가상 샘플)"],
        "/calc?sample=S-04&demo=1": ["출처: GenRank.com", "208,403원", "427,665원", "197,445원", "230,220원", "154,143원", "−86원", "가상 샘플 · 실제 보험금 계산 아님"],
        "/verify?sample=S-04&demo=1": ["출처: GenRank.com", "208,403", "지급 합계 167,986원", "S-04 · 익명 가상 증권"],
        "/verify?sample=S-01&demo=1": ["출처: GenRank.com", "43,100", "지급 합계 36,700원", "S-01 · KB손보(가상 샘플)"],
        "/coverage?sample=S-04": ["출처: GenRank.com", "7,025,600", "실손(급여 본인부담)", "정액(통원 1회당)"],
        "/ranking/insurance": ["출처: GenRank.com", "340.8", "261.4", "인용 출처 구성"],
        "/ranking/insurance?sample=S-04": ["출처: GenRank.com", "43,100원", "S-01"],  # 브랜드 없는 S-04 는 S-01 로 fallback
        f"/ranking/insurance/{FOCUS_Q}": ["출처: GenRank.com", "60.4", "consumer.knia.or.kr"],
        f"/ranking/insurance/{OTHER_Q}": ["출처: GenRank.com", "삼성화재", "현대해상"],
        f"/insurer/{BRAND_KB}": ["출처: GenRank.com", "KB손보", "261.4"],
        "/guide": ["출처: GenRank.com", "가상 샘플 증권 4종", "S-04", "P-04"],
        "/robots.txt": ["Allow: /", "Sitemap: https://cheonggujeon.vercel.app/sitemap.xml"],
        "/sitemap.xml": ["/ranking/insurance", "/insurer/"],
        "/api/health": ["2026-53", "cheonggujeon"],
    }
    results = {}
    for path, needles in cases.items():
        try:
            html = fetch_html(path)
            missing = [n for n in needles if n not in html]
            results[path] = {"ok": len(missing) == 0, "missing": missing, "bytes": len(html)}
        except Exception as exc:  # noqa: BLE001
            results[path] = {"ok": False, "error": str(exc)}
    for path in ["/", "/ranking/insurance", "/calc?sample=S-04&demo=1"]:
        html = fetch_html(path)
        results.setdefault(path, {})
        results[path]["noindexAbsent"] = "noindex" not in html.lower()
    return results


def verify():
    os.makedirs(SHOTS, exist_ok=True)
    report = {"ssr": check_ssr(), "viewports": {}, "console": [], "interactions": {}, "errors": []}
    S04_TEXT_NEEDLES = ["427,665원", "197,445원", "230,220원", "208,403원", "11,950원", "154,143원", "6,475원", "13,810원", "43,928원", "−86원"]

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=EXE,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-proxy-server"],
        )

        for label, width, height in VIEWPORTS:
            context = browser.new_context(
                viewport={"width": width, "height": height},
                device_scale_factor=1,
                locale="ko-KR",
                permissions=["clipboard-read", "clipboard-write"],
            )
            vp_result = {"pages": {}, "checks": {}}
            page = context.new_page()
            page.set_default_timeout(20000)

            def attach(page_obj, name):
                page_obj.on("console", lambda msg: report["console"].append({"vp": label, "page": name, "type": msg.type, "text": msg.text}) if msg.type in ("error",) else None)
                page_obj.on("pageerror", lambda err: report["errors"].append({"vp": label, "page": name, "error": str(err)}))

            attach(page, "main")

            def visit(name, path, shot=False, wait_ms=350):
                page.goto(BASE + path, wait_until="load")
                page.wait_for_timeout(wait_ms)
                metrics = page.evaluate(LAYOUT_CHECK_JS)
                vp_result["pages"][name] = metrics
                if shot:
                    page.evaluate("window.scrollTo(0, 0)")
                    page.wait_for_timeout(120)
                    page.screenshot(path=os.path.join(SHOTS, f"{name}-{label}.png"), full_page=True)
                return metrics

            # 첫 화면 / 예상 수령액 S-01 / S-04
            visit("home", "/", shot=(label == "390"))
            if label == "390":
                os.replace(os.path.join(SHOTS, "home-390.png"), os.path.join(SHOTS, "home-390-fixed.png"))
            visit("calc-s01", "/calc?sample=S-01&demo=1", shot=(label in ("1280",)))
            visit("calc-s04", "/calc?sample=S-04&demo=1", shot=(label in ("390", "1280")))

            if label == "390":
                # S-01 기존 상호작용 재검증 (회귀)
                page.goto(BASE + "/calc?sample=S-01&demo=1", wait_until="load")
                page.wait_for_timeout(300)
                before = page.locator(".amountBig").inner_text()
                page.select_option("#disease-select", "gastritis")
                page.wait_for_timeout(200)
                after_gastritis = page.locator(".amountBig").inner_text()
                page.select_option("#sample-select", "S-02")
                page.wait_for_timeout(200)
                after_s02 = page.locator(".amountBig").inner_text()
                page.click(".clauseTrigger >> nth=0")
                page.wait_for_timeout(150)
                clause_visible = page.locator(".clauseBox").count() > 0

                # S-04: 정책 선택 → 익명 질병·영수증·계산 확인
                page.goto(BASE + "/calc?sample=S-01&demo=1", wait_until="load")
                page.wait_for_timeout(300)
                page.focus("#sample-select")
                page.keyboard.press("ArrowDown")
                page.wait_for_timeout(200)
                v_s02 = page.locator(".amountBig").inner_text()
                page.keyboard.press("ArrowDown")
                page.wait_for_timeout(200)
                v_s03 = page.locator(".amountBig").inner_text()
                page.keyboard.press("ArrowDown")
                page.wait_for_timeout(250)
                v_s04 = page.locator(".amountBig").inner_text()
                sel_text = page.locator("#sample-select option:checked").inner_text()
                dis_text = page.locator("#disease-select option:checked").inner_text()
                body_text = page.locator("main").inner_text()
                needles_ok = {n: (n in body_text) for n in S04_TEXT_NEEDLES}
                page.click(".clauseTrigger >> nth=0")
                page.wait_for_timeout(200)
                clause_title = page.locator(".clauseBox .clauseTitle").inner_text() if page.locator(".clauseBox").count() > 0 else ""
                clause_text = page.locator(".clauseBox p").first.inner_text() if page.locator(".clauseBox").count() > 0 else ""
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(150)
                page.screenshot(path=os.path.join(SHOTS, "calc-s04-clause-390.png"), full_page=True)

                # S-04 지급 검증
                page.goto(BASE + "/verify?sample=S-04&demo=1", wait_until="load")
                page.wait_for_timeout(300)
                page.get_by_role("button", name="대조하기").click()
                page.wait_for_timeout(350)
                headline_s04 = page.locator(".resultHeadline").inner_text()
                detail_s04 = page.locator(".resultDetail").inner_text()
                rows_s04 = page.locator("div[aria-live='polite'] table tbody tr").all_inner_texts()
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(150)
                page.screenshot(path=os.path.join(SHOTS, "verify-s04-390.png"), full_page=True)
                page.get_by_role("button", name="재청구 문구 복사").click()
                page.wait_for_timeout(400)
                copied_s04 = page.get_by_role("button", name="복사됨").count() > 0
                try:
                    clip_s04 = page.evaluate("navigator.clipboard.readText()")
                except Exception:  # noqa: BLE001
                    clip_s04 = ""
                page.screenshot(path=os.path.join(SHOTS, "verify-s04-copied-390.png"), full_page=True)

                # S-04 보장분석
                page.goto(BASE + "/coverage?sample=S-04", wait_until="load")
                page.wait_for_timeout(300)
                cov_rows = page.locator("table.table tbody tr").all_inner_texts()
                cov_text = page.locator("main").inner_text()
                page.get_by_role("button", name="입원·수술이 드는 순간 보기").click()
                page.wait_for_timeout(250)
                scenario_text = page.locator("main").inner_text()
                page.screenshot(path=os.path.join(SHOTS, "coverage-s04-scenario-390.png"), full_page=True)

                report["interactions"]["calc_s01_regression"] = {
                    "default": before,
                    "after_gastritis": after_gastritis,
                    "after_sample_s02": after_s02,
                    "clause_visible": clause_visible,
                }
                report["interactions"]["calc_s04"] = {
                    "via_arrow_s02": v_s02,
                    "via_arrow_s03": v_s03,
                    "via_arrow_s04": v_s04,
                    "select_text": sel_text,
                    "disease_text": dis_text,
                    "needles": needles_ok,
                    "clause_title": clause_title,
                    "clause_text": clause_text,
                }
                report["interactions"]["verify_s04"] = {
                    "headline": headline_s04,
                    "detail": detail_s04,
                    "rows": rows_s04,
                    "copied_button": "복사됨" if copied_s04 else "실패",
                    "clipboard": clip_s04,
                }
                report["interactions"]["coverage_s04"] = {
                    "rows": cov_rows,
                    "has_zero_gap": "0원" in scenario_text,
                    "gap_names": ["입원일당", "수술비"],
                    "gap_count_2": "없는 담보 2개" in cov_text,
                }

            # 지급 검증 S-01 (기존 캡처 재현) / S-04
            page.goto(BASE + "/verify?sample=S-01&demo=1", wait_until="load")
            page.wait_for_timeout(300)
            page.get_by_role("button", name="대조하기").click()
            page.wait_for_timeout(300)
            vp_result["pages"]["verify-s01"] = page.evaluate(LAYOUT_CHECK_JS)
            if label == "390":
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(120)
                page.screenshot(path=os.path.join(SHOTS, "verify-390-fixed.png"), full_page=True)

            page.goto(BASE + "/verify?sample=S-04&demo=1", wait_until="load")
            page.wait_for_timeout(300)
            page.get_by_role("button", name="대조하기").click()
            page.wait_for_timeout(300)
            vp_result["pages"]["verify-s04"] = page.evaluate(LAYOUT_CHECK_JS)
            if label == "1280":
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(120)
                page.screenshot(path=os.path.join(SHOTS, "verify-s04-1280.png"), full_page=True)

            # 보장분석 S-04
            page.goto(BASE + "/coverage?sample=S-04", wait_until="load")
            page.wait_for_timeout(250)
            vp_result["pages"]["coverage-s04"] = page.evaluate(LAYOUT_CHECK_JS)
            if label == "1280":
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(120)
                page.screenshot(path=os.path.join(SHOTS, "coverage-s04-1280.png"), full_page=True)

            # GenRank 비교 뷰
            visit("ranking", "/ranking/insurance?sample=S-01")
            try:
                page.add_style_tag(content=".siteHeader{position:static !important}")
                page.locator(".compareGrid").first.screenshot(path=os.path.join(SHOTS, f"ranking-compare-{label}-fixed.png"))
                page.reload(wait_until="load")
                page.wait_for_timeout(300)
            except Exception as exc:  # noqa: BLE001
                report["errors"].append({"vp": label, "page": "ranking-compare-shot", "error": str(exc)})
            if label == "390":
                cell_text = page.locator(".compareGrid table").first.inner_text()
                report["interactions"]["ranking_compare_cells"] = {
                    "has_0원": "0원" in cell_text,
                    "has_13600원": "13,600원" in cell_text,
                    "no_bare_zero": "\n0\n" not in ("\n" + cell_text + "\n") and " 0 " not in cell_text,
                }

            visit("question-focus", f"/ranking/insurance/{FOCUS_Q}")
            visit("question-other", f"/ranking/insurance/{OTHER_Q}")
            visit("insurer-kb", f"/insurer/{BRAND_KB}")
            visit("guide", "/guide")

            vp_result["console_errors"] = [c for c in report["console"] if c["vp"] == label]
            vp_result["page_errors"] = [e for e in report["errors"] if e["vp"] == label]
            report["viewports"][label] = vp_result
            context.close()

        browser.close()

    with open(os.path.join(OUT_ROOT, "checks.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)

    problems = []
    for label, vp in report["viewports"].items():
        for name, m in vp["pages"].items():
            if m["pageOverflow"] > 1:
                problems.append(f"{label} {name}: pageOverflow {m['pageOverflow']}px")
            if m["clippedCount"] > 0:
                problems.append(f"{label} {name}: clipped {m['clippedCount']} {m['clipped'][:2]}")
            if m["offscreenCount"] > 0:
                problems.append(f"{label} {name}: offscreen {m['offscreenCount']} {m['offscreen'][:2]}")
            if not m["selectsAllFit"]:
                problems.append(f"{label} {name}: select cut {[s for s in m['selects'] if not s['fits']]}")
            if m["nav"] and not m["nav"]["allInside"]:
                problems.append(f"{label} {name}: nav cut {m['nav']}")
            if not m["hasCredit"]:
                problems.append(f"{label} {name}: 출처: GenRank.com 없음")
            if not m["hasIndexDisclaimer"]:
                problems.append(f"{label} {name}: AI 언급 지수 고지 없음")
    for c in report["console"]:
        problems.append(f"console error {c}")
    for e in report["errors"]:
        problems.append(f"page error {e}")
    for path, res in report["ssr"].items():
        if not res.get("ok"):
            problems.append(f"SSR {path}: {res}")
        if res.get("noindexAbsent") is False:
            problems.append(f"SSR {path}: noindex found")
    print(json.dumps({"interactions": report["interactions"], "problems": problems}, ensure_ascii=False, indent=2))
    print("screenshots:", len(os.listdir(SHOTS)))
    return 0 if not problems else 1


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "verify"
    if mode in ("verify", "all"):
        rc = verify()
        if rc != 0:
            sys.exit(rc)
    if mode in ("video", "all"):
        from stage2b_video import record_all  # 같은 scripts 폴더

        record_all(BASE, EXE, OUT_ROOT, RAW, VIDEO, SHOTS)
