// 청구전 — 업로드 파일(영수증·지급내역서·증권·약관) → 판독 API payload 준비
// · PDF: pdf.js 로 열어 암호 여부 판정 → 필요 시 비밀번호 모달(일괄 적용 메모리 전용) → 페이지 JPEG 로 렌더
// · 약관 PDF: 페이지가 많은 문서는 이미지 대신 쪽별 텍스트만 추출해 text/plain 으로 보낸다(원본 PDF 전송 0).
// · 이미지: 1600px 이하 JPEG 로 압축

import {
  PDF_DOC_MAX_BYTES,
  PDF_RENDER_MAX_SIDE,
  PDF_RENDER_QUALITY,
  PDF_UNLOCK_MAX_PAGES,
  PdfPrepError,
  getBatchPw,
  isImageFile,
  isPdfFile,
  loadPdfLib,
  pdfBytesHaveEncrypt,
  pdfCheckPassword,
  pdfExtractTextPages,
  pdfIsPasswordError,
  pdfOpenParams,
  pdfPagePayloads,
  pdfPasswordVariants,
  pdfRenderDoc,
  sizeText,
  utf8ToBase64,
  type PdfPagePayload,
} from "./pdfTools";
import type { AskPasswordOptions } from "@/components/PdfPasswordModal";

export type AskPwFn = (opts: AskPasswordOptions) => Promise<{ pw: string; applyAll: boolean } | null>;

const IMAGE_MAX_SIDE = 1600;
const IMAGE_QUALITY = 0.85;

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || "");
      const i = s.indexOf(",");
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    reader.onerror = () => reject(new Error("read_failed"));
    reader.readAsDataURL(blob);
  });
}

async function imageToPayload(file: File): Promise<PdfPagePayload> {
  // 작은 JPEG·PNG 는 그대로, 큰 이미지나 HEIC 등은 캔버스로 JPEG 압축한다.
  if ((file.type === "image/jpeg" || file.type === "image/png") && file.size <= 1200000) {
    return { name: file.name || "영수증.jpg", mime: file.type, data: await blobToBase64(file), _page: 1 };
  }
  try {
    const bitmap = await createImageBitmap(file);
    const side = Math.max(bitmap.width || 1, bitmap.height || 1);
    const scale = Math.min(1, IMAGE_MAX_SIDE / side);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no_ctx");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (typeof bitmap.close === "function") bitmap.close();
    const dataUrl = canvas.toDataURL("image/jpeg", IMAGE_QUALITY);
    const base = String(file.name || "영수증").replace(/\.[a-z0-9]+$/i, "");
    return { name: `${base}.jpg`, mime: "image/jpeg", data: dataUrl.split(",")[1] || "", _page: 1 };
  } catch {
    throw new PdfPrepError("IMAGE_DECODE", file.name);
  }
}

interface OpenedPdf {
  doc: {
    numPages: number;
    destroy: () => Promise<void>;
  };
  lib: Awaited<ReturnType<typeof loadPdfLib>>;
  bytes: Uint8Array;
  password: string | null;
}

/**
 * PDF 열기 + 암호 해제 흐름.
 *  ① 비밀번호 없이 열어 본다 → 열리면 통과
 *  ② 메모리 일괄 비밀번호(batchPw)가 있으면 자동 시도
 *  ③ 실패한 파일만 비밀번호 모달(ask) → 취소하면 PDF_LOCKED
 */
async function openPdf(file: File, ask: AskPwFn, label: string): Promise<OpenedPdf> {
  if (file.size > PDF_DOC_MAX_BYTES) throw new PdfPrepError("PDF_TOO_LARGE", `${file.name} · ${sizeText(file.size)}`);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new PdfPrepError("PDF_READ", file.name);
  }
  let lib: Awaited<ReturnType<typeof loadPdfLib>>;
  try {
    lib = await loadPdfLib();
  } catch {
    throw new PdfPrepError("PDF_ENGINE", "");
  }
  let doc: OpenedPdf["doc"] | null = null;
  let openErr: unknown = null;
  try {
    doc = (await lib.getDocument(pdfOpenParams(bytes, null)).promise) as unknown as OpenedPdf["doc"];
  } catch (e) {
    openErr = e;
  }
  if (doc) return { doc, lib, bytes, password: null };
  if (!pdfIsPasswordError(openErr) && !pdfBytesHaveEncrypt(bytes)) throw new PdfPrepError("PDF_BROKEN", file.name);
  const batch = getBatchPw();
  let password: string | null = null;
  if (batch) {
    for (const v of pdfPasswordVariants(batch)) {
      if (await pdfCheckPassword(lib, bytes, v)) {
        password = v;
        break;
      }
    }
  }
  if (!password) {
    const res = await ask({ fileName: file.name, label, bytes, batchTried: !!batch });
    if (!res) throw new PdfPrepError("PDF_LOCKED", file.name);
    password = res.pw;
  }
  try {
    doc = (await lib.getDocument(pdfOpenParams(bytes, password)).promise) as unknown as OpenedPdf["doc"];
  } catch (e) {
    if (pdfIsPasswordError(e)) throw new PdfPrepError("PDF_LOCKED", file.name);
    throw new PdfPrepError("PDF_BROKEN", file.name);
  }
  return { doc, lib, bytes, password };
}

/** 파일 1개 → 판독 payload 배열(페이지 JPEG 또는 이미지 1장). 지급내역서·영수증·증권용. */
export async function prepareFilePayloads(file: File, ask: AskPwFn, label: string, onStatus?: (msg: string) => void): Promise<PdfPagePayload[]> {
  if (isPdfFile(file)) {
    const opened = await openPdf(file, ask, label);
    const numPages = opened.doc.numPages || 0;
    if (!numPages) {
      try {
        await opened.doc.destroy();
      } catch {
        // ignore
      }
      throw new PdfPrepError("PDF_EMPTY", file.name);
    }
    if (numPages > PDF_UNLOCK_MAX_PAGES) {
      try {
        await opened.doc.destroy();
      } catch {
        // ignore
      }
      throw new PdfPrepError("PDF_TOO_MANY_PAGES", String(numPages));
    }
    if (onStatus) onStatus(`PDF 페이지 나누는 중… (0/${numPages}쪽)`);
    const pages = await pdfRenderDoc(opened.doc as never, {
      maxPages: PDF_UNLOCK_MAX_PAGES,
      maxSide: PDF_RENDER_MAX_SIDE,
      quality: PDF_RENDER_QUALITY,
      onPage: (p, total) => {
        if (onStatus) onStatus(`PDF 페이지 나누는 중… (${p}/${total}쪽)`);
      },
    });
    return pdfPagePayloads(file, pages);
  }
  if (isImageFile(file)) {
    if (onStatus) onStatus("이미지 변환 중…");
    return [await imageToPayload(file)];
  }
  throw new PdfPrepError("PDF_READ", `${file.name} — JPG·PNG·PDF만 올릴 수 있어요`);
}

/**
 * 약관·증권 PDF → 쪽별 텍스트 payload (대용량 약관 대응).
 * 텍스트가 추출되는 PDF 는 text/plain 쪽들을 보내고, 이미지로만 된 PDF 는 page JPGE 로 렌더한다.
 */
export async function prepareTermsPayloads(file: File, ask: AskPwFn, label: string, onStatus?: (msg: string) => void): Promise<PdfPagePayload[]> {
  if (!isPdfFile(file)) {
    if (isImageFile(file)) return [await imageToPayload(file)];
    throw new PdfPrepError("PDF_READ", `${file.name} — JPG·PNG·PDF만 올릴 수 있어요`);
  }
  const opened = await openPdf(file, ask, label);
  const numPages = opened.doc.numPages || 0;
  if (!numPages) {
    try {
      await opened.doc.destroy();
    } catch {
      // ignore
    }
    throw new PdfPrepError("PDF_EMPTY", file.name);
  }
  // ① 텍스트 추출 시도(최대 220쪽)
  const baseName = String(file.name || "문서").replace(/\.pdf$/i, "");
  let textPages: { page: number; total: number; text: string }[] = [];
  try {
    textPages = await pdfExtractTextPages(opened.lib, opened.bytes, opened.password, {
      maxPages: 220,
      onPage: (p, total) => {
        if (onStatus && p % 20 === 0) onStatus(`약관 텍스트 읽는 중… (${p}/${total}쪽)`);
      },
    });
  } catch {
    textPages = [];
  }
  try {
    await opened.doc.destroy();
  } catch {
    // ignore
  }
  if (textPages.length) {
    const payloads: PdfPagePayload[] = textPages.map((tp) => ({
      name: numPages > 1 ? `${baseName} ${tp.page}쪽(텍스트).txt` : `${baseName}.txt`,
      mime: "text/plain",
      data: utf8ToBase64(tp.text),
      _page: tp.page,
    }));
    // 너무 많으면 앞쪽 40쪽으로 줄여 요청 크기를 관리한다(텍스트가 있는 쪽 기준).
    return payloads.slice(0, 40);
  }
  // ② 텍스트가 없는(스캔) PDF → 페이지 이미지로 최대 30쪽
  if (numPages > 30) throw new PdfPrepError("PDF_TOO_MANY_PAGES", String(numPages));
  if (onStatus) onStatus(`PDF 페이지 나누는 중… (0/${numPages}쪽)`);
  const lib = await loadPdfLib();
  const pages = await pdfRenderDoc((await lib.getDocument(pdfOpenParams(opened.bytes, opened.password)).promise) as never, {
    maxPages: 30,
    maxSide: PDF_RENDER_MAX_SIDE,
    quality: PDF_RENDER_QUALITY,
    onPage: (p, total) => {
      if (onStatus) onStatus(`PDF 페이지 나누는 중… (${p}/${total}쪽)`);
    },
  });
  return pdfPagePayloads(file, pages);
}
