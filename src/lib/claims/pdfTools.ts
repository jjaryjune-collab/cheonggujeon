// 청구전 — 브라우저 로컬 PDF 도구 (pdf.js 기반)
// · 암호 걸린 PDF 판정·해제(비밀번호는 메모리에서만 일회성 사용 · 저장/전송/로깅 0)
// · 암호 PDF 비밀번호 일괄 적용(같은 비밀번호로 남은 암호 PDF 모두 열기) — 메모리 변수 전용,
//   모달 취소 · 판독 큐 종료 · pagehide · beforeunload 에서 즉시 null 로 초기화한다.
// · PDF 페이지를 JPEG(data URL)로 렌더해 판독 API 로 보낼 준비를 한다.
// · 파일 내용 SHA-256 해시(이름·크기·수정시각이 달라도 내용이 같으면 같은 파일로 잡는다).

export const PDF_PW_HINT_TEXT = "힌트: 보통 생년월일 6자리(YYMMDD)예요. (예: 900101)";
export const PDF_UNLOCK_MAX_PAGES = 50;
export const PDF_RENDER_MAX_SIDE = 1800;
export const PDF_RENDER_QUALITY = 0.86;
export const PDF_FAST_MAX_BYTES = 2400000; // 2.4MB 이하 = 원본 PDF 그대로 전송
export const PDF_DOC_MAX_BYTES = 30 * 1024 * 1024;

interface PdfJsLib {
  getDocument: (params: Record<string, unknown>) => { promise: Promise<PdfDoc> };
  GlobalWorkerOptions: { workerSrc: string };
}
interface PdfDoc {
  numPages: number;
  getPage: (n: number) => Promise<PdfPage>;
  getPermissions?: () => Promise<unknown>;
  destroy: () => Promise<void>;
}
interface PdfPage {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: Record<string, unknown>) => { promise: Promise<void> };
  cleanup?: () => void;
}

const pdfUnlockState: { libPromise: Promise<PdfJsLib> | null; batchPw: string | null; pagehideInstalled: boolean } = {
  libPromise: null,
  batchPw: null,
  pagehideInstalled: false,
};

/** 일괄 적용 비밀번호(메모리 전용) — 저장(localStorage)·서버 전송·콘솔 로그 0. */
export function getBatchPw(): string | null {
  return pdfUnlockState.batchPw;
}
export function setBatchPw(pw: string | null): void {
  pdfUnlockState.batchPw = pw ? String(pw) : null;
}
export function resetBatchPw(): void {
  pdfUnlockState.batchPw = null;
}

let pagehideBound = false;
/** 클라이언트 마운트 시 1회 호출 — 페이지 이탈 시 일괄 비밀번호를 메모리에서 지운다. */
export function bindPdfPagehideReset(): void {
  if (pagehideBound || typeof window === "undefined") return;
  pagehideBound = true;
  pdfUnlockState.pagehideInstalled = true;
  try {
    window.addEventListener("pagehide", resetBatchPw);
    window.addEventListener("beforeunload", resetBatchPw);
  } catch {
    // ignore
  }
}

export function pdfBytesHaveEncrypt(bytes: Uint8Array): boolean {
  const pat = [47, 69, 110, 99, 114, 121, 112, 116]; // "/Encrypt"
  const n = bytes.length;
  for (let i = 0; i <= n - pat.length; i++) {
    if (bytes[i] !== 47) continue;
    let ok = true;
    for (let j = 1; j < pat.length; j++) {
      if (bytes[i + j] !== pat[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export function pdfIsPasswordError(e: unknown): boolean {
  if (!e) return false;
  const err = e as { name?: string; code?: number; message?: string };
  return err.name === "PasswordException" || err.code === 1 || err.code === 2 || /password/i.test(String(err.message || ""));
}

export function pdfOpenParams(bytes: Uint8Array, password: string | null): Record<string, unknown> {
  const params: Record<string, unknown> = {
    data: bytes.slice(),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  };
  if (password != null) params.password = password;
  return params;
}

export async function loadPdfLib(): Promise<PdfJsLib> {
  if (!pdfUnlockState.libPromise) {
    const base = "/vendor/pdfjs/";
    pdfUnlockState.libPromise = (import(/* webpackIgnore: true */ base + "pdf.mjs") as Promise<PdfJsLib>)
      .then((lib) => {
        if (lib && lib.GlobalWorkerOptions) lib.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
        return lib;
      })
      .catch((e) => {
        pdfUnlockState.libPromise = null;
        throw e;
      });
  }
  return pdfUnlockState.libPromise;
}

/** 6자리 생년월일이면 19·20으로 시작하는 8자리도, 8자리면 끝 6자리도 함께 시도한다. */
export function pdfPasswordVariants(raw: string | null | undefined): string[] {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return [];
  const out = [s];
  if (/^[0-9]+$/.test(s)) {
    if (s.length === 6) out.push("19" + s, "20" + s);
    else if (s.length === 8) out.push(s.slice(2));
  }
  return out.filter((v, i, a) => v && a.indexOf(v) === i);
}

export async function pdfCheckPassword(lib: PdfJsLib, bytes: Uint8Array, password: string | null): Promise<boolean> {
  let doc: PdfDoc | null = null;
  try {
    doc = await lib.getDocument(pdfOpenParams(bytes, password)).promise;
    return true;
  } catch (e) {
    if (pdfIsPasswordError(e)) return false;
    throw e;
  } finally {
    if (doc) {
      try {
        await doc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

export interface PdfRenderOpts {
  maxPages?: number;
  maxSide?: number;
  quality?: number;
  onPage?: (page: number, total: number) => void;
}

async function renderDoc(doc: PdfDoc, opts: PdfRenderOpts = {}): Promise<string[]> {
  const maxPages = Number(opts.maxPages) > 0 ? Number(opts.maxPages) : PDF_UNLOCK_MAX_PAGES;
  const maxSide = Number(opts.maxSide) > 0 ? Number(opts.maxSide) : PDF_RENDER_MAX_SIDE;
  const quality = Number(opts.quality) > 0 ? Number(opts.quality) : PDF_RENDER_QUALITY;
  try {
    const total = Math.min(doc.numPages || 0, maxPages);
    const pages: string[] = [];
    for (let p = 1; p <= total; p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const side = Math.max(base.width || 1, base.height || 1);
      const scale = Math.min(3, maxSide / side);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(vp.width));
      canvas.height = Math.max(1, Math.ceil(vp.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas_unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      pages.push(canvas.toDataURL("image/jpeg", quality));
      if (page.cleanup) page.cleanup();
      if (typeof opts.onPage === "function") {
        try {
          opts.onPage(p, total);
        } catch {
          // ignore
        }
      }
    }
    return pages;
  } finally {
    try {
      await doc.destroy();
    } catch {
      // ignore
    }
  }
}

export async function pdfRenderPages(
  lib: PdfJsLib,
  bytes: Uint8Array,
  password: string | null,
  opts: PdfRenderOpts = {},
): Promise<string[]> {
  const doc = await lib.getDocument(pdfOpenParams(bytes, password)).promise;
  return renderDoc(doc, opts);
}

export async function pdfRenderDoc(doc: PdfDoc, opts: PdfRenderOpts = {}): Promise<string[]> {
  return renderDoc(doc, opts);
}

export async function pdfNumPages(lib: PdfJsLib, bytes: Uint8Array, password: string | null): Promise<number> {
  let doc: PdfDoc | null = null;
  try {
    doc = await lib.getDocument(pdfOpenParams(bytes, password)).promise;
    return doc.numPages || 0;
  } finally {
    if (doc) {
      try {
        await doc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

/* ── 파일 내용 SHA-256 해시(16진수) ── */
function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

export async function sha256HexOfBytes(bytes: Uint8Array): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle) return "";
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const dig = await crypto.subtle.digest("SHA-256", copy.buffer);
  return toHex(dig);
}

export async function sha256KeyOfFile(file: File): Promise<string> {
  try {
    if (!file || typeof file.arrayBuffer !== "function" || typeof crypto === "undefined" || !crypto.subtle) return "";
    const buf = await file.arrayBuffer();
    return await sha256HexOfBytes(new Uint8Array(buf));
  } catch {
    return "";
  }
}

export function fileKeyOf(file: File): string {
  if (!file) return "";
  return [file.name || "", Number(file.size) || 0, Math.floor((Number(file.lastModified) || 0) / 1000)].join("|");
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return bytes + "B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + "KB";
  return (bytes / (1024 * 1024)).toFixed(1) + "MB";
}

export function isPdfFile(f: File | null | undefined): boolean {
  if (!f) return false;
  return f.type === "application/pdf" || /\.pdf$/i.test(f.name || "");
}
export function isImageFile(f: File | null | undefined): boolean {
  if (!f) return false;
  return /^image\//.test(f.type || "") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name || "");
}

/* ── PDF 준비 오류 코드 → 안내 문구 ── */
export class PdfPrepError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(code + (detail ? ":" + detail : ""));
    this.code = code;
  }
}

export function pdfPrepErrorText(e: unknown): string {
  const err = e as { code?: string; message?: string };
  const msg = String((err && err.message) || e || "");
  const code = (err && err.code) || msg.split(":")[0];
  const file = msg.indexOf(":") >= 0 ? msg.slice(msg.indexOf(":") + 1) : "";
  if (code === "PDF_LOCKED") return "비밀번호가 걸린 PDF예요. 열람 비밀번호를 입력하지 않아 판독하지 못했어요" + (file ? ": " + file : "");
  if (code === "PDF_BROKEN") return "손상된 PDF — 파일이 손상됐거나 읽을 수 없는 PDF예요. 다시 내려받거나 다른 파일로 시도해 주세요" + (file ? ": " + file : "");
  if (code === "PDF_ENGINE") return "PDF 해제 기능을 불러오지 못했어요. 새로고침 후 다시 시도해 주세요.";
  if (code === "PDF_READ") return "PDF 파일을 읽지 못했어요" + (file ? ": " + file : "");
  if (code === "PDF_TOO_LARGE") return "PDF 파일은 최대 30MB까지 올릴 수 있어요 — 쪽을 나눠 올려 주세요" + (file ? ": " + file : "");
  if (code === "IMAGE_DECODE") return "이 이미지는 브라우저에서 변환하지 못했어요. JPG·PNG로 저장해 올려 주세요: " + file;
  if (code === "PDF_EMPTY") return "빈 PDF라 판독할 쪽이 없어요: " + file;
  if (code === "PDF_TOO_MANY_PAGES") return "PDF 쪽수가 너무 많아요 (현재 " + file + "쪽) — 한 번에 최대 50쪽까지 판독할 수 있어요. 나눠서 올려 주세요.";
  return msg || "PDF를 준비하지 못했어요.";
}

export interface PdfPagePayload {
  name: string;
  mime: string;
  data: string;
  _page?: number;
}

/** 렌더된 페이지(data URL) → 판독 API payload. 이름 규칙: "{stem}.jpg" 또는 "{stem} {n}쪽.jpg" */
export function pdfPagePayloads(file: File, pages: string[]): PdfPagePayload[] {
  const baseName = String(file.name || "문서").replace(/\.pdf$/i, "");
  return (pages || []).map((dataUrl, i) => ({
    name: pages.length > 1 ? `${baseName} ${i + 1}쪽.jpg` : `${baseName}.jpg`,
    mime: "image/jpeg",
    data: String(dataUrl).split(",")[1] || "",
    _page: i + 1,
  }));
}

/* ── 약관 PDF 텍스트 추출(대용량 약관은 페이지 이미지 대신 텍스트만 보낸다) ── */
export interface PdfTextPage {
  page: number;
  total: number;
  text: string;
}

export async function pdfExtractTextPages(
  lib: PdfJsLib,
  bytes: Uint8Array,
  password: string | null,
  opts: { maxPages?: number; onPage?: (page: number, total: number) => void } = {},
): Promise<PdfTextPage[]> {
  const doc = (await lib.getDocument(pdfOpenParams(bytes, password)).promise) as unknown as {
    numPages: number;
    getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: { str?: string }[] }>; cleanup?: () => void }>;
    destroy: () => Promise<void>;
  };
  const maxPages = Math.min(Number(opts.maxPages) > 0 ? Number(opts.maxPages) : 220, doc.numPages || 0);
  const out: PdfTextPage[] = [];
  try {
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      let text = "";
      try {
        const tc = await page.getTextContent();
        text = (tc.items || [])
          .map((it) => (it && it.str ? it.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      } catch {
        text = "";
      }
      if (page.cleanup) page.cleanup();
      if (text) out.push({ page: p, total: doc.numPages || maxPages, text });
      if (typeof opts.onPage === "function") {
        try {
          opts.onPage(p, maxPages);
        } catch {
          // ignore
        }
      }
    }
  } finally {
    try {
      await doc.destroy();
    } catch {
      // ignore
    }
  }
  return out;
}

/** UTF-8 문자열 → base64 (큰 문자열 안전) */
export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(String(text || ""));
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as unknown as number[]);
  }
  return btoa(bin);
}
