import { NextResponse } from "next/server";
import { runGemini, extractJson, hasServerKey, type GeminiPart } from "@/lib/server/gemini";
import { classifyGeminiFailure, looksEncryptedPdf, DOC_ENCRYPTED_HINT_GENERIC } from "@/lib/server/aiErrors";

export const runtime = "nodejs";
export const maxDuration = 60;

// 청구전 — 영수증·세부내역서 판독 API (서버 전용 · 선택적 GEMINI_API_KEY)
// POST /api/analyze  { files: [{ name, mime, data(base64) }] }
// 응답: { ok: true, summary: {...}, documents: [...], model } | { ok: false, error, hint }
// 판독 결과는 계산기 입력값(급여 본인부담금·비급여·처방 약제비·제외 항목·상급병실료 차액·상해/질병·입원/통원·병원 종별·건강보험 적용·경과일)으로만 쓴다.

const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf", "text/plain"];
const MAX_FILES = 50;
const MAX_TOTAL_CHARS = 4200000;

const SYSTEM = `
너는 대한민국 실손의료보험 청구용 영수증·진료비 세부내역서 판독기다.
첨부된 이미지/PDF에서 실제로 적힌 내용만 읽어 지정한 JSON 스키마로만 답한다.
개인정보(환자 성명, 주민등록번호, 주소, 전화번호, 카드번호, 계좌번호, 증권번호, 사업자등록번호)는 출력하지 않는다.
문서에 없는 숫자나 추정값을 지어내지 않는다. 모르면 null 또는 0을 쓴다.
`.trim();

function todayKst(): string {
  const d = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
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
function pick(v: unknown, allowed: string[], fallback: string): string {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  return allowed.indexOf(s) >= 0 ? s : fallback;
}
function str(v: unknown, max?: number): string {
  return String(v == null ? "" : v)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max || 200);
}
function dateStr(v: unknown): string | null {
  const s = str(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export interface ReceiptDocSummary {
  kind: string;
  hospitalName: string;
  treatmentDate: string | null;
  accidentDate: string | null;
  cause: string;
  visit: string;
  hospitalType: string;
  nhi: string;
  amtCovered: number;
  amtUncovered: number;
  amtDrug: number;
  amtExcluded: number;
  amtRoomDiff: number;
  daysElapsed: number | null;
  admitDays: number | null;
  diagnosis: string;
  totalOnDocument: number;
  hasSurgery: boolean;
  hasPrescription: boolean;
  dental: boolean;
  oriental: boolean;
  notes: string;
  warnings: string[];
  confidence: string;
  pharmacyFor: string;
  fileName: string;
}

function cleanSummary(raw: unknown, fileName: string): ReceiptDocSummary {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const warnings = Array.isArray(r.warnings) ? (r.warnings as unknown[]).slice(0, 8).map((w) => str(w, 160)).filter(Boolean) : [];
  return {
    kind: pick(r.kind, ["receipt", "detail", "pharmacy", "prescription", "other"], "other"),
    hospitalName: str(r.hospitalName, 80),
    treatmentDate: dateStr(r.treatmentDate),
    accidentDate: dateStr(r.accidentDate),
    cause: pick(r.cause, ["injury", "disease", "unknown"], "unknown"),
    visit: pick(r.visit, ["in", "out", "unknown"], "unknown"),
    hospitalType: pick(r.hospitalType, ["upper", "tertiary", "general", "dental_clinic", "oriental", "pharmacy", "unknown"], "unknown"),
    nhi: pick(r.nhi, ["yes", "no", "auto", "unknown"], "unknown"),
    amtCovered: toNum(r.amtCovered),
    amtUncovered: toNum(r.amtUncovered),
    amtDrug: toNum(r.amtDrug),
    amtExcluded: toNum(r.amtExcluded),
    amtRoomDiff: toNum(r.amtRoomDiff),
    daysElapsed: toNullableInt(r.daysElapsed, 3650),
    admitDays: toNullableInt(r.admitDays, 3650),
    diagnosis: str(r.diagnosis, 100),
    totalOnDocument: toNum(r.totalOnDocument),
    hasSurgery: !!r.hasSurgery,
    hasPrescription: !!r.hasPrescription,
    dental: !!r.dental,
    oriental: !!r.oriental,
    notes: str(r.notes, 400),
    warnings,
    confidence: pick(r.confidence, ["high", "medium", "low"], "medium"),
    pharmacyFor: str(r.pharmacyFor, 80),
    fileName: str(fileName, 120),
  };
}

function buildPrompt(metaLines: string[]): string {
  return `
아래 첨부된 문서(영수증·진료비 세부내역서·약국 영수증·처방전 등)를 판독해 JSON 하나로만 답하라.
오늘 날짜(KST): ${todayKst()}

[문서 목록]
${metaLines.join("\n")}

[판독 규칙]
- 문서 종류(kind): "receipt" 진료비 계산서·영수증 / "detail" 진료비 세부내역서 / "pharmacy" 약국 영수증 / "prescription" 처방전 / "other".
- 문서마다 따로 판독한다. 여러 문서가 첨부되면 문서끼리 금액을 합치거나 빼지 말고, 각 문서에 적힌 값 그대로 documents 배열의 각 항목에 넣는다. summary에는 대표(first) 문서의 값을 그대로 넣는다.
- 같은 비용이 영수증·계산서와 세부내역서에 함께 적혀 있어도 AI가 미리 빼지 않는다. 영수증에는 영수증에 적힌 값, 세부내역서에는 세부내역서에 적힌 값을 그대로 적는다(중복 여부는 앱이 따로 판단한다).
- amtCovered: 급여(건강보험 적용) 중 본인부담금 합계(원). 영수증의 "급여 본인부담금" 또는 "환자부담총액 중 급여"를 사용.
- amtUncovered: 비급여(선택진료, 비급여 검사·주사·치료재료 등) 합계(원). 영수증에 "비급여" 합계가 있으면 우선 사용.
- amtDrug: 처방전 조제 약국의 약제비·조제료(약국 영수증의 본인부담·비급여 약제비 + 조제료). 약국 영수증이면 그 문서의 약제비·조제료 총액을 넣고 amtCovered·amtUncovered는 0으로 둔다. 약국 영수증이 아니면 0.
- pharmacyFor: 약국 영수증·처방전이면 처방전에 적힌 처방 의료기관(병원)명. 문서에 없으면 "".
- amtExcluded: 세부내역서에서 약관상 보상 제외가 명확한 항목의 합계(원): 치과 보철(크라운·임플란트·틀니), 의치·보청기·보조기·안경·콘택트렌즈, 미용·비만치료, 보신용 한약재, 제증명료, TV시청료·전화료, 예방접종·건강검진, 상당한 이유 없는 고단위 영양제. 애매하면 0으로 두고 warnings에 적을 것.
- amtRoomDiff: 상급병실료 차액(1인실·특실·2인실 등 기준병실 초과 차액)이 문서에 명시된 경우 그 금액. 없으면 0.
- cause: "injury" 상해(사고·골절·타박·교통사고·화상·상처 등) / "disease" 질병 / "unknown". 상병명·진료과·사고 경위로 판단하되, 문서에 근거가 없으면 추정하지 말고 "unknown"으로 둘 것.
- visit: "in" 입원(입원일수·병실료·입원 확인 등) / "out" 통원·외래 / "unknown". 문서에 입원·외래 근거가 없으면 "unknown"으로 둘 것(통원으로 짐작하지 말 것).
- hospitalType: "upper" 상급종합병원 / "tertiary" 종합병원 본원 / "general" 병원·의원·보건소 / "dental_clinic" 치과병원·치과의원 / "oriental" 한방병원·한의원 / "pharmacy" 약국 / "unknown". "종합병원" 표기만 있고 상급종합병원 표기가 없으면 tertiary.
- nhi: "yes" 건강보험 적용(급여 항목 존재) / "no" 건강보험 미적용(전액 비급여 등) / "auto" 자동차보험·산재보험 / "unknown". 문서에서 건강보험 적용 여부를 확인할 수 없으면 반드시 "unknown"으로 둘 것(짐작해서 "yes"로 채우지 말 것).
- treatmentDate: 진료일·영수증 발행일(YYYY-MM-DD). 없으면 null.
- accidentDate: 사고일 또는 발병일이 문서에 있으면 YYYY-MM-DD, 없으면 null.
- daysElapsed: accidentDate와 treatmentDate(또는 오늘 날짜)로 계산 가능할 때만 정수 일수, 아니면 null.
- diagnosis: 문서에 적힌 질병명·상해명(한국어 진단명 또는 상병명, 예: "급성 기관지염", "우측 발목 골절"). 환자 이름 금지. 없으면 "".
- admitDays: 입원 문서라면 문서에 적힌 입원일수(정수). 외래·통원이면 0, 확인 불가면 null.
- totalOnDocument: 문서에 적힌 환자부담 총액(또는 청구 총액) 숫자. 없으면 0.
- hasSurgery: 수술 항목 존재 여부(true/false). hasPrescription: 처방전·약국 영수증 여부(true/false). dental: 치과 치료 여부. oriental: 한방 치료 여부.
- hospitalName: 요양기관명(사업자등록번호 제외). notes: 판독에 도움이 되는 1~2문장. warnings: 판독 불확실·합계 불일치·제외 소지가 있으면 문자열 배열.
- confidence: "high" | "medium" | "low".
- documents 배열: 첨부 문서 각각 1개씩(문서 수와 같은 개수) 넣는다. 각 항목은 summary와 같은 필드 전체(fileName, kind, hospitalName, treatmentDate, hospitalType, cause, visit, nhi, amtCovered, amtUncovered, amtDrug, amtExcluded, amtRoomDiff, daysElapsed, admitDays, diagnosis, accidentDate, totalOnDocument, hasSurgery, hasPrescription, dental, oriental, pharmacyFor, notes, warnings, confidence)를 그 문서에 적힌 값 그대로 포함한다. 여러 문서의 금액을 합산하지 않는다.

[출력 JSON 스키마]
{
  "documents": [{"fileName":"","kind":"receipt","hospitalName":"","treatmentDate":null,"hospitalType":"unknown","cause":"unknown","visit":"unknown","nhi":"unknown","amtCovered":0,"amtUncovered":0,"amtDrug":0,"amtExcluded":0,"amtRoomDiff":0,"totalOnDocument":0,"daysElapsed":null,"admitDays":null,"diagnosis":"","accidentDate":null,"hasSurgery":false,"hasPrescription":false,"dental":false,"oriental":false,"pharmacyFor":"","notes":"","warnings":[],"confidence":"medium"}],
  "summary": {
    "kind":"receipt", "hospitalName":"", "treatmentDate":null, "accidentDate":null,
    "cause":"unknown", "visit":"unknown", "hospitalType":"unknown", "nhi":"unknown",
    "amtCovered":0, "amtUncovered":0, "amtDrug":0, "amtExcluded":0, "amtRoomDiff":0,
    "daysElapsed":null, "admitDays":null, "diagnosis":"", "totalOnDocument":0,
    "hasSurgery":false, "hasPrescription":false, "dental":false, "oriental":false,
    "notes":"", "warnings":[], "confidence":"medium"
  }
}
`.trim();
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

export async function GET() {
  return NextResponse.json({ ok: true, server: true, ready: hasServerKey(), api: "analyze" });
}

export async function POST(req: Request) {
  if (!hasServerKey()) {
    return NextResponse.json({
      ok: false,
      error: "no_server_key",
      hint: "판독 서버 키가 아직 연결되지 않았어요. 직접 금액 입력 모드에서 계산할 수 있어요.",
    });
  }
  let body: { files?: unknown } = {};
  try {
    body = (await req.json()) as { files?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const rawFiles = Array.isArray(body.files) ? body.files : [];
  if (!rawFiles.length) return NextResponse.json({ ok: false, error: "no_files", hint: "판독할 파일이 없어요." }, { status: 400 });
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
    if (!data || data.length < 16) return NextResponse.json({ ok: false, error: "empty_file", hint: "파일이 비어 있어요." }, { status: 400 });
    totalChars += data.length;
    files.push({ name: str(f.name || `파일${i + 1}`, 80) || `파일${i + 1}`, mime, data });
  }
  if (totalChars > MAX_TOTAL_CHARS) {
    return NextResponse.json({ ok: false, error: "payload_too_large", hint: "한 번에 보내는 파일이 너무 커요. 파일을 나눠서 판독하거나 PDF는 30MB 이하로 올려 주세요." }, { status: 413 });
  }
  for (const f of files) {
    if (f.mime === "application/pdf" && looksEncryptedPdf(f.data)) {
      return NextResponse.json({ ok: false, error: "encrypted_pdf", hint: DOC_ENCRYPTED_HINT_GENERIC });
    }
  }

  const metaLines = files.map((f, i) => `${i + 1}. ${f.name} (${f.mime})`);
  const parts: GeminiPart[] = [{ text: buildPrompt(metaLines) }];
  for (const f of files) {
    parts.push({ text: `\n[문서 ${f.name}]` });
    parts.push(docPart(f));
  }
  parts.push({ text: "\n이제 위 문서를 판독해 지정한 JSON 스키마로만 답하라." });

  const r = await runGemini({ system: SYSTEM, parts, json: true, maxTokens: 8192, temperature: 0.05, timeoutMs: 45000 });
  if (!r.ok) {
    if (r.error === "no_server_key") return NextResponse.json({ ok: false, error: "no_server_key" });
    if (r.error === "truncated_max_tokens") {
      return NextResponse.json({ ok: false, error: "truncated_max_tokens", hint: "판독할 내용이 많아 응답이 중간에 잘렸어요. 파일을 나눠 다시 시도해 주세요." });
    }
    const cls = classifyGeminiFailure(r);
    return NextResponse.json({ ok: false, error: cls.error, detail: String(r.error || "").slice(0, 200), hint: cls.hint });
  }
  const parsed = extractJson(r.text);
  if (!parsed) return NextResponse.json({ ok: false, error: "parse_failed", hint: "판독 결과를 해석하지 못했어요. 다시 시도해 주세요." });

  const rawSummary = parsed.summary && typeof parsed.summary === "object" ? parsed.summary : parsed;
  let summary = cleanSummary(rawSummary, files.length === 1 ? files[0].name : "");
  const rawDocs = Array.isArray(parsed.documents) ? (parsed.documents as Record<string, unknown>[]) : [];
  const documents = rawDocs.slice(0, MAX_FILES).map((d, i) => cleanSummary(d, str((d && d.fileName) || (files[i] ? files[i].name : files[0].name), 100)));
  if (!documents.length) documents.push(cleanSummary(rawSummary, files.length === 1 ? files[0].name : files.map((f) => f.name).join(", ")));
  const sumEmpty = !summary.hospitalName && !summary.treatmentDate && !summary.amtCovered && !summary.amtUncovered && !summary.amtDrug && !summary.amtExcluded && !summary.amtRoomDiff && !summary.totalOnDocument;
  if (sumEmpty && documents.length) summary = Object.assign({}, documents[0]);

  return NextResponse.json({ ok: true, summary, documents, model: r.model });
}
