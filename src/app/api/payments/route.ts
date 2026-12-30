import { NextResponse } from "next/server";
import { runGemini, extractJson, hasServerKey, type GeminiPart } from "@/lib/server/gemini";
import { classifyGeminiFailure, looksEncryptedPdf, DOC_ENCRYPTED_HINT_GENERIC } from "@/lib/server/aiErrors";
import {
  canonicalizeClaims,
  summarizeClaims,
  normClaimDate,
  normReceiptNo,
  normClaimSeq,
  claimAmount,
  PAYMENT_RULES_TEXT,
  type ClaimRow,
} from "@/lib/claims/paymentClaims";

export const runtime = "nodejs";
export const maxDuration = 60;

// 청구전 — 지급내역서 판독 API (서버 전용 · 선택적 GEMINI_API_KEY)
// POST /api/payments  { files: [{ name, mime, data(base64) }] }
// 응답: { ok: true, claims, docType, summaryOnly?, summaryTotal?, summary, confidence, warnings, model }
//   요약표·누계표·지급총괄표 PDF(docType=summary)는 개별 지급건으로 합산하지 않고 대조 기준으로만 표시한다.
// 키가 없으면 { ok:false, error:"no_server_key" } — 앱의 카톡·지급내역 텍스트 대조는 키 없이도 동작한다.

const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf", "text/plain"];
const MAX_FILES = 50;
const MAX_TOTAL_CHARS = 4200000;
const MAX_CLAIMS = 200;

const SYSTEM = `
너는 한국 보험회사의 '보험금 지급내역서·지급결정통지서·보험금 입출금 내역' 판독기다.
첨부된 이미지/PDF에서 실제로 지급된 보험금 건별 정보를 읽어 지정한 JSON 스키마로만 답한다.
개인정보(성명, 주민등록번호, 주소, 전화번호, 계좌번호, 카드번호, 증권번호, 사업자등록번호)는 절대 출력하지 않는다.
문서에 없는 건을 지어내지 않는다. 모르면 null 또는 0 또는 "unknown"을 쓴다.
`.trim();

function str(v: unknown, max?: number): string {
  return String(v == null ? "" : v)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max || 200);
}
function maskPersonal(s: string): string {
  return String(s || "")
    .replace(/\b\d{6}\s*-\s*\d{7}\b/g, "[비공개]")
    .replace(/\b01\d\s*-\s*\d{3,4}\s*-\s*\d{4}\b/g, "[비공개]")
    .replace(/\b\d{3}\s*-\s*\d{2}\s*-\s*\d{5}\b/g, "[비공개]");
}
function pick(v: unknown, allowed: string[], fallback: string): string {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  return allowed.indexOf(s) >= 0 ? s : fallback;
}
function toNum(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.min(1000000000, Math.round(v)));
  const n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1000000000, Math.round(n)));
}
function toNullableInt(v: unknown, max?: number): number | null {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(max || 3650, Math.round(n)));
}

function cleanClaim(raw: unknown): ClaimRow {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rk = str(r.rowKind, 12).toLowerCase();
  return {
    insurer: maskPersonal(str(r.insurer, 60)),
    category: pick(r.category, ["medical", "daily_allowance", "fixed", "unknown"], "unknown"),
    coverageName: maskPersonal(str(r.coverageName, 100)),
    cause: pick(r.cause, ["injury", "disease", "unknown"], "unknown"),
    visit: pick(r.visit, ["in", "out", "unknown"], "unknown"),
    diagnosis: maskPersonal(str(r.diagnosis, 100)),
    treatmentDate: normClaimDate(r.treatmentDate),
    accidentDate: normClaimDate(r.accidentDate),
    admitDays: toNullableInt(r.admitDays, 3650),
    paidAmount: toNum(r.paidAmount),
    note: maskPersonal(str(r.note, 160)),
    receiptNo: normReceiptNo(r.receiptNo),
    claimSeq: normClaimSeq(r.claimSeq) || null,
    rowKind: ["detail", "total", "summary"].indexOf(rk) >= 0 ? rk : "",
  };
}

function docPart(f: { name: string; mime: string; data: string }): GeminiPart {
  if (f.mime === "text/plain") {
    let txt = "";
    try {
      txt = Buffer.from(String(f.data || ""), "base64").toString("utf8");
    } catch {
      txt = "";
    }
    return { text: `\n[같은 쪽에서 추출한 텍스트 — ${f.name}]\n${txt}` };
  }
  return { inline_data: { mime_type: f.mime, data: f.data } };
}

function buildPrompt(fileNames: string[]): string {
  return `
첨부된 과거 보험금 지급내역서·지급결정통지서·보험금 입출금 내역(파일: ${fileNames.join(", ")})을 판독해 JSON 하나로만 답하라.

[추출 규칙]
- 문서에 여러 건이 표로 나열돼 있으면 모든 건을 claims 배열에 넣는다. 같은 건이 여러 문서에 중복돼 있으면 한 번만.
${PAYMENT_RULES_TEXT}
- coverageName: 지급 사유가 된 담보명(문서 표기 그대로). 없으면 "".
- cause: "injury" 상해 / "disease" 질병 / "unknown".
- visit: "in" 입원 / "out" 통원·외래 / "unknown".
- diagnosis: 지급사유에 적힌 질병명·상해명(환자 이름 금지). 없으면 "".
- treatmentDate: 진료일·입원일·지급사유 발생일 중 문서에 적힌 날짜(YYYY-MM-DD). 없으면 null.
- accidentDate: 사고일이 적혀 있으면 YYYY-MM-DD, 없으면 null.
- admitDays: 입원일수가 적혀 있으면 정수, 없으면 null.
- paidAmount: 실제 지급된 보험금(원 단위 정수). 계좌번호·증권번호를 금액으로 잘못 읽지 말 것.
- note: 짧은 비고(예: "통원 1일", "질병입원 7일").
- receiptNo: 문서에 적힌 접수번호(그대로, 없으면 ""). claimSeq: 지급회차(숫자 또는 "1회차", 없으면 null).
- rowKind: "detail"(세부 영수증 줄) | "total"(같은 접수번호·회차의 지급금액 합계 줄) | "summary"(합계·소계·누계 등 요약 행).
- docType: 문서 전체가 요약표·누계표·지급총괄표이면 "summary"(claims는 []), 개별 지급건이 있으면 "detail", 섞이면 "mixed".
- 개인정보(성명·주민번호·주소·계좌·연락처·증권번호)는 절대 출력하지 마라.
- 문서에 없는 건을 지어내지 마라. 판독이 불확실하면 warnings에 적고 confidence를 낮춰라.
- confidence: "high" | "medium" | "low". warnings: 문자열 배열(최대 8개).

[출력 JSON 스키마]
{
  "docType": "detail",
  "claims": [
    { "insurer": "", "category": "medical", "coverageName": "", "cause": "unknown", "visit": "unknown",
      "diagnosis": "", "treatmentDate": null, "accidentDate": null, "admitDays": null, "paidAmount": 0, "note": "",
      "receiptNo": "", "claimSeq": null, "rowKind": "detail" }
  ],
  "confidence": "medium",
  "warnings": []
}
`.trim();
}

export async function GET() {
  return NextResponse.json({ ok: true, server: true, ready: hasServerKey(), api: "payments" });
}

export async function POST(req: Request) {
  if (!hasServerKey()) {
    return NextResponse.json({
      ok: false,
      error: "no_server_key",
      hint: "판독 서버 키가 아직 연결되지 않았어요. 카톡·지급내역 텍스트 붙여넣기로도 대조할 수 있어요.",
    });
  }
  let body: { files?: unknown } = {};
  try {
    body = (await req.json()) as { files?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const rawFiles = Array.isArray(body.files) ? body.files : [];
  if (!rawFiles.length) return NextResponse.json({ ok: false, error: "no_files", hint: "판독할 지급내역서 파일이 없어요." }, { status: 400 });
  if (rawFiles.length > MAX_FILES) {
    return NextResponse.json({ ok: false, error: "too_many_files", hint: `한 번에 최대 ${MAX_FILES}개까지 판독할 수 있어요.` }, { status: 400 });
  }

  const files: { name: string; mime: string; data: string }[] = [];
  let totalChars = 0;
  for (let i = 0; i < rawFiles.length; i++) {
    const f = (rawFiles[i] || {}) as Record<string, unknown>;
    let data = String(f.data || "");
    let mime = String(f.mime || "").toLowerCase().trim();
    const m = /^data:([^;,]+);base64,(.+)$/s.exec(data);
    if (m) {
      mime = m[1].toLowerCase();
      data = m[2];
    }
    data = data.replace(/\s+/g, "");
    if (mime === "image/jpg" || mime === "image/pjpeg") mime = "image/jpeg";
    if (mime === "application/x-pdf") mime = "application/pdf";
    if (ALLOWED_MIME.indexOf(mime) < 0) {
      return NextResponse.json({ ok: false, error: "unsupported_type", hint: "이미지(JPG·PNG·WebP·HEIC)와 PDF만 판독할 수 있어요." }, { status: 400 });
    }
    if (!data || data.length < 16) {
      return NextResponse.json({ ok: false, error: "empty_file", hint: "파일이 비어 있어요." }, { status: 400 });
    }
    totalChars += data.length;
    files.push({ name: str(f.name || `파일${i + 1}`, 80) || `파일${i + 1}`, mime, data });
  }
  if (totalChars > MAX_TOTAL_CHARS) {
    return NextResponse.json(
      { ok: false, error: "payload_too_large", hint: "한 번에 보내는 파일이 너무 커요. 파일을 나눠서 올려 주세요." },
      { status: 413 },
    );
  }
  for (const f of files) {
    if (f.mime === "application/pdf" && looksEncryptedPdf(f.data)) {
      return NextResponse.json({ ok: false, error: "encrypted_pdf", hint: DOC_ENCRYPTED_HINT_GENERIC });
    }
  }

  const parts: GeminiPart[] = [{ text: buildPrompt(files.map((f) => f.name)) }];
  for (const f of files) {
    parts.push({ text: `\n[문서 ${f.name}]` });
    parts.push(docPart(f));
  }
  parts.push({ text: "\n이제 위 문서에서 과거 지급내역을 판독해 지정한 JSON 스키마로만 답하라." });

  const r = await runGemini({ system: SYSTEM, parts, json: true, maxTokens: 8192, temperature: 0.05, timeoutMs: 45000 });
  if (!r.ok) {
    if (r.error === "no_server_key") return NextResponse.json({ ok: false, error: "no_server_key" });
    const cls = classifyGeminiFailure(r);
    return NextResponse.json({ ok: false, error: cls.error, detail: String(r.error || "").slice(0, 200), hint: cls.hint });
  }

  const parsed = extractJson(r.text);
  if (!parsed) return NextResponse.json({ ok: false, error: "parse_failed", hint: "지급내역 판독 결과를 해석하지 못했어요. 다시 시도해 주세요." });

  const rawClaims = Array.isArray(parsed.claims) ? (parsed.claims as unknown[]) : [];
  const docType = pick(parsed.docType, ["detail", "summary", "mixed"], "detail");
  const warnings = Array.isArray(parsed.warnings) ? (parsed.warnings as unknown[]).slice(0, 8).map((w) => str(w, 160)).filter(Boolean) : [];
  const confidence = pick(parsed.confidence, ["high", "medium", "low"], "medium");
  if (docType === "summary") {
    return NextResponse.json({
      ok: true,
      claims: [],
      summaryOnly: true,
      docType: "summary",
      summaryTotal: claimAmount(parsed.summaryTotal),
      summary: summarizeClaims([]),
      confidence,
      warnings,
      model: r.model,
    });
  }
  const claims = canonicalizeClaims(rawClaims.slice(0, MAX_CLAIMS).map(cleanClaim));
  const summary = summarizeClaims(claims);
  return NextResponse.json({ ok: true, claims, docType: docType === "mixed" ? "mixed" : "detail", summary, confidence, warnings, model: r.model });
}
