// 청구전 — 판독 실패 원인 분류 (서버 전용)
// · 판독 실패를 사용자 안내용 원인 코드 + 문구로 바꾼다.
// · 내부 API 키·엔드포인트·스택트레이스는 절대 문구에 넣지 않는다.

export const DOC_ENCRYPTED_HINT_POLICY = "비밀번호가 걸린 보험증권 PDF예요. 열람 비밀번호를 입력해 주세요.";
export const DOC_ENCRYPTED_HINT_TERMS = "비밀번호가 걸린 약관 PDF예요. 열람 비밀번호를 입력해 주세요.";
export const DOC_ENCRYPTED_HINT_GENERIC = "비밀번호가 걸린 PDF예요. 열람 비밀번호를 입력해 주세요.";
export const DOC_BROKEN_HINT = "손상된 PDF — 파일이 손상됐거나 읽을 수 없는 형식이에요. 다시 내려받거나 다른 파일로 시도해 주세요.";

export function classifyGeminiFailure(r: { status?: number; error?: string; budgetExhausted?: boolean }): { error: string; hint: string } {
  const status = Number(r && r.status) || 0;
  const msg = String((r && r.error) || "");
  const low = msg.toLowerCase();
  if (msg === "no_server_key") {
    return { error: "no_server_key", hint: "판독 서버 키가 아직 연결되지 않았어요. 잠시 후 다시 시도해 주세요." };
  }
  if ((r && r.budgetExhausted) || status === 408 || status === 504 || low.indexOf("timeout") >= 0 || low.indexOf("aborted") >= 0) {
    return { error: "timeout", hint: "시간 초과 — 판독 시간이 너무 오래 걸려요. 잠시 후 다시 시도하거나 파일을 쪽 단위로 나눠 올려 주세요." };
  }
  if (status === 402 || /billing|payment required|insufficient|credit|quota.*billing|billing.*quota/.test(low)) {
    return { error: "quota_balance", hint: "API 잔액·결제 한도 초과(402) — 판독 서비스의 잔액이 부족해요. 잠시 후 다시 시도해 주세요." };
  }
  if (status === 429 || /resource_exhausted|quota|rate limit|too many requests/.test(low)) {
    return { error: "rate_limited", hint: "API 한도 초과(429) — 지금 판독 요청이 많거나 사용 한도에 걸렸어요. 1~2분 뒤 다시 시도해 주세요." };
  }
  if (status === 401 || status === 403) {
    return { error: "ai_auth_error", hint: "판독 서버 인증 오류(HTTP " + status + ") — 잠시 후 다시 시도해 주세요." };
  }
  if (status === 400) {
    if (/invalid argument|unable to process|corrupt|malformed|empty|mime|media|file|image|pdf|unsupported|too large/i.test(msg)) {
      return { error: "invalid_document", hint: "문서 형식 오류 — 파일이 손상됐거나 암호가 걸려 판독할 수 없는 형식이에요. 비밀번호가 걸린 PDF라면 잠금을 해제한 뒤 다시 시도해 주세요." };
    }
    return { error: "model_error", hint: "모델 오류(HTTP 400) — 판독 요청 형식이 거절됐어요. 잠시 후 다시 시도해 주세요." };
  }
  if (status === 404) return { error: "model_error", hint: "모델 오류(HTTP 404) — 판독 모델을 찾을 수 없어요. 잠시 후 다시 시도해 주세요." };
  if (status === 500 || status === 502 || status === 503) {
    return { error: "upstream_unavailable", hint: "판독 서버 오류(HTTP " + status + ") — 잠시 후 다시 시도해 주세요." };
  }
  if (!status) return { error: "network_error", hint: "네트워크 오류 — 판독 서버에 연결하지 못했어요. 연결을 확인하고 다시 시도해 주세요." };
  return { error: "upstream_error", hint: "판독 서버 오류(HTTP " + status + ") — 잠시 후 다시 시도해 주세요." };
}

/** 서버로 넘어온 PDF 원문(base64)이 암호 걸린 PDF인지 보조 확인한다(자가 방어). */
export function looksEncryptedPdf(base64: string): boolean {
  try {
    const s0 = String(base64 || "");
    if (!s0 || s0.slice(0, 7) !== "JVBERi0") return false;
    const buf = Buffer.from(s0, "base64");
    if (buf.length < 8) return false;
    if (buf.subarray(0, 5).toString("latin1").indexOf("%PDF") !== 0) return false;
    const s = buf.toString("latin1");
    if (s.indexOf("/Encrypt") >= 0) return true;
    if (/\/En#63rypt/i.test(s) || /#2fEncrypt/i.test(s)) return true;
    return false;
  } catch {
    return false;
  }
}
