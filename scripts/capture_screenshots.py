#!/usr/bin/env python3
"""청구전 로컬 서버 Playwright 검증·캡처 스크립트.

실행 전: npm run build && npx next start -p 4317
실행: LD_LIBRARY_PATH=<playwright 의존 라이브러리 경로> python3 scripts/capture_screenshots.py
결과: downloads/cheonggujeon_stage2_2026-12-29/screenshots/*.png, checks.json
"""
from __future__ import annotations

import json
import os
import sys
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

BASE = os.environ.get("CHONGGUJEON_BASE", "http://127.0.0.1:4317")
OUT_ROOT = "/workspace/downloads/cheonggujeon_stage2_2026-12-29"
SHOTS = os.path.join(OUT_ROOT, "screenshots")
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
  return {
    innerWidth,
    pageOverflow,
    clipped: clipped.slice(0, 20),
    clippedCount: clipped.length,
    offscreen: offscreen.slice(0, 20),
    offscreenCount: offscreen.length,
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
    """첫 HTML(서버 응답)에 데이터·출처 문구가 들어 있는지 확인한다."""
    results = {}
    cases = {
        "/": ["출처: GenRank.com", "43,100원", "36,700원", "KB손보", "2026-53주"],
        "/ranking/insurance": ["출처: GenRank.com", "340.8", "261.4", "consumer.knia.or.kr", "인용 출처 구성"],
        f"/ranking/insurance/{FOCUS_Q}": ["출처: GenRank.com", "60.4", "consumer.knia.or.kr", "KB손보", "ChatGPT"],
        f"/ranking/insurance/{OTHER_Q}": ["출처: GenRank.com", "삼성화재", "삼성생명", "현대해상"],
        f"/insurer/{BRAND_KB}": ["출처: GenRank.com", "KB손보", "261.4", "consumer.knia.or.kr"],
        "/calc": ["출처: GenRank.com", "43,100원", "가상 샘플 약관"],
        "/verify": ["출처: GenRank.com", "43,100", "지급 합계 36,700원"],
        "/coverage": ["출처: GenRank.com", "2,986,400"],
        "/guide": ["출처: GenRank.com", "가상 샘플"],
        "/robots.txt": ["Allow: /", "Sitemap: https://cheonggujeon.vercel.app/sitemap.xml"],
        "/sitemap.xml": ["/ranking/insurance", "/insurer/"],
        "/api/health": ["2026-53", "cheonggujeon"],
    }
    for path, needles in cases.items():
        try:
            html = fetch_html(path)
            missing = [n for n in needles if n not in html]
            results[path] = {"ok": len(missing) == 0, "missing": missing, "bytes": len(html)}
        except Exception as exc:  # noqa: BLE001
            results[path] = {"ok": False, "error": str(exc)}
    # noindex 금지 확인
    for path in ["/", "/ranking/insurance", f"/ranking/insurance/{FOCUS_Q}"]:
        html = fetch_html(path)
        results.setdefault(path, {})
        results[path]["noindexAbsent"] = "noindex" not in html.lower()
    return results


def run():
    os.makedirs(SHOTS, exist_ok=True)
    report = {"ssr": check_ssr(), "viewports": {}, "console": [], "interactions": {}, "errors": []}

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

            def visit(name, path, shot=True, wait_ms=350):
                page.goto(BASE + path, wait_until="load")
                page.wait_for_timeout(wait_ms)
                metrics = page.evaluate(LAYOUT_CHECK_JS)
                vp_result["pages"][name] = metrics
                if shot:
                    page.evaluate("window.scrollTo(0, 0)")
                    page.wait_for_timeout(120)
                    page.screenshot(path=os.path.join(SHOTS, f"{name}-{label}.png"), full_page=True)
                return metrics

            # 1) 첫 화면
            visit("home", "/")

            # 2) 예상 수령액 + 상호작용
            m = visit("calc", "/calc?sample=S-01&demo=1")
            if label == "390":
                expected_before = page.locator(".amountBig").inner_text()
                page.select_option("#disease-select", "gastritis")
                page.wait_for_timeout(200)
                expected_after = page.locator(".amountBig").inner_text()
                page.select_option("#sample-select", "S-02")
                page.wait_for_timeout(200)
                expected_s02 = page.locator(".amountBig").inner_text()
                page.click(".clauseTrigger >> nth=0")
                page.wait_for_timeout(150)
                clause_visible = page.locator(".clauseBox").count() > 0
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(120)
                page.screenshot(path=os.path.join(SHOTS, f"calc-clause-{label}.png"), full_page=True)
                report["interactions"]["calc"] = {
                    "default": expected_before,
                    "after_gastritis": expected_after,
                    "after_sample_s02": expected_s02,
                    "clause_visible": clause_visible,
                }
                vp_result["pages"]["calc"].update({"diseaseChanged": expected_before != expected_after, "clauseVisible": clause_visible})

            # 3) 지급 검증 (대조하기 클릭 후 캡처)
            page.goto(BASE + "/verify?sample=S-01&demo=1", wait_until="load")
            page.wait_for_timeout(300)
            page.get_by_role("button", name="대조하기").click()
            page.wait_for_timeout(300)
            vp_result["pages"]["verify"] = page.evaluate(LAYOUT_CHECK_JS)
            page.evaluate("window.scrollTo(0, 0)")
            page.wait_for_timeout(120)
            page.screenshot(path=os.path.join(SHOTS, f"verify-{label}.png"), full_page=True)
            if label == "390":
                headline = page.locator(".resultHeadline").inner_text()
                # 잘못된 형식 오류 안내 확인
                page.fill("#statement-textarea", "어제 병원 갔다왔는데 3만원 들어왔어요")
                page.get_by_role("button", name="대조하기").click()
                page.wait_for_timeout(200)
                error_visible = page.locator(".notice").count() > 0 and "샘플 형식과 달라" in page.locator(".notice").inner_text()
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(120)
                page.screenshot(path=os.path.join(SHOTS, f"verify-error-{label}.png"), full_page=True)
                page.get_by_role("button", name="샘플 지급내역서 채우기").click()
                page.get_by_role("button", name="대조하기").click()
                page.wait_for_timeout(200)
                page.get_by_role("button", name="재청구 문구 복사").click()
                page.wait_for_timeout(400)
                copied_ok = page.get_by_role("button", name="복사됨").count() > 0
                try:
                    clip = page.evaluate("navigator.clipboard.readText()")
                except Exception:  # noqa: BLE001
                    clip = ""
                report["interactions"]["verify"] = {
                    "headline": headline,
                    "error_notice": error_visible,
                    "copied_button": "복사됨" if copied_ok else "실패",
                    "clipboard": clip,
                }

            # 4) 보장분석 (시나리오 열기)
            page.goto(BASE + "/coverage?sample=S-01", wait_until="load")
            page.wait_for_timeout(250)
            page.get_by_role("button", name="입원·수술이 드는 순간 보기").click()
            page.wait_for_timeout(250)
            vp_result["pages"]["coverage"] = page.evaluate(LAYOUT_CHECK_JS)
            page.evaluate("window.scrollTo(0, 0)")
            page.wait_for_timeout(120)
            page.screenshot(path=os.path.join(SHOTS, f"coverage-{label}.png"), full_page=True)
            if label == "390":
                scenario_text = page.locator("main").inner_text()
                page.select_option("#coverage-sample-select", "S-02")
                page.wait_for_timeout(200)
                s02_text = page.locator("main").inner_text()
                report["interactions"]["coverage"] = {
                    "scenario_has_zero": "0원" in scenario_text,
                    "s02_gap_count_3": "없는 담보 3개" in s02_text,
                }

            # 5) GenRank 비교 뷰
            visit("ranking", "/ranking/insurance?sample=S-01")
            try:
                page.add_style_tag(content=".siteHeader{position:static !important}")
                page.locator(".compareGrid").first.screenshot(path=os.path.join(SHOTS, f"ranking-compare-{label}.png"))
                page.reload(wait_until="load")
                page.wait_for_timeout(300)
            except Exception as exc:  # noqa: BLE001
                report["errors"].append({"vp": label, "page": "ranking-compare-shot", "error": str(exc)})
            if label == "390":
                page.goto(BASE + "/ranking/insurance?sample=S-02", wait_until="load")
                page.wait_for_timeout(250)
                txt = page.locator("main").inner_text()
                report["interactions"]["ranking_s02"] = {"has_38400": "38,400원" in txt, "has_hyundai": "현대해상" in txt}
            visit("question-focus", f"/ranking/insurance/{FOCUS_Q}")
            try:
                page.add_style_tag(content=".siteHeader{position:static !important}")
                page.locator(".compareGrid").first.screenshot(path=os.path.join(SHOTS, f"question-focus-compare-{label}.png"))
                page.reload(wait_until="load")
                page.wait_for_timeout(300)
            except Exception as exc:  # noqa: BLE001
                report["errors"].append({"vp": label, "page": "question-compare-shot", "error": str(exc)})
            visit("question-other", f"/ranking/insurance/{OTHER_Q}")
            visit("insurer-kb", f"/insurer/{BRAND_KB}")
            visit("guide", "/guide")

            # 콘솔 에러 수집용
            vp_result["console_errors"] = [c for c in report["console"] if c["vp"] == label]
            vp_result["page_errors"] = [e for e in report["errors"] if e["vp"] == label]
            report["viewports"][label] = vp_result
            context.close()

        browser.close()

    with open(os.path.join(OUT_ROOT, "checks.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)

    # 요약 출력
    problems = []
    for label, vp in report["viewports"].items():
        for name, m in vp["pages"].items():
            if m["pageOverflow"] > 1:
                problems.append(f"{label} {name}: pageOverflow {m['pageOverflow']}px")
            if m["clippedCount"] > 0:
                problems.append(f"{label} {name}: clipped {m['clippedCount']} {m['clipped'][:2]}")
            if m["offscreenCount"] > 0:
                problems.append(f"{label} {name}: offscreen {m['offscreenCount']} {m['offscreen'][:2]}")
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
    sys.exit(run())
