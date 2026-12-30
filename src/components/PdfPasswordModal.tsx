"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  PDF_PW_HINT_TEXT,
  getBatchPw,
  loadPdfLib,
  pdfCheckPassword,
  pdfPasswordVariants,
  resetBatchPw,
  setBatchPw,
} from "@/lib/claims/pdfTools";

export interface PwModalState {
  open: boolean;
  fileName: string;
  label: string;
  desc: string;
  error: string;
  submitting: boolean;
}

export interface AskPasswordOptions {
  fileName: string;
  label: string; // "지급내역서" | "영수증·세부내역서" | "약관" | "보험증권"
  bytes: Uint8Array;
  batchTried?: boolean;
}

/**
 * 암호 PDF 비밀번호 모달 훅.
 * · '같은 비밀번호로 남은 암호 PDF 모두 열기' 체크 시 검증된 비밀번호를 모듈 메모리 목록(batchPw)에만 둔다.
 * · 모달 취소 · 판독 큐 종료(resetBatchPw) · pagehide · beforeunload 에서 즉시 null.
 * · 비밀번호는 저장(localStorage)·서버 전송·콘솔 로그 0.
 */
export function usePdfPassword() {
  const [modal, setModal] = useState<PwModalState>({
    open: false,
    fileName: "",
    label: "",
    desc: "",
    error: "",
    submitting: false,
  });
  const resolverRef = useRef<((res: { pw: string; applyAll: boolean } | null) => void) | null>(null);
  const bytesRef = useRef<Uint8Array | null>(null);
  const openRef = useRef(false);

  const ask = useCallback((opts: AskPasswordOptions): Promise<{ pw: string; applyAll: boolean } | null> => {
    const batchTried = opts.batchTried != null ? opts.batchTried : !!getBatchPw();
    const desc =
      `비밀번호가 걸린 ${opts.label} PDF예요. 열람 비밀번호를 입력해 주세요.` +
      (batchTried ? " (앞서 일괄 적용한 비밀번호로 열리지 않아 이 파일만 따로 입력해요.)" : "");
    bytesRef.current = opts.bytes;
    openRef.current = true;
    setModal({ open: true, fileName: opts.fileName, label: opts.label, desc, error: "", submitting: false });
    return new Promise((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const submit = useCallback(async (raw: string, applyAll: boolean) => {
    const value = raw.trim();
    if (!value) {
      setModal((m) => ({ ...m, error: "비밀번호를 입력해 주세요." }));
      return;
    }
    setModal((m) => ({ ...m, submitting: true, error: "" }));
    try {
      const lib = await loadPdfLib();
      const bytes = bytesRef.current;
      if (!bytes) throw new Error("PDF를 읽지 못했어요");
      let used = "";
      for (const v of pdfPasswordVariants(value)) {
        if (await pdfCheckPassword(lib, bytes, v)) {
          used = v;
          break;
        }
      }
      if (!used) {
        setModal((m) => ({ ...m, submitting: false, error: "비밀번호가 맞지 않아요. 다시 입력해 주세요. (힌트: 보통 생년월일 6자리 YYMMDD)" }));
        return;
      }
      // 체크박스: 같은 비밀번호로 남은 암호 PDF 모두 열기 — 메모리 변수에만 임시 보관(저장·전송·로그 0)
      if (applyAll) setBatchPw(used);
      openRef.current = false;
      setModal((m) => ({ ...m, open: false, submitting: false, error: "" }));
      const r = resolverRef.current;
      resolverRef.current = null;
      if (r) r({ pw: used, applyAll });
    } catch (e) {
      setModal((m) => ({ ...m, submitting: false, error: "PDF를 해제하지 못했어요: " + String((e as Error)?.message || e) }));
    }
  }, []);

  const cancel = useCallback(() => {
    if (modal.submitting) return;
    resetBatchPw();
    openRef.current = false;
    setModal((m) => ({ ...m, open: false, submitting: false, error: "" }));
    const r = resolverRef.current;
    resolverRef.current = null;
    if (r) r(null);
  }, [modal.submitting]);

  return { modal, ask, submit, cancel };
}

interface PdfPasswordModalProps {
  state: PwModalState;
  onSubmit: (pw: string, applyAll: boolean) => void;
  onCancel: () => void;
}

/** 암호 PDF 비밀번호 입력 모달 — 열람 비밀번호가 걸린 PDF 일 때만 표시된다. */
export default function PdfPasswordModal({ state, onSubmit, onCancel }: PdfPasswordModalProps) {
  const [pw, setPw] = useState("");
  const [applyAll, setApplyAll] = useState(false);
  // 다른 파일의 모달이 열리면 입력값·체크박스를 초기화한다(E2E: fallback 모달에서 체크박스 해제 상태).
  useEffect(() => {
    if (state.open) {
      setPw("");
      setApplyAll(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.open, state.fileName]);

  return (
    <div id="pdfPwModal" className="pwModal" hidden={!state.open} role="dialog" aria-modal="true" aria-labelledby="pdfPwTitle">
      <div className="pwSheet">
        <h2 className="pwTitle" id="pdfPwTitle">
          암호 걸린 PDF 잠금 해제
        </h2>
        <p className="pwFile" id="pdfPwFile">
          {state.fileName}
        </p>
        <p className="pwDesc" id="pdfPwDesc">
          {state.desc}
        </p>
        <p className="fine" id="pdfPwHint">
          {PDF_PW_HINT_TEXT}
        </p>
        <label className="pwLabel" htmlFor="pdfPwInput">
          열람 비밀번호
        </label>
        <input
          id="pdfPwInput"
          className="input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pw}
          disabled={state.submitting}
          onChange={(event) => setPw(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onSubmit(pw, applyAll);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onCancel();
            }
          }}
        />
        <label className="pwCheck" htmlFor="pdfPwApplyAll">
          <input
            id="pdfPwApplyAll"
            type="checkbox"
            checked={applyAll}
            disabled={state.submitting}
            onChange={(event) => setApplyAll(event.target.checked)}
          />
          <span>같은 비밀번호로 남은 암호 PDF 모두 열기</span>
        </label>
        <p className="fine">비밀번호는 이 브라우저 메모리에서만 그 자리에서 쓰고 저장·전송하지 않으며, 이 배치가 끝나면 바로 지워요.</p>
        <p className="pwError" id="pdfPwError" role="alert" hidden={!state.error}>
          {state.error}
        </p>
        <div className="pwActions">
          <button type="button" id="pdfPwUnlock" className="btn btnPrimary" disabled={state.submitting} onClick={() => onSubmit(pw, applyAll)}>
            {state.submitting ? "해제 확인 중…" : "잠금 해제"}
          </button>
          <button type="button" id="pdfPwCancel" className="btn" disabled={state.submitting} onClick={onCancel}>
            취소
          </button>
        </div>
      </div>
    </div>
  );
}
