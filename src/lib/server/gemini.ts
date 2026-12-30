// 청구전 — 판독 서버 공통 호출 모듈 (서버 전용 · 4da46ff 판독 파이프라인 이식)
// - API 키는 process.env.GEMINI_API_KEY 에서만 읽는다. 클라이언트로 내려보내지 않는다.
// - 모델 폴백: gemini-3.5-flash-lite → gemini-3.5-flash
// - 키가 없으면 no_server_key 를 돌려주고, 앱의 수동 입력·텍스트 대조 흐름은 키 없이도 그대로 동작한다.

const MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash"];
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_OUTPUT_TOKENS = 8192;
const sleepMs = (ms: number) => new Promise((res) => setTimeout(res, ms));

export function hasServerKey(): boolean {
  return !!String(process.env.GEMINI_API_KEY || "").trim();
}

export interface GeminiPart {
  text?: string;
  inline_data?: { mime_type: string; data: string };
}

export interface GeminiResult {
  ok: boolean;
  status?: number;
  text?: string;
  model?: string;
  finishReason?: string;
  truncated?: boolean;
  error?: string;
  budgetExhausted?: boolean;
}

async function callGemini(model: string, key: string, payload: Record<string, unknown>, timeoutMs: number) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${ENDPOINT}/${model}:generateContent?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const raw = await resp.text();
    let data: { error?: { message?: string }; candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] } | null = null;
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
    if (!resp.ok) {
      const msg = (data && data.error && data.error.message) || `HTTP ${resp.status}`;
      return { ok: false, status: resp.status, error: msg };
    }
    const cand = data && data.candidates && data.candidates[0];
    const text = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts.map((p) => p.text || "").join("") : "";
    const finishReason = cand && cand.finishReason ? String(cand.finishReason) : "";
    if (!text) return { ok: false, status: resp.status, error: finishReason ? "empty_response_" + finishReason : "empty_response", finishReason };
    return { ok: true, text, finishReason };
  } catch (e) {
    const err = e as { name?: string; message?: string };
    return { ok: false, error: err && err.name === "AbortError" ? "timeout" : (err && err.message) || "network_error" };
  } finally {
    clearTimeout(timer);
  }
}

export async function runGemini(opts: {
  parts: GeminiPart[];
  system?: string;
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  deadlineMs?: number;
}): Promise<GeminiResult> {
  const o = opts || { parts: [] };
  const key = String(process.env.GEMINI_API_KEY || "").trim();
  if (!key) return { ok: false, status: 503, error: "no_server_key" };

  const maxTokens = Math.min(MAX_OUTPUT_TOKENS, Math.max(64, Math.round(Number(o.maxTokens) || 2048)));
  const tRaw = Number(o.temperature);
  const temperature = Number.isFinite(tRaw) ? Math.min(1, Math.max(0, tRaw)) : 0.1;
  const payload: Record<string, unknown> = {
    contents: [{ role: "user", parts: o.parts || [] }],
    generationConfig: { temperature, maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 } } as Record<string, unknown>,
  };
  if (o.system) payload.systemInstruction = { parts: [{ text: String(o.system) }] };
  if (o.json !== false) (payload.generationConfig as Record<string, unknown>).responseMimeType = "application/json";

  const payloadFor = (model: string, p: Record<string, unknown>) => {
    if (model !== "gemini-3.5-flash-lite") return p;
    try {
      const gc = p.generationConfig as Record<string, unknown>;
      if (!gc || !gc.thinkingConfig) return p;
      const copy = JSON.parse(JSON.stringify(p)) as Record<string, unknown>;
      delete (copy.generationConfig as Record<string, unknown>).thinkingConfig;
      return copy;
    } catch {
      return p;
    }
  };

  const timeoutMs = Math.min(55000, Math.max(5000, Number(o.timeoutMs) || 45000));
  const deadlineMs = Number(o.deadlineMs) > 0 ? Number(o.deadlineMs) : 0;
  const minAttemptMs = 6000;
  const SAFETY_MS = 500;
  const remainingMs = () => (deadlineMs ? deadlineMs - Date.now() : Infinity);
  const canStart = () => !deadlineMs || remainingMs() >= minAttemptMs;
  const callTimeout = () => (deadlineMs ? Math.max(1000, Math.min(timeoutMs, remainingMs() - SAFETY_MS)) : timeoutMs);

  let last: GeminiResult = { ok: false, error: "no_model_available" };
  let budgetExhausted = false;
  for (const model of MODELS) {
    if (!canStart()) {
      budgetExhausted = true;
      break;
    }
    let r: GeminiResult | null = null;
    for (let attempt = 0; attempt <= 2; attempt++) {
      if (!canStart()) {
        budgetExhausted = true;
        break;
      }
      r = await callGemini(model, key, payloadFor(model, payload), callTimeout());
      if (!r.ok && r.status === 400) {
        const plain = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
        delete (plain.generationConfig as Record<string, unknown>).thinkingConfig;
        r = await callGemini(model, key, plain, callTimeout());
      }
      if (r.ok) {
        if (r.finishReason === "MAX_TOKENS") {
          return { ok: true, text: r.text, model, finishReason: "MAX_TOKENS", truncated: true };
        }
        return { ok: true, text: r.text, model, finishReason: r.finishReason, truncated: false };
      }
      const transient = r.status === 429 || r.status === 500 || r.status === 503;
      if (!transient || attempt >= 2) break;
      const wait = 900 * Math.pow(2, attempt);
      await sleepMs(wait);
    }
    if (!r || !r.ok) {
      if (r) last = r;
      if (budgetExhausted) break;
      const msg = String((r && r.error) || "");
      const retryable =
        r &&
        (r.status === 404 ||
          r.status === 429 ||
          (typeof r.status === "number" && r.status >= 500) ||
          r.error === "timeout" ||
          /no longer available|not found|not supported|high demand|overloaded|try again/i.test(msg));
      if (retryable) {
        if (!canStart()) {
          budgetExhausted = true;
          break;
        }
        continue;
      }
      break;
    }
    break;
  }
  if (budgetExhausted) {
    return {
      ok: false,
      error: last && last.error && last.error !== "no_model_available" ? last.error : "timeout",
      status: last ? last.status : undefined,
      budgetExhausted: true,
    };
  }
  return { ok: false, error: last.error || "upstream_error", status: last.status };
}

export function extractJson(text: string | undefined): Record<string, unknown> | null {
  let s = String(text || "").trim();
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    // continue
  }
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(s.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      // ignore
    }
  }
  return null;
}
