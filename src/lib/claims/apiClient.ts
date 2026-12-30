// 청구전 — 브라우저 → 판독 API 호출 도우미 (오류 문구·재시도)

export class ApiErr extends Error {
  code: string;
  status: number;
  constructor(message: string, code = "error", status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

interface ApiResponseData {
  ok?: boolean;
  error?: string;
  hint?: string;
  [key: string]: unknown;
}

/** 서버 응답(ok:false)을 원인별 안내 문구로 바꾼다. */
export function aiFailureText(data: unknown, httpStatus?: number): string {
  const d = (data || {}) as ApiResponseData;
  if (d.hint) return String(d.hint);
  const code = String(d.error || "");
  const st = Number(httpStatus) || 0;
  if (code === "encrypted_pdf") return "비밀번호가 걸린 PDF예요. 열람 비밀번호를 입력해 주세요.";
  if (code === "timeout" || code === "budget_exhausted") return "시간 초과 — 판독 시간이 너무 오래 걸려요. 잠시 후 다시 시도하거나 파일을 나눠 올려 주세요.";
  if (code === "rate_limited" || code === "too_many_requests" || st === 429) return "API 한도 초과(429) — 지금 요청이 많거나 사용 한도에 걸렸어요. 1~2분 뒤 다시 시도해 주세요.";
  if (code === "quota_balance" || st === 402) return "API 잔액·결제 한도 초과(402) — 판독 서비스의 잔액이 부족해요. 잠시 후 다시 시도해 주세요.";
  if (code === "invalid_document") return "문서 형식 오류 — 파일이 손상됐거나 암호가 걸려 판독할 수 없는 형식이에요. 비밀번호가 걸린 PDF라면 잠금을 해제한 뒤 다시 시도해 주세요.";
  if (code === "model_error" || code === "upstream_unavailable") return "모델 오류 — 판독 서버가 잠시 응답하지 않아요" + (st ? " (HTTP " + st + ")" : "") + ". 잠시 후 다시 시도해 주세요.";
  if (code === "parse_failed" || code === "truncated") return "문서 판독 결과를 해석하지 못했어요. 잠시 후 다시 시도해 주세요.";
  if (code === "network_error") return "네트워크 오류 — 판독 서버에 연결하지 못했어요. 연결을 확인하고 다시 시도해 주세요.";
  if (code === "no_server_key") return "판독 서버 키가 아직 연결되지 않았어요. 직접 금액 입력이나 카톡·지급내역 텍스트 붙여넣기로도 계산할 수 있어요.";
  if (st >= 400) return "판독 서버 오류(HTTP " + st + ") — 잠시 후 다시 시도해 주세요.";
  return code ? "판독하지 못했어요 (" + code + "). 잠시 후 다시 시도해 주세요." : "판독하지 못했어요. 잠시 후 다시 시도해 주세요.";
}

/** fetch 자체가 실패한 경우(네트워크·브라우저 타임아웃)를 안내 문구로 바꾼다. */
export function netFailureText(e: unknown): string {
  const err = e as { name?: string; message?: string };
  const name = String((err && err.name) || "");
  const msg = String((err && err.message) || e || "");
  if (name === "AbortError" || /abort/i.test(msg)) return "시간 초과 — 서버 응답이 제한 시간 안에 오지 않았어요. 잠시 후 다시 시도해 주세요.";
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) return "네트워크 오류 — 판독 서버에 연결하지 못했어요. 연결을 확인하고 다시 시도해 주세요.";
  return msg || "요청을 보내지 못했어요.";
}

export interface JsonResult {
  status: number;
  ok: boolean;
  data: ApiResponseData | null;
}

export async function postJson(path: string, body: unknown, timeoutMs = 75000): Promise<JsonResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    let data: ApiResponseData | null = null;
    try {
      data = (await resp.json()) as ApiResponseData;
    } catch {
      data = null;
    }
    return { status: resp.status, ok: resp.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

/** 일시 오류(429·5xx·타임아웃)는 지수 백오프로 1회 재시도한다. */
export async function postJsonRetry(
  path: string,
  body: unknown,
  timeoutMs = 75000,
  onRetry?: (n: number) => void,
  maxRetries = 1,
): Promise<JsonResult> {
  let attempt = 0;
  let last: JsonResult | null = null;
  while (attempt <= maxRetries) {
    try {
      const r = await postJson(path, body, timeoutMs);
      last = r;
      const code = String((r.data && r.data.error) || "");
      const retriable = r.status === 429 || r.status >= 500 || code === "timeout" || code === "upstream_unavailable" || code === "model_error";
      if (!retriable || attempt >= maxRetries) return r;
    } catch (e) {
      const err = e as { name?: string };
      const retriable = err.name === "AbortError";
      if (!retriable || attempt >= maxRetries) throw e;
    }
    attempt++;
    if (onRetry) onRetry(attempt);
    await new Promise((res) => setTimeout(res, 1200 * attempt));
  }
  return last as JsonResult;
}
