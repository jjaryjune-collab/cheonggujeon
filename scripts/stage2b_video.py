#!/usr/bin/env python3
"""청구전 2단계b — 9:16 실녹화 (390×844 모바일 뷰포트 · 780×1688 프레임 캡처 → 1080×1920 패딩).

Playwright chromium으로 390×844 뷰포트(device_scale_factor=2)를 실제로 조작(마우스 이동·클릭·키보드·
스크롤)하면서 CDP Page.captureScreenshot(clip scale 2)로 780×1688 PNG 프레임을 실시간 ~19fps로 모아
ffmpeg으로 9:16 1080×1920 H.264 yuv420p 30fps CFR MP4로 인코딩한다.

사용(단독 실행): LD_LIBRARY_PATH=<playwright 의존 라이브러리 경로> python3 scripts/stage2b_video.py [step1|step2|step3|step4|all]
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

VIEW_W, VIEW_H = 390, 844
RAW_W, RAW_H = 780, 1688
OUT_W, OUT_H = 1080, 1920
PAD_COLOR = "0xF6F5F1"  # 종이색 배경 패딩
SCALED_W = 888  # 780 × 1920/1688 = 887.2 → 짝수 888
PAD_X = (OUT_W - SCALED_W) // 2  # 96

# 화면에 보이는 마우스 포인터 + 클릭 잔물결 (Playwright 영상에는 OS 커서가 찍히지 않아 주입)
CURSOR_JS = r"""
(() => {
  const install = () => {
    if (document.getElementById('__demo_cursor')) return;
    const mk = (id, css) => { const d = document.createElement('div'); d.id = id; Object.assign(d.style, css); document.documentElement.appendChild(d); return d; };
    const base = { position: 'fixed', left: '0', top: '0', width: '30px', height: '30px', marginLeft: '-15px', marginTop: '-15px',
      borderRadius: '50%', pointerEvents: 'none', opacity: '0', transform: 'translate(-200px,-200px)', zIndex: '2147483647' };
    const cur = mk('__demo_cursor', Object.assign({}, base, { border: '2px solid rgba(17,18,17,0.9)', background: 'rgba(255,255,255,0.6)', boxShadow: '0 1px 5px rgba(0,0,0,0.35)', transition: 'opacity .12s linear' }));
    const rip = mk('__demo_ripple', Object.assign({}, base, { border: '2px solid rgba(17,18,17,0.75)', background: 'rgba(17,18,17,0.22)', zIndex: '2147483646' }));
    window.addEventListener('mousemove', (e) => {
      cur.style.opacity = '1';
      cur.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    }, true);
    window.addEventListener('mousedown', (e) => {
      cur.style.opacity = '1';
      cur.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      try {
        rip.animate([
          { transform: `translate(${e.clientX}px, ${e.clientY}px) scale(0.55)`, opacity: 0.9 },
          { transform: `translate(${e.clientX}px, ${e.clientY}px) scale(2.1)`, opacity: 0 },
        ], { duration: 420, easing: 'ease-out' });
      } catch (err) {}
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
  else install();
})();
"""


def ease_io(p: float) -> float:
    p = max(0.0, min(1.0, p))
    return 2 * p * p if p < 0.5 else 1 - pow(-2 * p + 2, 2) / 2


class Clip:
    """한 클립의 프레임 캡처 + 연출(커서 이동·스크롤·클릭)을 실시간으로 진행한다."""

    def __init__(self, page, cdp, frames_dir: str):
        self.page = page
        self.cdp = cdp
        self.dir = frames_dir
        os.makedirs(frames_dir, exist_ok=True)
        for f in os.listdir(frames_dir):
            os.remove(os.path.join(frames_dir, f))
        self.idx = 0
        self.times: list[float] = []
        self.cx = 300.0
        self.cy = 180.0
        self.scroll_y = 0.0

    # ---- 캡처 ----
    def shot(self):
        # CDP clip(0,0) 은 스크롤 후 빈 화면을 돌려주므로, 뷰포트 스크릴샷을 그대로 잡는 Playwright screenshot(DSF 2 → 780×1688)을 쓴다.
        path = os.path.join(self.dir, f"f{self.idx:05d}.png")
        self.page.screenshot(path=path)
        self.times.append(time.time())
        self.idx += 1

    # ---- 기본 루프 ----
    def run(self, duration: float, tick=None):
        start = time.time()
        while True:
            elapsed = time.time() - start
            if elapsed >= duration:
                break
            if tick:
                tick(min(1.0, elapsed / duration), elapsed)
            self.shot()
            time.sleep(0.003)

    def wait(self, seconds: float, tick=None):
        self.run(seconds, tick)

    def scroll_to(self, target: float, duration: float = 0.9, tick=None):
        start_y = float(self.page.evaluate("window.scrollY"))
        target = max(0.0, min(target, float(self.page.evaluate("document.documentElement.scrollHeight - window.innerHeight"))))

        def t(p, _e):
            y = start_y + (target - start_y) * ease_io(p)
            self.page.evaluate("(y) => window.scrollTo({ top: y, behavior: 'instant' })", y)
            self.scroll_y = y
            if tick:
                tick(p, _e)

        self.run(duration, t)

    def move_to(self, x: float, y: float, duration: float = 0.45):
        sx, sy = self.cx, self.cy

        def t(p, _e):
            k = ease_io(p)
            nx = sx + (x - sx) * k
            ny = sy + (y - sy) * k
            self.page.mouse.move(nx, ny)
            self.cx, self.cy = nx, ny

        self.run(duration, t)

    def click_at(self, x: float, y: float, move: float = 0.4, settle: float = 0.6):
        self.move_to(x, y, move)
        self.wait(0.12)
        self.page.mouse.click(x, y)
        self.run(settle)

    def click_locator(self, locator, move: float = 0.4, settle: float = 0.6):
        box = locator.bounding_box()
        self.click_at(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, move, settle)

    # ---- DOM 측정 ----
    def doc_top(self, selector: str):
        return self.page.evaluate(
            "(sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return r.top + window.scrollY; }",
            selector,
        )

    def doc_box(self, selector: str):
        return self.page.evaluate(
            "(sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return {top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, h: r.height}; }",
            selector,
        )

    def snap(self, scratch: list):
        """지금 화면(780×1688)을 PNG로 따로 저장."""
        path = os.path.join(self.dir, f"snap_{len(scratch):02d}.png")
        self.page.screenshot(path=path)
        scratch.append(path)
        return path

    # ---- 인코딩 ----
    def encode(self, out_path: str, work_dir: str = None):
        work_dir = work_dir or self.dir
        concat = os.path.join(work_dir, "frames.ffconcat")
        lines = ["ffconcat version 1.0"]
        n = len(self.times)
        for i in range(n):
            dur = (self.times[i + 1] - self.times[i]) if i + 1 < n else 0.04
            dur = max(0.008, min(dur, 0.5))
            lines.append(f"file 'f{i:05d}.png'")
            lines.append(f"duration {dur:.4f}")
        lines.append(f"file 'f{n - 1:05d}.png'")
        with open(concat, "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
        vf = f"fps=30,scale={SCALED_W}:{OUT_H}:flags=lanczos,pad={OUT_W}:{OUT_H}:{PAD_X}:0:color={PAD_COLOR},format=yuv420p"
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", concat,
            "-vf", vf,
            "-c:v", "libx264", "-preset", "slow", "-crf", "17",
            "-profile:v", "high", "-level", "4.1", "-pix_fmt", "yuv420p",
            "-r", "30", "-movflags", "+faststart", out_path,
        ]
        subprocess.run(cmd, check=True, cwd=self.dir)
        return out_path


def new_recording_page(browser):
    context = browser.new_context(
        viewport={"width": VIEW_W, "height": VIEW_H},
        device_scale_factor=2,
        locale="ko-KR",
        permissions=["clipboard-read", "clipboard-write"],
    )
    context.add_init_script(CURSOR_JS)
    page = context.new_page()
    page.set_default_timeout(20000)
    cdp = context.new_cdp_session(page)
    return context, page, cdp


def goto(page, url: str, settle_ms: int = 350):
    page.goto(url, wait_until="load")
    page.wait_for_timeout(settle_ms)


def cursor_init(clip: Clip, start_x: float = 300, start_y: float = 180):
    """페이지 로드 후 마우스를 움직여 커서를 화면에 나타나게 하고, 첫 프레임을 찍는다(녹화 시작점)."""
    clip.cx, clip.cy = start_x, start_y
    clip.page.mouse.move(start_x - 8, start_y - 4)
    clip.page.mouse.move(start_x, start_y)
    clip.page.wait_for_timeout(140)
    clip.shot()


def park_cursor(clip: Clip, x: float = 340, y: float = 24):
    """핵심 캡처 직전에 커서를 상단 헤더의 빈 종이 영역으로 치워 숫자·버튼을 가리지 않게 한다."""
    clip.move_to(x, y, 0.4)
    clip.wait(0.25)


def select_with_arrows(page, clip: Clip, select_id: str, expected: str, pause: float = 0.9):
    """닫힌 <select> 에 포커스를 주고 ArrowDown 으로 값을 바꾼다(화면의 선택 텍스트가 바뀜)."""
    page.evaluate("(id) => document.querySelector(id).focus()", select_id)
    page.keyboard.press("ArrowDown")
    page.wait_for_timeout(40)
    val = page.locator(select_id).input_value()
    if val == expected:
        clip.wait(pause)
        return True
    return False


# ---------------------------------------------------------------------------
# 클립 1: ① 익명 증권·약관 + 항목 선택 → 예상 수령액
# ---------------------------------------------------------------------------
def clip_step1(browser, base, scratch):
    context, page, cdp = new_recording_page(browser)
    clip = Clip(page, cdp, os.path.join(RAW, "step1"))
    goto(page, f"{base}/calc?sample=S-01&demo=1", 450)
    cursor_init(clip)
    clip.wait(1.9)  # 첫 화면: ① 증권·약관 → ③ 예상 수령액, S-01 기본값

    box = page.locator("#sample-select").bounding_box()
    clip.move_to(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, 0.55)
    clip.wait(0.4)

    # S-01 → S-02 → S-03 → S-04 (닫힌 셀렉트에서 ArrowDown; 안 되면 select_option 로 바꾼다)
    ok = select_with_arrows(page, clip, "#sample-select", "S-02", 0.9)
    if not ok:
        page.select_option("#sample-select", "S-02")
        clip.wait(0.9)
    ok = select_with_arrows(page, clip, "#sample-select", "S-03", 0.9)
    if not ok:
        page.select_option("#sample-select", "S-03")
        clip.wait(0.9)
    ok = select_with_arrows(page, clip, "#sample-select", "S-04", 1.0)
    if not ok:
        page.select_option("#sample-select", "S-04")
        clip.wait(1.0)
    assert page.locator("#sample-select").input_value() == "S-04"
    clip.wait(0.5)

    # 결과 표의 가상 약관 조항 버튼으로 스크롤 → 클릭 → 약관 패널 열기
    trig = page.locator(".clauseTrigger").first
    trig_doc = page.evaluate("(el) => el.getBoundingClientRect().top + window.scrollY", trig.element_handle())
    clip.scroll_to(trig_doc - 300, 1.15)
    clip.wait(0.5)
    clip.click_locator(trig, 0.45, 0.55)
    box = clip.doc_box(".clauseBox")
    # 예상 지급액(208,403원) · 표 · 약관 패널이 한 화면에 들어오는 위치로
    target = max(0, box["bottom"] - VIEW_H + 16) if box else 1228
    clip.scroll_to(target, 0.75)
    clip.wait(0.7)
    park_cursor(clip)
    clip.wait(0.5)
    snap = clip.snap(scratch)
    clip.wait(2.6)

    context.close()
    return clip, snap


# ---------------------------------------------------------------------------
# 클립 2: ② 영수증(230,220원) → 세부 항목 → 예상 수령액 계산 결과
# ---------------------------------------------------------------------------
def clip_step2(browser, base, scratch):
    context, page, cdp = new_recording_page(browser)
    clip = Clip(page, cdp, os.path.join(RAW, "step2"))
    goto(page, f"{base}/calc?sample=S-04&demo=1", 450)
    cursor_init(clip)
    clip.wait(1.9)  # S-04 선택된 화면 상단

    receipt = clip.doc_box(".receiptBlock")
    clip.scroll_to(receipt["top"] - 86, 1.05)
    clip.wait(0.4)
    # 커서를 영수증의 환자부담 금액 근처로 살짝 옮겨 시선을 둔다
    box = page.locator(".receiptBlock .amountRow").bounding_box()
    clip.move_to(box["x"] + box["width"] * 0.8, box["y"] + box["height"] * 0.55, 0.5)
    clip.wait(1.7)
    park_cursor(clip)
    clip.wait(0.9)
    snap_receipt = clip.snap(scratch)
    clip.wait(0.6)

    heads = page.evaluate("[...document.querySelectorAll('#calc-result .resultHead')].map(el => el.getBoundingClientRect().top + window.scrollY)")
    result_top = heads[-1] if heads else receipt["bottom"]
    clip.scroll_to(result_top - 86, 0.85)
    clip.wait(0.5)
    box = page.locator(".amountBig").bounding_box()
    clip.move_to(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5, 0.5)
    clip.wait(1.0)
    park_cursor(clip)
    clip.wait(1.5)
    snap_result = clip.snap(scratch)
    clip.wait(1.6)

    context.close()
    return clip, snap_receipt, snap_result


# ---------------------------------------------------------------------------
# 클립 3: ③ 지급내역서 비교·차액 검증·재청구 문구 복사
# ---------------------------------------------------------------------------
def clip_step3(browser, base, scratch):
    context, page, cdp = new_recording_page(browser)
    clip = Clip(page, cdp, os.path.join(RAW, "step3"))
    goto(page, f"{base}/verify?sample=S-04&demo=1", 450)
    cursor_init(clip)
    clip.wait(2.0)  # S-04 · 익명 가상 증권 + P-04 샘플 지급내역서

    compare_btn = page.get_by_role("button", name="대조하기")
    box = compare_btn.bounding_box()
    clip.move_to(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, 0.55)
    clip.wait(0.35)
    clip.click_at(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, 0.05, 0.65)

    res_top = page.evaluate("() => { const el = document.querySelector(\"div[aria-live='polite'] .resultHead\"); return el ? el.getBoundingClientRect().top + window.scrollY : 0; }")
    clip.scroll_to(res_top - 86, 1.05)
    clip.wait(0.5)
    # 핵심 금액(예상 208,403 → 실지급 167,986 · 차액 −40,417)에서 잠시 멈춤
    box = page.locator("div[aria-live='polite'] .amountRow").bounding_box()
    clip.move_to(box["x"] + box["width"] * 0.55, box["y"] + box["height"] * 0.6, 0.55)
    clip.wait(2.2)
    park_cursor(clip)
    clip.wait(1.0)
    snap_result = clip.snap(scratch)
    clip.wait(0.8)

    # 항목별 표까지 살짝 내려 확인
    tbl = page.locator("div[aria-live='polite'] table").bounding_box()
    clip.scroll_to(tbl["y"] + clip.scroll_y - 180, 0.75)
    clip.wait(0.4)
    clip.move_to(120, 360, 0.5)
    clip.wait(2.4)

    # 재청구 문구 복사 버튼 클릭 ("복사됨" 표시는 2.4초 동안만 보이므로 그 안에 미리보기까지 내려 캡처한다)
    copy_btn = page.get_by_role("button", name="재청구 문구 복사")
    cb = copy_btn.bounding_box()
    clip.click_at(cb["x"] + cb["width"] / 2, cb["y"] + cb["height"] / 2, 0.55, 0.35)
    copied = page.get_by_role("button", name="복사됨").count() > 0
    # 복사된 문구 미리보기까지 내려 확인
    prev = page.evaluate("() => { const els = [...document.querySelectorAll(\"div[aria-live='polite'] .reclaimPreview\")]; const el = els[els.length - 1]; if (!el) return null; const r = el.getBoundingClientRect(); return {top: r.top + window.scrollY, bottom: r.bottom + window.scrollY}; }")
    if prev:
        clip.scroll_to(prev["bottom"] - VIEW_H + 40, 0.55)
    clip.wait(0.12)
    park_cursor(clip)
    clip.wait(0.1)
    snap_copy = clip.snap(scratch)
    clip.wait(0.5)

    context.close()
    return clip, snap_result, snap_copy, copied


# ---------------------------------------------------------------------------
# 클립 4: ④ 보장분석 (한도·남은 한도·빈틈 담보)
# ---------------------------------------------------------------------------
def clip_step4(browser, base, scratch):
    context, page, cdp = new_recording_page(browser)
    clip = Clip(page, cdp, os.path.join(RAW, "step4"))
    goto(page, f"{base}/coverage?sample=S-04", 450)
    cursor_init(clip)
    clip.wait(2.0)

    clip.scroll_to(350, 1.0)
    clip.wait(0.4)
    clip.move_to(200, 330, 0.5)
    clip.wait(2.4)
    park_cursor(clip)
    clip.wait(0.8)
    snap_table = clip.snap(scratch)
    clip.wait(0.4)

    btn = page.get_by_role("button", name="입원·수술이 드는 순간 보기")
    box = btn.bounding_box()
    clip.move_to(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, 0.6)
    clip.wait(0.35)
    clip.click_at(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, 0.05, 0.65)
    scen_top = page.evaluate("() => { const el = document.querySelector('.block .subTitle'); if (!el) return null; return el.getBoundingClientRect().top + window.scrollY; }")
    if scen_top:
        clip.scroll_to(scen_top - 92, 0.9)
    clip.wait(0.5)
    clip.move_to(230, 600, 0.55)
    clip.wait(1.1)
    park_cursor(clip)
    clip.wait(0.9)
    snap_scenario = clip.snap(scratch)
    clip.wait(2.2)

    context.close()
    return clip, snap_table, snap_scenario


RAW = ""
BASE = "http://127.0.0.1:4318"
EXE = "/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"


def ffprobe_info(path: str):
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_frames", "-show_entries", "format=duration,size", "-of", "json", path]
    )
    return json.loads(out)


def record_all(base: str, exe: str, out_root: str, raw_dir: str, video_dir: str, shots_dir: str, only: str | None = None):
    global RAW, BASE, EXE
    RAW, BASE, EXE = raw_dir, base, exe
    os.makedirs(raw_dir, exist_ok=True)
    os.makedirs(video_dir, exist_ok=True)
    os.makedirs(shots_dir, exist_ok=True)
    scratch: list[str] = []
    manifest = {}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=exe,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-proxy-server"],
        )

        if only in (None, "all", "step1"):
            clip, snap = clip_step1(browser, base, scratch)
            clip.encode(os.path.join(video_dir, "slot_app_step1.mp4"))
            shutil.copy(snap, os.path.join(shots_dir, "step1.png"))
            manifest["step1"] = {"dst": "slot_app_step1.mp4", "snap": snap, "frames": clip.idx, "duration_frames": round(clip.times[-1] - clip.times[0], 2)}
            print("step1 frames", clip.idx, "dur", round(clip.times[-1] - clip.times[0], 2))
        if only in (None, "all", "step2"):
            clip, snap_r, snap_res = clip_step2(browser, base, scratch)
            clip.encode(os.path.join(video_dir, "slot_app_step2.mp4"))
            shutil.copy(snap_r, os.path.join(shots_dir, "step2.png"))
            shutil.copy(snap_res, os.path.join(shots_dir, "step2b.png"))
            manifest["step2"] = {"dst": "slot_app_step2.mp4", "snap": snap_r, "frames": clip.idx, "duration_frames": round(clip.times[-1] - clip.times[0], 2)}
            print("step2 frames", clip.idx, "dur", round(clip.times[-1] - clip.times[0], 2))
        if only in (None, "all", "step3"):
            clip, snap_res, snap_copy, copied = clip_step3(browser, base, scratch)
            clip.encode(os.path.join(video_dir, "slot_app_step3.mp4"))
            shutil.copy(snap_copy, os.path.join(shots_dir, "step3.png"))
            shutil.copy(snap_res, os.path.join(shots_dir, "step3b.png"))
            manifest["step3"] = {"dst": "slot_app_step3.mp4", "snap": snap_copy, "copied": copied, "frames": clip.idx, "duration_frames": round(clip.times[-1] - clip.times[0], 2)}
            print("step3 frames", clip.idx, "dur", round(clip.times[-1] - clip.times[0], 2), "copied", copied)
        if only in (None, "all", "step4"):
            clip, snap_t, snap_s = clip_step4(browser, base, scratch)
            clip.encode(os.path.join(video_dir, "slot_app_step4.mp4"))
            shutil.copy(snap_s, os.path.join(shots_dir, "step4.png"))
            shutil.copy(snap_t, os.path.join(shots_dir, "step4b.png"))
            manifest["step4"] = {"dst": "slot_app_step4.mp4", "snap": snap_s, "frames": clip.idx, "duration_frames": round(clip.times[-1] - clip.times[0], 2)}
            print("step4 frames", clip.idx, "dur", round(clip.times[-1] - clip.times[0], 2))

        browser.close()

    # 4개 클립을 이어붙인 통합본 (4개 클립이 모두 있을 때)
    parts = [os.path.join(video_dir, f"slot_app_step{i}.mp4") for i in range(1, 5)]
    if all(os.path.exists(p) for p in parts):
        listfile = os.path.join(raw_dir, "concat_clips.txt")
        with open(listfile, "w", encoding="utf-8") as fh:
            for p in parts:
                fh.write(f"file '{p}'\n")
        out_all = os.path.join(video_dir, "slot_app_all_4steps.mp4")
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listfile, "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart", out_all],
            check=True,
        )
        manifest["all"] = {"dst": "slot_app_all_4steps.mp4"}

    # 산출물 규격·MD5 기록 (이번에 새로 만든 클립 + 이미 있는 클립·통합본 모두)
    import hashlib

    names = {
        "step1": "slot_app_step1.mp4",
        "step2": "slot_app_step2.mp4",
        "step3": "slot_app_step3.mp4",
        "step4": "slot_app_step4.mp4",
        "all": "slot_app_all_4steps.mp4",
    }
    full = {}
    for key, dst in names.items():
        path = os.path.join(video_dir, dst)
        if not os.path.exists(path):
            continue
        info = ffprobe_info(path)
        st = info["streams"][0]
        with open(path, "rb") as fh:
            md5 = hashlib.md5(fh.read()).hexdigest()
        entry = {
            "path": path,
            "width": st["width"],
            "height": st["height"],
            "codec": st["codec_name"],
            "pix_fmt": st["pix_fmt"],
            "r_frame_rate": st["r_frame_rate"],
            "avg_frame_rate": st["avg_frame_rate"],
            "nb_frames": st.get("nb_frames"),
            "duration_sec": round(float(info["format"]["duration"]), 2),
            "bytes": int(info["format"]["size"]),
            "md5": md5,
        }
        entry.update(manifest.get(key, {}))
        entry["dst"] = dst
        full[key] = entry
    with open(os.path.join(video_dir, "video_manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(full, fh, ensure_ascii=False, indent=2)
    print(json.dumps(full, ensure_ascii=False, indent=1))
    return full


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    record_all(
        os.environ.get("CHONGGUJEON_BASE", "http://127.0.0.1:4318"),
        EXE,
        "/workspace/downloads/cheonggujeon_stage2b_2026-12-29",
        "/workspace/downloads/cheonggujeon_stage2b_2026-12-29/_raw_frames",
        "/workspace/downloads/cheonggujeon_stage2b_2026-12-29/video",
        "/workspace/downloads/cheonggujeon_stage2b_2026-12-29/screenshots",
        which,
    )
