"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import PdfPasswordModal, { usePdfPassword } from "@/components/PdfPasswordModal";
import {
  canonicalClaim,
  categoryLabel,
  claimReceiptKey,
  dedupePaymentRecords,
  mergeClaimRows,
  summarizeClaims,
  type ClaimRow,
} from "@/lib/claims/paymentClaims";
import { buildLimitGauges, type LimitLike, type PolicyProfile } from "@/lib/claims/profileCalc";
import {
  bindPdfPagehideReset,
  resetBatchPw,
  sha256KeyOfFile,
  sizeText,
} from "@/lib/claims/pdfTools";
import { prepareFilePayloads } from "@/lib/claims/filePayload";
import { aiFailureText, netFailureText, postJsonRetry } from "@/lib/claims/apiClient";
import { formatNumber, formatWon } from "@/lib/insurance/format";
import type { Policy } from "@/lib/insurance/types";

const CLAIMS_KEY = "cheonggujeon:past-claims:v1";
const PROFILE_KEY = "cheonggujeon:profile:v1";

type ItemStatus = "waiting" | "duplicate" | "running" | "ok" | "reference" | "failed";

interface QueueItem {
  id: string;
  file: File;
  name: string;
  size: number;
  hash: string;
  status: ItemStatus;
  msg: string;
  error?: string;
}

interface PastClaimsPanelProps {
  policies: Policy[];
  initialSampleId: string;
}

interface PaymentsResp {
  ok?: boolean;
  claims?: ClaimRow[];
  docType?: string;
  summaryOnly?: boolean;
  error?: string;
  hint?: string;
}

function loadStoredClaims(): ClaimRow[] {
  try {
    const raw = window.localStorage.getItem(CLAIMS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as ClaimRow[];
    if (!Array.isArray(list)) return [];
    return dedupePaymentRecords(list).kept;
  } catch {
    return [];
  }
}

function saveStoredClaims(list: ClaimRow[]): void {
  try {
    window.localStorage.setItem(CLAIMS_KEY, JSON.stringify(list.slice(0, 400)));
  } catch {
    // 저장소를 못 쓰면 화면 계산만 동작한다.
  }
}

function loadStoredProfile(): PolicyProfile | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PolicyProfile;
  } catch {
    return null;
  }
}

function policyToLimitLike(policy: Policy): LimitLike {
  const c = policy.cumulativeLimit;
  if (!c) return { source: "sample", productName: policy.productName, insurer: policy.insurer?.displayName, termsVerified: policy.termsVerified };
  return {
    source: "sample",
    productName: policy.productName,
    insurer: policy.insurer?.displayName,
    termsVerified: policy.termsVerified,
    limitBasis: c.basis,
    limits: {
      cumulativeMedicalReject: c.state === "stated" ? c.medical ?? null : c.state === "none" ? "none" : null,
      cumulativeDailyReject: c.state === "stated" ? c.daily ?? null : c.state === "none" ? "none" : null,
    },
  };
}

export default function PastClaimsPanel({ policies, initialSampleId }: PastClaimsPanelProps) {
  const initialPolicy = policies.find((p) => p.sampleId === initialSampleId) ?? policies[0];
  const [sampleId, setSampleId] = useState(initialPolicy.sampleId);
  const [profile, setProfile] = useState<PolicyProfile | null>(null);
  const [useProfile, setUseProfile] = useState(false);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [running, setRunning] = useState(false);
  const [batchMsg, setBatchMsg] = useState("");
  const idRef = useRef(0);
  const runningRef = useRef(false);
  const pw = usePdfPassword();

  useEffect(() => {
    bindPdfPagehideReset();
    setClaims(loadStoredClaims());
    const p = loadStoredProfile();
    if (p) {
      setProfile(p);
      setUseProfile(true);
    }
    return () => {
      resetBatchPw();
    };
  }, []);

  // 다른 화면(프로필 패널)에서 프로필이 바뀌어도 다시 읽는다.
  useEffect(() => {
    const onStorage = () => {
      const p = loadStoredProfile();
      setProfile(p);
      if (p) setUseProfile(true);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onStorage);
    };
  }, []);

  const policy = policies.find((p) => p.sampleId === sampleId) ?? policies[0];
  const summary = useMemo(() => summarizeClaims(claims), [claims]);

  const limitLike: LimitLike | null = useProfile && profile ? profile : policyToLimitLike(policy);
  const gauges = useMemo(
    () => buildLimitGauges(limitLike, summary.gaugeMedical, summary.gaugeDaily),
    [limitLike, summary.gaugeMedical, summary.gaugeDaily],
  );
  const fixedCat = summary.byCat.fixed;
  const unknownCat = summary.byCat.unknown;

  async function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setBatchMsg("");
    const created: QueueItem[] = files.map((file) => ({
      id: "pq-" + Date.now() + "-" + idRef.current++,
      file,
      name: file.name,
      size: file.size,
      hash: "",
      status: "waiting",
      msg: "대기",
    }));
    setItems((prev) => [...prev, ...created]);
    // 파일 내용 SHA-256 해시 — 이름·크기·수정시각이 달라도 내용이 같은 PDF 는 같은 파일로 잡는다.
    for (const item of created) {
      const hash = await sha256KeyOfFile(item.file);
      setItems((prev) => {
        const dup = prev.some((x) => x.id !== item.id && x.hash && hash && x.hash === hash && (x.status === "waiting" || x.status === "ok" || x.status === "reference"));
        return prev.map((x) => {
          if (x.id !== item.id) return x;
          if (dup && hash) return { ...x, hash, status: "duplicate", msg: "같은 내용의 파일이 이미 목록에 있어요 (내용 해시 동일)" };
          return { ...x, hash };
        });
      });
    }
  }

  async function runAnalyze() {
    if (runningRef.current) return;
    const targets = items.filter((it) => it.status === "waiting" || it.status === "failed");
    if (!targets.length) {
      setBatchMsg("판독할 지급내역서 파일을 먼저 올려 주세요.");
      return;
    }
    runningRef.current = true;
    setRunning(true);
    setBatchMsg("");
    let working = claims.slice();
    let noKey = false;
    try {
      for (const it of targets) {
        if (noKey) break;
        setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "running", msg: "AI 판독 준비 중…", error: undefined } : x)));
        try {
          const payloads = await prepareFilePayloads(it.file, pw.ask, "지급내역서", (msg) => {
            setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, msg } : x)));
          });
          setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, msg: "AI 판독 중…" } : x)));
          const r = await postJsonRetry("/api/payments", { files: payloads }, 75000, (n) => {
            setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, msg: `일시 오류 — 자동 재시도 ${n}/1…` } : x)));
          });
          const data = (r.data || {}) as PaymentsResp;
          if (!data.ok) {
            const code = String(data.error || "parse_failed");
            if (code === "no_server_key") noKey = true;
            throw new Error(aiFailureText(data, r.status));
          }
          const incoming = Array.isArray(data.claims) ? data.claims : [];
          const summaryOnly = !!data.summaryOnly || data.docType === "summary";
          if (summaryOnly || (!incoming.length && summaryOnly)) {
            setItems((prev) =>
              prev.map((x) =>
                x.id === it.id
                  ? { ...x, status: "reference", msg: "요약표·누계표·지급총괄표 PDF — 개별 지급건으로 합산하지 않았어요 (대조 기준용)" }
                  : x,
              ),
            );
            continue;
          }
          if (!incoming.length) {
            setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "failed", msg: "지급내역을 찾지 못했어요" } : x)));
            continue;
          }
          // 4da46ff P0 — (접수번호, 지급회차) 1차 키로 총합 줄 + 세부 영수증 줄을 1건으로 병합한다.
          // 기존 목록 전체 + 이번 파일의 지급건을 mergeClaimRows 로 다시 정리(반복 실행 안전).
          const canon = incoming.map((c) => canonicalClaim(c));
          const before = working.length;
          const mergedAll = mergeClaimRows(working.concat(canon)).claims;
          const addedN = Math.max(0, mergedAll.length - before);
          const dupN = Math.max(0, incoming.length - addedN);
          working = mergedAll;
          saveStoredClaims(working);
          setClaims(working);
          setItems((prev) =>
            prev.map((x) =>
              x.id === it.id
                ? {
                    ...x,
                    status: addedN ? "ok" : "duplicate",
                    msg: addedN ? `지급건 ${addedN}건 반영${dupN ? ` · 중복 ${dupN}건 제외` : ""}` : `이미 있는 지급건 ${dupN}건 — 중복 제외`,
                  }
                : x,
            ),
          );
        } catch (e) {
          const msg = e instanceof Error ? e.message : netFailureText(e);
          setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "failed", msg, error: msg } : x)));
        }
      }
    } finally {
      // 판독 큐 종료 — 암호 PDF 일괄 비밀번호를 메모리에서 지운다.
      resetBatchPw();
      runningRef.current = false;
      setRunning(false);
      if (noKey) setBatchMsg("판독 서버 키가 아직 연결되지 않았어요. 카톡·지급내역 텍스트 붙여넣기로도 대조할 수 있어요.");
    }
  }

  function clearAll() {
    setItems([]);
    setClaims([]);
    saveStoredClaims([]);
    setBatchMsg("");
    resetBatchPw();
  }

  function removeItem(id: string) {
    setItems((prev) => prev.filter((x) => x.id !== id));
  }

  const waitingCount = items.filter((it) => it.status === "waiting" || it.status === "failed").length;

  return (
    <section className="pastClaims" aria-labelledby="past-title">
      <div className="blockHead">
        <h2 className="sectionTitle" id="past-title">
          지급내역서 일괄 업로드 · 누적 지급 합계와 한도 게이지
        </h2>
        <span className="blockMeta">(접수번호, 지급회차) 병합 · 내용 해시 중복 차단</span>
      </div>

      <div className="fieldRow">
        <div className="field">
          <label className="fieldLabel" htmlFor="past-limit-basis">
            누적 한도 기준 (증권·약관)
          </label>
          <select
            id="past-limit-basis"
            className="select"
            value={useProfile && profile ? "profile" : sampleId}
            onChange={(event) => {
              if (event.target.value === "profile") {
                setUseProfile(true);
              } else {
                setUseProfile(false);
                setSampleId(event.target.value);
              }
            }}
          >
            {profile ? <option value="profile">업로드한 약관 프로필 · {profile.productName || profile.insurer || "내 약관"}</option> : null}
            {policies.map((p) => (
              <option key={p.sampleId} value={p.sampleId}>
                {p.sampleId} · {p.insurer.displayName} ({p.cumulativeLimit?.state === "stated" ? "한도 명시" : p.cumulativeLimit?.state === "none" ? "규정 없음" : "미확인"})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field">
        <label className="fieldLabel" htmlFor="pastFilesInput">
          지급내역서 PDF·이미지 (여러 개 한 번에)
          <span className="fieldHint">암호 PDF는 비밀번호 일괄 적용 가능</span>
        </label>
        <input
          id="pastFilesInput"
          className="fileInput"
          type="file"
          multiple
          accept="image/*,application/pdf"
          onChange={(event) => {
            if (event.target.files) void addFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {items.length > 0 ? (
        <div className="queueBox" id="pastFilesList" aria-live="polite">
          <ul className="queueList">
            {items.map((it) => (
              <li key={it.id} className={`queueItem queue--${it.status}`}>
                <span className="queueName">{it.name}</span>
                <span className="queueSize">{sizeText(it.size)}</span>
                <span className="queueMsg">{it.msg}</span>
                {it.status === "waiting" || it.status === "failed" || it.status === "duplicate" ? (
                  <button type="button" className="queueX" aria-label={`${it.name} 빼기`} onClick={() => removeItem(it.id)}>
                    ×
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="actions actionsTight">
        <button type="button" id="pastAnalyzeBtn" className="btn btnPrimary" disabled={running} onClick={() => void runAnalyze()}>
          {running ? "순차 판독 중…" : `지급내역서 판독하기${waitingCount ? ` (${waitingCount}개)` : ""}`}
        </button>
        {items.length > 0 || claims.length > 0 ? (
          <button type="button" className="btn" onClick={clearAll} disabled={running}>
            목록 비우기
          </button>
        ) : null}
      </div>
      <p className="fine">
        파일 내용이 같으면 이름이 달라도 한 번만 판독해요(SHA-256 내용 해시). 요약표·누계표·지급총괄표 PDF는 개별 지급건으로 합산하지 않고
        대조 기준으로만 표시해요. 판독에는 판독 서버 키가 필요하고, 판독 결과는 이 브라우저(localStorage)에만 저장돼요.
      </p>
      {batchMsg ? (
        <p className="notice" role="status" style={{ marginTop: 10 }}>
          {batchMsg}
        </p>
      ) : null}

      <div id="pastClaimsBox" className="pastBox" aria-live="polite">
        {claims.length === 0 && items.length === 0 ? (
          <p className="noticeInfo" style={{ marginTop: 14 }}>
            과거 보험금 지급내역서를 올리면 (접수번호, 지급회차) 기준으로 같은 접수건의 총합 줄과 세부 영수증 줄을 한 번만 합산해
            누적 지급 합계와 한도 게이지를 보여 줘요. 아직 올린 파일이 없어요.
          </p>
        ) : null}

        {claims.length > 0 ? (
          <>
            <div className="resultHead" style={{ marginTop: 18 }}>
              <span className="resultKicker">누적 지급 합계</span>
              <span className="blockMeta">
                영수증 세부 {formatNumber(summary.lineCount)}줄 · 고유 접수건 {formatNumber(summary.uniqueCount)}건
                {summary.needsCheckCount > 0 ? ` · 확인 필요 ${summary.needsCheckCount}건` : ""}
              </span>
            </div>
            <p className="amountBig" id="pastTotalAmt">
              {formatWon(summary.sum)}
            </p>
            <p className="fine" id="pastCountLine">
              영수증 세부 {formatNumber(summary.lineCount)}줄 · 고유 접수건 {formatNumber(summary.uniqueCount)}건
            </p>
            <p className="fine" id="pastCountNote">
              영수증 세부 {formatNumber(summary.lineCount)}줄을 (접수번호 · 지급회차) 기준으로 묶어 고유 접수건 {formatNumber(summary.uniqueCount)}건으로
              계산해요 — 같은 접수건의 총합 줄과 세부 영수증 줄은 한 번만 합산해요.
            </p>

            <div className="tableWrap" style={{ marginTop: 12 }}>
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">구분</th>
                    <th scope="col" className="thNum">
                      건수
                    </th>
                    <th scope="col" className="thNum">
                      합계
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>실손</td>
                    <td className="tdNum">{formatNumber(summary.byCat.medical.count)}</td>
                    <td className="tdNum">{formatWon(summary.byCat.medical.sum)}</td>
                  </tr>
                  <tr>
                    <td>입원일당</td>
                    <td className="tdNum">{formatNumber(summary.byCat.daily_allowance.count)}</td>
                    <td className="tdNum">{formatWon(summary.byCat.daily_allowance.sum)}</td>
                  </tr>
                  <tr>
                    <td>정액</td>
                    <td className="tdNum">{formatNumber(fixedCat.count)}</td>
                    <td className="tdNum">{formatWon(fixedCat.sum)}</td>
                  </tr>
                  {unknownCat.count > 0 ? (
                    <tr>
                      <td>구분 불명</td>
                      <td className="tdNum">{formatNumber(unknownCat.count)}</td>
                      <td className="tdNum">{formatWon(unknownCat.sum)}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>

            <div className="gaugeBlock" style={{ marginTop: 14 }}>
              {/* 실손 누적 한도 게이지 — 입원일당 한도와 분리해 표시한다(합산 금지) */}
              <div className="gauge" data-gauge-split="medical" data-limit-state={gauges.medical.state}>
                <div className="gaugeHead">
                  <span className="gaugeLabel">실손 누적 한도</span>
                  <span className="gaugePct">
                    {gauges.medical.state === "stated" && gauges.medical.pct != null
                      ? `${gauges.medical.pct.toFixed(2)}%`
                      : gauges.medical.state === "none"
                        ? "한도 규정 없음"
                        : "한도 미확인"}
                  </span>
                </div>
                <div className="gaugeSub">{gauges.medical.headline}</div>
                {gauges.medical.state === "stated" && gauges.medical.pct != null ? (
                  <div className="gaugeBar" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, gauges.medical.pct)}%` }} />
                  </div>
                ) : null}
              </div>
              <div className="gauge" data-gauge-split="daily" data-limit-state={gauges.daily.state}>
                <div className="gaugeHead">
                  <span className="gaugeLabel">입원일당 별도 한도</span>
                  <span className="gaugePct">
                    {gauges.daily.state === "stated" && gauges.daily.pct != null
                      ? `${gauges.daily.pct.toFixed(1)}%`
                      : gauges.daily.state === "none"
                        ? "한도 규정 없음"
                        : "한도 미확인"}
                  </span>
                </div>
                <div className="gaugeSub">{gauges.daily.headline}</div>
                {gauges.daily.state === "stated" && gauges.daily.pct != null ? (
                  <div className="gaugeBar" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, gauges.daily.pct)}%` }} />
                  </div>
                ) : null}
              </div>
              <p className="fine" data-gauge-split="fixed">
                기타 정액 한도 제외 {formatNumber(fixedCat.count)}건 {formatWon(fixedCat.sum)} · 정액 담보는 누적 한도 게이지에서 제외해요.
              </p>
            </div>

            <div className="tableWrap" style={{ marginTop: 14 }}>
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">접수 · 회차</th>
                    <th scope="col">진료일</th>
                    <th scope="col">담보</th>
                    <th scope="col" className="thNum">
                      지급액
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {claims.slice(0, 80).map((c, idx) => {
                    const key = claimReceiptKey(c);
                    return (
                      <tr key={(c.id ? String(c.id) : `c-${idx}`) + "-" + idx}>
                        <td className="tdName">
                          {c.receiptNo ? `${c.receiptNo}${c.claimSeq ? ` · ${c.claimSeq}회차` : ""}` : "접수번호 없음"}
                          {(Number(c.mergedFrom) || 1) > 1 ? <span className="tdSub">세부 {Number(c.mergedFrom)}줄 병합</span> : null}
                          {c.needsCheck ? <span className="tdSub tdWarn">확인 필요 · {c.checkReason || "총합 ≠ 세부 합"}</span> : null}
                          {!key && c.receiptNo ? null : null}
                        </td>
                        <td>{c.treatmentDate || "—"}</td>
                        <td className="tdName">
                          {c.coverageName || "—"}
                          <span className="tdSub">{categoryLabel(String(c.category || "unknown"))}</span>
                        </td>
                        <td className="tdNum">{formatWon(Number(c.paidAmount) || 0)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {claims.length > 80 ? <p className="fine">최근 80건만 표시해요 (전체 {claims.length}건은 브라우저에 저장됨).</p> : null}
          </>
        ) : null}
      </div>

      <PdfPasswordModal state={pw.modal} onSubmit={(p, all) => void pw.submit(p, all)} onCancel={pw.cancel} />
    </section>
  );
}
