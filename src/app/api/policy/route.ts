import { NextResponse } from "next/server";
import { runGemini, extractJson, hasServerKey, type GeminiPart } from "@/lib/server/gemini";
import { classifyGeminiFailure, looksEncryptedPdf, DOC_ENCRYPTED_HINT_POLICY, DOC_ENCRYPTED_HINT_TERMS } from "@/lib/server/aiErrors";
import { normalizeProfile, type PolicyProfile, type ProfileCoverage } from "@/lib/claims/profileCalc";

export const runtime = "nodejs";
export const maxDuration = 60;

// 청구전 — 보험 증권·약관 판독 API (서버 전용 · 선택적 GEMINI_API_KEY)
// POST /api/policy  { file: { name, mime, data(base64) }, docType: "policy" | "terms" }
//  · docType "terms"  → { ok:true, kind:"terms", profile }  (약관 원문에서 추출한 계산 프로필)
//  · docType "policy" → { ok:true, kind:"policy", policy }  (증권·보장내역서의 보험사·상품명·담보 목록)
// 누적 한도(갱신거절) 금액은 약관 문서에 그 문구가 실제로 있을 때만 채우도록 프롬프트에서 못 박는다(1억 하드코딩 금지).

const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf", "text/plain"];

const SYSTEM = `
너는 대한민국 보험 증권·보험 약관 판독기다.
첨부된 이미지/PDF에서 실제로 적힌 내용만 읽어 지정한 JSON 스키마로만 답한다.
개인정보(성명, 주민등록번호, 주소, 전화번호, 계좌번호, 카드번호, 사업자등록번호)는 절대 출력하지 않는다.
문서에 없는 숫자나 추정값을 지어내지 않는다. 모르면 null 또는 "unknown"을 쓴다.
`.trim();

const GENERATION_LABEL: Record<string, string> = {
  gen1: "1세대 실손",
  gen2: "2세대 실손",
  gen3: "3세대 실손",
  gen4: "4세대 실손",
  unknown: "세대 미확인",
};

function str(v: unknown, max?: number): string {
  return String(v == null ? "" : v)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max || 200);
}
function pick(v: unknown, allowed: string[], fallback: string): string {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  return allowed.indexOf(s) >= 0 ? s : fallback;
}
function numOrNull(v: unknown): number | null {
  if (v == null || v === "" || v === "none" || v === false) return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}
function dateStr(v: unknown): string | null {
  const s = str(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}
function maskPersonal(s: string): string {
  return String(s || "")
    .replace(/\b\d{6}\s*-\s*\d{7}\b/g, "[비공개]")
    .replace(/\b01\d\s*-\s*\d{3,4}\s*-\s*\d{4}\b/g, "[비공개]");
}

function buildPrompt(fileName: string, docType: string): string {
  const label = docType === "terms" ? "보험 약관·상품요약서·사업방법서" : "보험 증권·보장내역서";
  return `
첨부된 ${label}(파일명: ${fileName})을 판독해 JSON 하나로만 답하라.

[증권 추출 항목]
- insurer: 보험회사명.
- productName: 상품명 전체(판매개시일·판매분이 보이면 괄호로 함께).
- contractDate: 가입일(청약일·계약일) YYYY-MM-DD. 문서에 없으면 null.
- policyNumber: 증권번호(문서에 적힌 그대로). 없으면 null.
- policyType: "실손" | "유병자실손" | "노인실손" | "암" | "수술" | "상해" | "종합" | "건강" | "기타" | "unknown". 실손과 정액 담보가 함께 있으면 "종합".
- coverages: 증권 표에 적힌 모든 담보를 빠뜨리지 않고 배열에 적는다. 각 항목은 { "name": 번호와 담보명 그대로, "amount": 가입금액·한도(예: "1,000만원"), "renewal": "갱신형"|"비갱신"|"unknown", "note": 담보기간·비고 }.
  · 같은 담보를 반복 설명하는 상세표의 행을 새 담보로 다시 넣지 마라.
  · '보장계약 자동갱신' 같은 부속 특약은 담보가 아니므로 coverages에 넣지 말고 specialNotes에 적는다.
- specialNotes: 갱신 주기, 갱신 거절, 납입 기간 등 주요 특이사항(문자열 배열).

[약관 프로필 추출 — 계산·한도 경고에 적용할 규칙]
- generation: "gen1" 1세대 구실손(2009년 표준화 이전) / "gen2" 2세대 표준화 실손(2009~2017 상반기) / "gen3" 3세대 실손(2017~2021.6) / "gen4" 4세대 실손(2021.7 이후) / "unknown". 확실하지 않으면 "unknown".
  ※ 세대만 보고 한도 금액을 추정하지 마라. 1세대라고 해서 누적 1억 원을 넣지 않는다.
- limits: 문서에 명시된 숫자만 적고, 없으면 null. 지어내지 마라.
  · coveredReimbursementRate: 급여 보상률(0~1). · uncoveredReimbursementRate: 비급여 보상률(0~1).
  · outpatientDaysPerDisease · outpatientWindowDays · outpatientResetDays · outpatientCountPerYear
  · inpatientDaysPerDisease · inpatientResetDays · injuryExpiryDays
  · cumulativeMedicalReject: 누적 의료비 갱신거절 기준금액(원). 문서에 "누적 의료비 ○억 원 이상 지급 시 갱신거절" 같은 문구가 실제로 있을 때만 그 금액을 적고, 없거나 규정이 없으면 null. 1세대라는 이유만으로 100000000을 적지 마라.
  · cumulativeDailyReject: 입원일당 누적 갱신거절 기준금액(원). 문서에 명시된 경우에만 적고 없으면 null.
  · deductiblePerVisit: { clinic, hospital, generalHospital, tertiary } 통원 1일 공제금(원).
  · nonCoveredSurchargeTiers: 비급여 지급액 할증 구간 배열.
  · specialNonCovered: [{ name, annualLimit, countLimit }] 특약(도수치료·주사치료·MRI 등).
  · medicalAnnualLimit: 실손 연간·사고당 한도(원). · roomDiffRate: 상급병실료 차액 보상률(0~1).
- exclusions: 주요 면책·제외 항목(짧은 문자열 배열, 최대 15개).
- profileNotes: 프로필 판독 시 참고할 점(문자열 배열).
- confidence: "high" | "medium" | "low". notes: 판독에 도움이 되는 1~2문장.
- 성명·주민번호·주소·연락처·계좌번호 등 개인정보는 절대 출력하지 마라.

[출력 JSON 스키마]
{
  "insurer": "", "productName": "", "contractDate": null, "policyNumber": null, "policyType": "unknown", "generation": "unknown",
  "coverages": [{"name":"","amount":"","renewal":"unknown","note":""}],
  "specialNotes": [], "exclusions": [], "notes": "",
  "limits": {
    "coveredReimbursementRate": null, "uncoveredReimbursementRate": null,
    "outpatientDaysPerDisease": null, "outpatientWindowDays": null, "outpatientResetDays": null,
    "outpatientCountPerYear": null, "inpatientDaysPerDisease": null, "inpatientResetDays": null,
    "injuryExpiryDays": null, "cumulativeMedicalReject": null, "cumulativeDailyReject": null,
    "deductiblePerVisit": {"clinic":null,"hospital":null,"generalHospital":null,"tertiary":null},
    "nonCoveredSurchargeTiers": null, "specialNonCovered": [], "medicalAnnualLimit": null, "roomDiffRate": null
  },
  "confidence": "medium"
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
  return NextResponse.json({ ok: true, server: true, ready: hasServerKey(), api: "policy" });
}

export async function POST(req: Request) {
  if (!hasServerKey()) {
    return NextResponse.json({
      ok: false,
      error: "no_server_key",
      hint: "판독 서버 키가 아직 연결되지 않았어요. 가상 샘플 증권·약관으로 계산하거나, 금액을 직접 입력해 계산할 수 있어요.",
    });
  }
  let body: { file?: Record<string, unknown>; files?: Record<string, unknown>[]; docType?: string } = {};
  try {
    body = (await req.json()) as { file?: Record<string, unknown>; files?: Record<string, unknown>[]; docType?: string };
  } catch {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const docType = body.docType === "terms" ? "terms" : "policy";
  const rawList = Array.isArray(body.files) && body.files.length ? body.files.slice(0, 30) : [body.file || {}];
  const files: { name: string; mime: string; data: string }[] = [];
  let totalChars = 0;
  for (let i = 0; i < rawList.length; i++) {
    const raw = rawList[i] || {};
    let data = String(raw.data || "");
    let mime = String(raw.mime || "").toLowerCase().trim();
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
    if (mime === "application/pdf" && looksEncryptedPdf(data)) {
      return NextResponse.json({ ok: false, error: "encrypted_pdf", hint: docType === "terms" ? DOC_ENCRYPTED_HINT_TERMS : DOC_ENCRYPTED_HINT_POLICY });
    }
    totalChars += data.length;
    files.push({ name: str(raw.name || (i ? `문서 ${i + 1}쪽` : "문서"), 80) || "문서", mime, data });
  }
  if (totalChars > 11000000) {
    return NextResponse.json({ ok: false, error: "payload_too_large", hint: "파일이 너무 커요. 쪽·절 단위로 나눠 올려 주세요." }, { status: 413 });
  }
  const fileName = files[0].name || "문서";

  const parts: GeminiPart[] = [{ text: buildPrompt(fileName, docType) }];
  for (const f of files) {
    parts.push({ text: `\n[문서 ${f.name}]` });
    parts.push(docPart({ name: f.name, mime: f.mime, data: f.data }));
  }
  const r = await runGemini({ system: SYSTEM, parts, json: true, maxTokens: 8192, temperature: 0.05, timeoutMs: 50000 });
  if (!r.ok) {
    if (r.error === "no_server_key") return NextResponse.json({ ok: false, error: "no_server_key" });
    const cls = classifyGeminiFailure(r);
    return NextResponse.json({ ok: false, error: cls.error, hint: cls.hint });
  }
  const parsed = extractJson(r.text);
  if (!parsed) return NextResponse.json({ ok: false, error: "parse_failed", hint: "판독 결과를 해석하지 못했어요. 다시 시도해 주세요." });

  const insurer = maskPersonal(str(parsed.insurer, 60));
  const productName = maskPersonal(str(parsed.productName, 120));
  const generation = pick(parsed.generation, ["gen1", "gen2", "gen3", "gen4", "unknown"], "unknown");
  const rawCoverages = Array.isArray(parsed.coverages) ? (parsed.coverages as Record<string, unknown>[]) : [];
  const coverages: ProfileCoverage[] = rawCoverages.slice(0, 120).map((c) => ({
    name: maskPersonal(str(c && c.name, 100)),
    amount: str(c && c.amount, 60),
    note: [str(c && c.renewal, 20), str(c && c.note, 80)].filter(Boolean).join(" · "),
  })).filter((c) => c.name);

  if (docType === "terms") {
    const rawLimits = (parsed.limits && typeof parsed.limits === "object" ? parsed.limits : {}) as Record<string, unknown>;
    const d = (rawLimits.deductiblePerVisit && typeof rawLimits.deductiblePerVisit === "object" ? rawLimits.deductiblePerVisit : {}) as Record<string, unknown>;
    const profile: PolicyProfile = normalizeProfile({
      id: "profile-" + Date.now(),
      source: "terms_upload",
      insurer,
      productName,
      contractDate: dateStr(parsed.contractDate) || "",
      generation,
      generationLabel: GENERATION_LABEL[generation] || "세대 미확인",
      termsVerified: true,
      estimateOnly: false,
      limits: {
        coveredReimbursementRate: numOrNull(rawLimits.coveredReimbursementRate),
        uncoveredReimbursementRate: numOrNull(rawLimits.uncoveredReimbursementRate),
        outpatientDaysPerDisease: numOrNull(rawLimits.outpatientDaysPerDisease),
        outpatientWindowDays: numOrNull(rawLimits.outpatientWindowDays),
        outpatientResetDays: numOrNull(rawLimits.outpatientResetDays),
        outpatientCountPerYear: numOrNull(rawLimits.outpatientCountPerYear),
        inpatientDaysPerDisease: numOrNull(rawLimits.inpatientDaysPerDisease),
        inpatientResetDays: numOrNull(rawLimits.inpatientResetDays),
        injuryExpiryDays: numOrNull(rawLimits.injuryExpiryDays),
        cumulativeMedicalReject: rawLimits.cumulativeMedicalReject === "none" ? "none" : numOrNull(rawLimits.cumulativeMedicalReject),
        cumulativeDailyReject: rawLimits.cumulativeDailyReject === "none" ? "none" : numOrNull(rawLimits.cumulativeDailyReject),
        deductiblePerVisit: {
          clinic: numOrNull(d.clinic),
          hospital: numOrNull(d.hospital),
          generalHospital: numOrNull(d.generalHospital),
          tertiary: numOrNull(d.tertiary),
        },
        nonCoveredSurchargeTiers: Array.isArray(rawLimits.nonCoveredSurchargeTiers) ? rawLimits.nonCoveredSurchargeTiers.map((x) => Number(x) || 0) : null,
        specialNonCovered: Array.isArray(rawLimits.specialNonCovered) ? (rawLimits.specialNonCovered as { name?: string }[]) : [],
        medicalAnnualLimit: numOrNull(rawLimits.medicalAnnualLimit),
        roomDiffRate: numOrNull(rawLimits.roomDiffRate),
      },
      exclusions: Array.isArray(parsed.exclusions) ? (parsed.exclusions as unknown[]).slice(0, 15).map((x) => str(x, 100)).filter(Boolean) : [],
      notes: Array.isArray(parsed.specialNotes) ? (parsed.specialNotes as unknown[]).slice(0, 10).map((x) => str(x, 160)).filter(Boolean) : [],
      coverages,
      limitBasis: "약관 원문 기준",
    });
    return NextResponse.json({ ok: true, kind: "terms", profile, confidence: pick(parsed.confidence, ["high", "medium", "low"], "medium"), model: r.model });
  }

  const policy = {
    insurer,
    productName,
    policyNumber: parsed.policyNumber ? str(parsed.policyNumber, 40) : null,
    contractDate: dateStr(parsed.contractDate),
    policyType: str(parsed.policyType, 20) || "unknown",
    generation,
    coverages,
    specialNotes: Array.isArray(parsed.specialNotes) ? (parsed.specialNotes as unknown[]).slice(0, 20).map((x) => str(x, 160)).filter(Boolean) : [],
  };
  return NextResponse.json({ ok: true, kind: "policy", policy, confidence: pick(parsed.confidence, ["high", "medium", "low"], "medium"), model: r.model });
}
