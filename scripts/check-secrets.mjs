#!/usr/bin/env node
/**
 * 키·비밀값 노출 검사.
 * - 소스·공개 파일에서 실제 키 형태(grk_ + 8자 이상)가 나오면 실패.
 * - 빌드 산출물(.next/static, public)에서 grk_ 형태나 GENRANK_API_KEY 문자열이 나오면 실패.
 * - .env* 파일이 저장소에 들어 있으면 실패(.env.example 만 허용).
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "src/fonts", "og"]);
const TEXT_EXT = /\.(ts|tsx|js|mjs|cjs|json|css|md|mdx|txt|ya?ml|svg|html)$/i;
const KEY_PATTERN = /grk_[A-Za-z0-9_-]{8,}/g;
const GOOGLE_KEY_PATTERN = /AIza[0-9A-Za-z_-]{30,}/g;
const ENV_NAME_PATTERN = /GENRANK_API_KEY|GEMINI_API_KEY/g;

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || rel === "src/fonts" || rel === "public/og") continue;
      await walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

async function main() {
  const problems = [];

  // 1) .env 파일이 저장소에 들어 있으면 실패
  for (const entry of await readdir(ROOT)) {
    if (/^\.env(\.|$)/.test(entry) && entry !== ".env.example") {
      problems.push(`커밋 금지 환경파일 존재: ${entry}`);
    }
  }

  // 2) 소스·문서에서 실제 키 형태 검사
  const files = await walk(ROOT);
  let scanned = 0;
  for (const file of files) {
    if (!TEXT_EXT.test(file)) continue;
    const rel = path.relative(ROOT, file);
    if (rel === path.join("scripts", "check-secrets.mjs")) continue;
    const text = await readFile(file, "utf8");
    scanned += 1;
    const matches = text.match(KEY_PATTERN);
    if (matches) problems.push(`${rel}: 키 형태 문자열 ${matches.length}건`);
    const gmatches = text.match(GOOGLE_KEY_PATTERN);
    if (gmatches) problems.push(`${rel}: Google API 키 형태 문자열 ${gmatches.length}건`);
  }

  // 3) 빌드 산출물(.next/static, public) 검사
  const buildDirs = [path.join(ROOT, ".next", "static"), path.join(ROOT, "public")];
  let buildScanned = 0;
  for (const dir of buildDirs) {
    try {
      await stat(dir);
    } catch {
      continue;
    }
    const entries = await walkPlain(dir);
    for (const file of entries) {
      if (!TEXT_EXT.test(file) && !/\.(js|mjs)$/i.test(file)) continue;
      const text = await readFile(file, "utf8");
      buildScanned += 1;
      if (KEY_PATTERN.test(text)) problems.push(`빌드 산출물 키 형태: ${path.relative(ROOT, file)}`);
      KEY_PATTERN.lastIndex = 0;
      if (GOOGLE_KEY_PATTERN.test(text)) problems.push(`빌드 산출물 Google API 키 형태: ${path.relative(ROOT, file)}`);
      GOOGLE_KEY_PATTERN.lastIndex = 0;
      if (ENV_NAME_PATTERN.test(text)) problems.push(`빌드 산출물 API 키 환경변수 문자열: ${path.relative(ROOT, file)}`);
      ENV_NAME_PATTERN.lastIndex = 0;
    }
  }

  if (problems.length > 0) {
    console.error("[check-secrets] 실패:", problems.length, "건");
    for (const p of problems) console.error(" -", p);
    process.exitCode = 1;
    return;
  }
  console.log(`[check-secrets] 통과 — 소스 ${scanned}개 파일, 빌드 산출물 ${buildScanned}개 파일에서 키 형태(grk_·AIza)·API 키 환경변수 문자열 0건, 커밋된 .env 0건`);
}

async function walkPlain(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walkPlain(full, out);
    else out.push(full);
  }
  return out;
}

main().catch((error) => {
  console.error("[check-secrets] 오류:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
