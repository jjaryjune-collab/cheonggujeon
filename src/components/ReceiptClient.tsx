"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import PdfPasswordModal, { usePdfPassword } from "@/components/PdfPasswordModal";
import CGVisitEngine from "@/lib/claims/visitEngine";
import { aiFailureText, netFailureText, postJsonRetry } from "@/lib/claims/apiClient";
import { prepareFilePayloads } from "@/lib/claims/filePayload";
import { bindPdfPagehideReset, resetBatchPw, sha256KeyOfFile, sizeText } from "@/lib/claims/pdfTools";
import { computeProfileExpected, type PolicyProfile } from "@/lib/claims/profileCalc";
import { calculateExpected } from "@/lib/insurance/engine";
import { formatSignedWon, formatWon, parseInputAmount, toInputAmount } from "@/lib/insurance/format";
import type { Policy } from "@/lib/insurance/types";

const PROFILE_KEY = "cheonggujeon:profile:v1";

interface ReceiptDoc {
  fileName: string;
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
  pharmacyFor?: string;
  warnings?: string[];
  confidence?: string;
  notes?: string;
}

interface VisitCard {
  key: string;
  date: string;
  hospitalName: string;
  hospitalNames: string[];
  hospitalType: string;
  cause: string;
  visit: string;
  nhi: string;
  diagnosis: string;
  admitDays: number | null;
  amounts: { covered: number; uncovered: number; drug: number; excluded: number; roomDiff: number };
  totals: { final: number; eligibleBase: number; printed?: number };
  docs: { id: string; fileName?: string; kind?: string }[];
  ledger?: { type: string; text: string }[];
  warnings: string[];
  needsConfirm?: string[];
  isPharmacy?: boolean;
}

interface QueueItem {
  id: string;
  file: File;
  name: string;
  size: number;
  hash: string;
  status: "waiting" | "duplicate" | "running" | "ok" | "failed";
  msg: string;
}

interface ReceiptClientProps {
  policies: Policy[];
  initialSampleId: string;
}

const HOSP_LABEL: Record<string, string> = {
  upper: "상급종합병원",
  tertiary: "종합병원",
  general: "병원·의원",
  dental_clinic: "치과·의원",
  oriental: "한방·의원",
  pharmacy: "약국",
  unknown: "미확인",
};

function readProfile(): PolicyProfile | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as PolicyProfile) : null;
  } catch {
    return null;
  }
}

export default function ReceiptClient({ policies, initialSampleId }: ReceiptClientProps) {
  const initialPolicy = policies.find((p) => p.sampleId === initialSampleId) ?? policies[0];
  const [sampleId, setSampleId] = useState(initialPolicy.sampleId);
  const [profile, setProfile] = useState<PolicyProfile | null>(null);
  const [useProfile, setUseProfile] = useState(false);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [docs, setDocs] = useState<ReceiptDoc[]>([]);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [manualShown, setManualShown] = useState(false);
  // 직접 금액 입력
  const [brand, setBrand] = useState("");
  const [covered, setCovered] = useState("17000");
  const [uncovered, setUncovered] = useState("33000");
  const [drug, setDrug] = useState("8000");
  const [excluded, setExcluded] = useState("0");
  const [roomDiff, setRoomDiff] = useState("0");
  const [days, setDays] = useState("1");
  const [hosp, setHosp] = useState("general");
  const [cause, setCause] = useState<"injury" | "disease" | "unknown">("disease");
  const [visit, setVisit] = useState<"in" | "out" | "unknown">("out");
  const [nhi, setNhi] = useState<"yes" | "no" | "auto" | "unknown">("yes");
  const [diagnosis, setDiagnosis] = useState("급성 기관지염");
  const pw = usePdfPassword();
  const idRef = useRef(0);
  const runningRef = useRef(false);

  useEffect(() => {
    bindPdfPagehideReset();
    const p = readProfile();
    if (p) {
      setProfile(p);
      setUseProfile(true);
    }
    const onStorage = () => {
      const next = readProfile();
      setProfile(next);
      if (next) setUseProfile(true);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      resetBatchPw();
    };
  }, []);

  const policy = policies.find((p) => p.sampleId === sampleId) ?? policies[0];
  const activeProfile = useProfile ? profile : null;

  async function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setErr("");
    setMsg("");
    const created: QueueItem[] = files.map((file) => ({
      id: "rq-" + Date.now() + "-" + idRef.current++,
      file,
      name: file.name,
      size: file.size,
      hash: "",
      status: "waiting",
      msg: "대기",
    }));
    setItems((prev) => [...prev, ...created]);
    for (const item of created) {
      const hash = await sha256KeyOfFile(item.file);
      setItems((prev) => {
        const dup = prev.some((x) => x.id !== item.id && x.hash && hash && x.hash === hash);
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
      setMsg("판독할 영수증·세부내역서 파일을 먼저 올려 주세요.");
      return;
    }
    runningRef.current = true;
    setRunning(true);
    setErr("");
    setMsg("");
    let collected = docs.slice();
    let noKey = false;
    try {
      for (const it of targets) {
        if (noKey) break;
        setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "running", msg: "AI 판독 준비 중…" } : x)));
        try {
          const payloads = await prepareFilePayloads(it.file, pw.ask, "영수증·세부내역서", (m) => {
            setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, msg: m } : x)));
          });
          setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, msg: "판독 중…" } : x)));
          const r = await postJsonRetry("/api/analyze", { files: payloads }, 75000);
          const data = (r.data || {}) as Record<string, unknown>;
          if (!data.ok) {
            const code = String(data.error || "");
            if (code === "no_server_key") noKey = true;
            throw new Error(aiFailureText(data, r.status));
          }
          const gotDocs = (Array.isArray(data.documents) ? data.documents : data.summary ? [data.summary] : []) as ReceiptDoc[];
          collected = collected.concat(gotDocs);
          setDocs(collected);
          setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "ok", msg: `판독 완료 · 문서 ${gotDocs.length}개` } : x)));
        } catch (e) {
          const m = e instanceof Error ? e.message : netFailureText(e);
          setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "failed", msg: m } : x)));
        }
      }
    } finally {
      // 판독 큐 종료 — 암호 PDF 일괄 비밀번호를 메모리에서 지운다.
      resetBatchPw();
      runningRef.current = false;
      setRunning(false);
      if (noKey) setErr("판독 서버 키가 아직 연결되지 않았어요. 아래 [직접 금액 입력]으로 금액을 넣어 예상 지급액을 계산할 수 있어요.");
    }
  }

  const visits: VisitCard[] = useMemo(() => {
    if (!docs.length) return [];
    try {
      const built = CGVisitEngine.buildVisits(docs, { merges: [], pharmacy: {}, cardEdits: {} }) as { visits: VisitCard[] };
      return built.visits || [];
    } catch {
      return [];
    }
  }, [docs]);

  function calcForVisit(card: VisitCard): { net: number | null; total: number; items: { label: string; value: string; negative?: boolean }[]; needsConfirm: boolean; title: string } {
    const total = card.amounts.covered + card.amounts.uncovered + card.amounts.drug + card.amounts.roomDiff;
    if (activeProfile) {
      const res = computeProfileExpected(activeProfile, {
        cause: card.cause === "injury" ? "injury" : card.cause === "disease" ? "disease" : "unknown",
        visit: card.visit === "in" ? "in" : card.visit === "out" ? "out" : "unknown",
        nhi: card.nhi === "yes" || card.nhi === "no" || card.nhi === "auto" ? card.nhi : "unknown",
        covered: card.amounts.covered,
        uncovered: card.amounts.uncovered,
        drug: card.amounts.drug,
        excluded: card.amounts.excluded,
        roomDiff: card.amounts.roomDiff,
        days: Math.max(1, Number(card.admitDays) || 1),
        hosp: card.hospitalType || "unknown",
        diagnosis: card.diagnosis,
      });
      return {
        net: res.net,
        total: res.total,
        items: res.items.map((it) => ({ label: it.name, value: it.val < 0 ? formatSignedWon(it.val) : formatWon(it.val), negative: it.val < 0 })),
        needsConfirm: res.needsConfirm || res.needsTerms,
        title: res.covTitle,
      };
    }
    // 업로드 약관 프로필이 없으면 선택한 가상 샘플 증권의 가상 약관으로 계산한다.
    const calc = calculateExpected(policy, {
      visitType: card.visit === "in" ? "inpatient" : "outpatient",
      days: Math.max(1, Number(card.admitDays) || 1),
      selfPay: card.amounts.covered,
      nonCovered: card.amounts.uncovered,
      prescription: card.amounts.drug,
      diseaseName: card.diagnosis || null,
    });
    return {
      net: calc.expectedTotal,
      total: calc.billedTotal,
      items: calc.lines.map((line) => ({ label: line.name, value: formatWon(line.expected), negative: false })),
      needsConfirm: false,
      title: `${policy.sampleId} 가상 약관 기준`,
    };
  }

  const manualNum = (s: string) => parseInputAmount(s) ?? 0;
  const manualResult = useMemo(() => {
    if (activeProfile) {
      return computeProfileExpected(activeProfile, {
        cause,
        visit,
        nhi,
        covered: manualNum(covered),
        uncovered: manualNum(uncovered),
        drug: manualNum(drug),
        excluded: manualNum(excluded),
        roomDiff: manualNum(roomDiff),
        days: Math.max(1, manualNum(days) || 1),
        hosp,
        diagnosis,
      });
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProfile, cause, visit, nhi, covered, uncovered, drug, excluded, roomDiff, days, hosp, diagnosis]);

  const manualSampleCalc = useMemo(() => {
    if (activeProfile) return null;
    return calculateExpected(policy, {
      visitType: visit === "in" ? "inpatient" : "outpatient",
      days: Math.max(1, manualNum(days) || 1),
      selfPay: manualNum(covered),
      nonCovered: manualNum(uncovered),
      prescription: manualNum(drug),
      diseaseName: diagnosis || null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProfile, policy, visit, days, covered, uncovered, drug, diagnosis]);

  function fillSample() {
    setBrand("가상 샘플");
    setCovered("17000");
    setUncovered("33000");
    setDrug("8000");
    setExcluded("0");
    setRoomDiff("0");
    setDays("1");
    setHosp("general");
    setCause("disease");
    setVisit("out");
    setNhi("yes");
    setDiagnosis("급성 기관지염");
    setManualShown(true);
  }

  return (
    <div>
      <div className="fieldRow">
        <div className="field">
          <label className="fieldLabel" htmlFor="receipt-basis-select">
            예상 지급액 계산 기준
          </label>
          <select
            id="receipt-basis-select"
            className="select"
            value={useProfile && profile ? "profile" : sampleId}
            onChange={(e) => {
              if (e.target.value === "profile") setUseProfile(true);
              else {
                setUseProfile(false);
                setSampleId(e.target.value);
              }
            }}
          >
            {profile ? <option value="profile">업로드한 약관 프로필 · {profile.productName || profile.insurer || "내 약관"}</option> : null}
            {policies.map((p) => (
              <option key={p.sampleId} value={p.sampleId}>
                {p.sampleId} · {p.insurer.displayName}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="fine">
        {activeProfile
          ? `${activeProfile.generationLabel || "내 약관"} · ${activeProfile.productName || activeProfile.insurer || "업로드 약관"} 기준으로 계산해요.`
          : `${policy.sampleId} 가상 약관 기준으로 계산해요. (약관 프로필을 올리면 그 문서 기준으로 바뀌어요 · 예상 수령액 화면에서 올리기)`}
      </p>

      <div className="field">
        <label className="fieldLabel" htmlFor="receiptFilesInput">
          영수증 · 진료비 세부내역서 · 약국 영수증 (이미지/PDF, 여러 개)
          <span className="fieldHint">암호 PDF는 비밀번호 일괄 적용 가능</span>
        </label>
        <input
          id="receiptFilesInput"
          className="fileInput"
          type="file"
          multiple
          accept="image/*,application/pdf"
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {items.length > 0 ? (
        <div className="queueBox" id="receiptFilesList" aria-live="polite">
          <ul className="queueList">
            {items.map((it) => (
              <li key={it.id} className={`queueItem queue--${it.status}`}>
                <span className="queueName">{it.name}</span>
                <span className="queueSize">{sizeText(it.size)}</span>
                <span className="queueMsg">{it.msg}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="actions actionsTight">
        <button type="button" id="receiptAnalyzeBtn" className="btn btnPrimary" disabled={running} onClick={() => void runAnalyze()}>
          {running ? "순차 판독 중…" : "판독하고 예상 지급액 계산"}
        </button>
        <button type="button" id="receiptManualBtn" className="btn" onClick={() => setManualShown((v) => !v)}>
          {manualShown ? "직접 금액 입력 접기" : "직접 금액 입력"}
        </button>
        <button type="button" className="btn" onClick={fillSample}>
          가상 샘플 값 채우기
        </button>
      </div>
      {msg ? (
        <p className="noticeInfo" role="status" style={{ marginTop: 10 }}>
          {msg}
        </p>
      ) : null}
      {err ? (
        <p className="notice" role="alert" style={{ marginTop: 10 }}>
          {err}
        </p>
      ) : null}

      <div id="receiptResult" aria-live="polite">
        {visits.length > 0 ? (
          <>
            <div className="resultHead" style={{ marginTop: 18 }}>
              <span className="resultKicker">방문(진료일 × 병원)별 예상 지급액</span>
              <span className="blockMeta">문서 {docs.length}개 · 방문 카드 {visits.length}개</span>
            </div>
            {visits.map((card) => {
              const r = calcForVisit(card);
              return (
                <div key={card.key} className="visitCard" style={{ marginTop: 14 }}>
                  <p className="subTitle">
                    {card.date || "진료일 미확인"} · {card.hospitalName || "병원명 미확인"} ({HOSP_LABEL[card.hospitalType] || card.hospitalType})
                    {card.isPharmacy ? " · 약국" : ""}
                  </p>
                  <p className="fine">
                    {card.cause === "injury" ? "상해" : card.cause === "disease" ? "질병" : "원인 미확인"} ·{" "}
                    {card.visit === "in" ? `입원 ${card.admitDays || "?"}일` : card.visit === "out" ? "통원" : "입원/통원 미확인"}
                    {card.diagnosis ? ` · ${card.diagnosis}` : ""}
                    {" · "}
                    급여 {formatWon(card.amounts.covered)} · 비급여 {formatWon(card.amounts.uncovered)} · 약제비 {formatWon(card.amounts.drug)}
                    {card.amounts.roomDiff ? ` · 병실차액 ${formatWon(card.amounts.roomDiff)}` : ""}
                  </p>
                  {card.ledger && card.ledger.length ? (
                    <ul className="dashList fine">
                      {card.ledger.map((l, i) => (
                        <li key={i}>{l.text}</li>
                      ))}
                    </ul>
                  ) : null}
                  {card.warnings && card.warnings.length ? <p className="fine">{card.warnings.join(" / ")}</p> : null}
                  <p className="fine">예상 지급액 ({r.title})</p>
                  <p className="amountBig">{r.net == null ? "확인 필요" : formatWon(r.net)}</p>
                  {r.needsConfirm ? <p className="notice">판독값 중 확인하지 못한 항목이 있어 계산을 보류했어요 — 직접 금액 입력에서 선택해 주세요.</p> : null}
                  <div className="tableWrap" style={{ marginTop: 8 }}>
                    <table className="table table--compact">
                      <thead>
                        <tr>
                          <th scope="col">계산 항목</th>
                          <th scope="col" className="thNum">
                            금액
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.items.map((it, i) => (
                          <tr key={i}>
                            <td className="tdName">{it.label}</td>
                            <td className="tdNum">{it.value}</td>
                          </tr>
                        ))}
                        <tr className="totalRow">
                          <td>예상 지급액</td>
                          <td className="tdNum">{r.net == null ? "—" : formatWon(r.net)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </>
        ) : null}
      </div>

      {manualShown ? (
        <div id="receiptManualForm" style={{ marginTop: 20 }}>
          <p className="subTitle">직접 금액 입력 → 예상 지급액</p>
          <div className="fieldRow">
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-cause">
                원인
              </label>
              <select id="rm-cause" className="select" value={cause} onChange={(e) => setCause(e.target.value as typeof cause)}>
                <option value="disease">질병</option>
                <option value="injury">상해</option>
                <option value="unknown">모름</option>
              </select>
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-visit">
                진료 형태
              </label>
              <select id="rm-visit" className="select" value={visit} onChange={(e) => setVisit(e.target.value as typeof visit)}>
                <option value="out">통원(외래)</option>
                <option value="in">입원</option>
                <option value="unknown">모름</option>
              </select>
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-nhi">
                건강보험 적용
              </label>
              <select id="rm-nhi" className="select" value={nhi} onChange={(e) => setNhi(e.target.value as typeof nhi)}>
                <option value="yes">적용(급여)</option>
                <option value="no">미적용(비급여)</option>
                <option value="auto">자동차·산재</option>
                <option value="unknown">모름</option>
              </select>
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-hosp">
                의료기관 종류
              </label>
              <select id="rm-hosp" className="select" value={hosp} onChange={(e) => setHosp(e.target.value)}>
                <option value="general">병원·의원</option>
                <option value="tertiary">종합병원</option>
                <option value="upper">상급종합병원</option>
                <option value="dental_clinic">치과</option>
                <option value="oriental">한방</option>
              </select>
            </div>
          </div>
          <div className="fieldRow">
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-diagnosis">
                질병·진단명
              </label>
              <input id="rm-diagnosis" className="input" type="text" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-days">
                입원 일수
              </label>
              <input id="rm-days" className="input" type="text" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-brand">
                병원명
              </label>
              <input id="rm-brand" className="input" type="text" value={brand} onChange={(e) => setBrand(e.target.value)} />
            </div>
          </div>
          <div className="fieldRow">
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-covered">
                급여 본인부담금
              </label>
              <input id="rm-covered" className="input" type="text" inputMode="numeric" value={covered} onChange={(e) => setCovered(toInputAmount(manualNum(e.target.value)))} />
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-uncovered">
                비급여
              </label>
              <input id="rm-uncovered" className="input" type="text" inputMode="numeric" value={uncovered} onChange={(e) => setUncovered(toInputAmount(manualNum(e.target.value)))} />
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-drug">
                처방 약제비
              </label>
              <input id="rm-drug" className="input" type="text" inputMode="numeric" value={drug} onChange={(e) => setDrug(toInputAmount(manualNum(e.target.value)))} />
            </div>
          </div>
          <div className="fieldRow">
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-excluded">
                제외 항목
              </label>
              <input id="rm-excluded" className="input" type="text" inputMode="numeric" value={excluded} onChange={(e) => setExcluded(toInputAmount(manualNum(e.target.value)))} />
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="rm-room">
                상급병실료 차액
              </label>
              <input id="rm-room" className="input" type="text" inputMode="numeric" value={roomDiff} onChange={(e) => setRoomDiff(toInputAmount(manualNum(e.target.value)))} />
            </div>
          </div>

          <div id="receiptManualResult" aria-live="polite" style={{ marginTop: 12 }}>
            {activeProfile && manualResult ? (
              <>
                <p className="fine">
                  {manualResult.covTitle} · 총 의료비 {formatWon(manualResult.total)} · 공제 {manualResult.deduct == null ? "—" : formatWon(manualResult.deduct)}
                </p>
                <p className="amountBig">{manualResult.net == null ? "확인 필요" : formatWon(manualResult.net)}</p>
                <div className="tableWrap" style={{ marginTop: 8 }}>
                  <table className="table table--compact">
                    <thead>
                      <tr>
                        <th scope="col">계산 항목</th>
                        <th scope="col" className="thNum">
                          금액
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {manualResult.items.map((it) => (
                        <tr key={it.key}>
                          <td className="tdName">
                            {it.name}
                            <span className="tdSub">{it.desc}</span>
                          </td>
                          <td className="tdNum">{it.val < 0 ? formatSignedWon(it.val) : formatWon(it.val)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : manualSampleCalc ? (
              <>
                <p className="fine">
                  {policy.sampleId} 가상 약관 기준 · 영수증 결제액 {formatWon(manualSampleCalc.billedTotal)} · 공제 {formatWon(manualSampleCalc.deductTotal)}
                </p>
                <p className="amountBig" id="receiptManualAmt">
                  {formatWon(manualSampleCalc.expectedTotal)}
                </p>
                <div className="tableWrap" style={{ marginTop: 8 }}>
                  <table className="table table--compact">
                    <thead>
                      <tr>
                        <th scope="col">담보</th>
                        <th scope="col" className="thNum">
                          예상
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {manualSampleCalc.lines.map((line) => (
                        <tr key={line.termId}>
                          <td className="tdName">
                            {line.name}
                            <span className="tdSub">{line.clause}</span>
                          </td>
                          <td className="tdNum">{formatWon(line.expected)}</td>
                        </tr>
                      ))}
                      <tr className="totalRow">
                        <td>예상 지급액</td>
                        <td className="tdNum">{formatWon(manualSampleCalc.expectedTotal)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <p className="fine" style={{ marginTop: 16 }}>
        영수증 판독은 판독 서버 키가 있을 때 동작해요. 키가 없어도 [직접 금액 입력]으로 금액을 넣어 예상 지급액을 계산할 수 있고, 암호 PDF는 브라우저
        메모리에서만 잠금을 풀어 페이지 이미지로 판독을 요청해요.
      </p>

      <PdfPasswordModal state={pw.modal} onSubmit={(p, all) => void pw.submit(p, all)} onCancel={pw.cancel} />
    </div>
  );
}
