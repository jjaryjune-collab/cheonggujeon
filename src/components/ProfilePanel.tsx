"use client";

import { useEffect, useRef, useState } from "react";
import PdfPasswordModal, { usePdfPassword } from "@/components/PdfPasswordModal";
import { aiFailureText, netFailureText, postJson } from "@/lib/claims/apiClient";
import { prepareTermsPayloads } from "@/lib/claims/filePayload";
import {
  buildLimitGauges,
  computeProfileExpected,
  normalizeProfile,
  profileRuleChips,
  type PolicyProfile,
  type ProfileCoverage,
} from "@/lib/claims/profileCalc";
import { bindPdfPagehideReset, resetBatchPw } from "@/lib/claims/pdfTools";
import { formatSignedWon, formatWon, parseInputAmount, toInputAmount } from "@/lib/insurance/format";
import type { Policy } from "@/lib/insurance/types";

const PROFILE_KEY = "cheonggujeon:profile:v1";
const POLICY_KEY = "cheonggujeon:policy:v1";

interface UploadedPolicyInfo {
  insurer: string;
  productName: string;
  policyNumber?: string | null;
  contractDate?: string | null;
  policyType?: string;
  generation?: string;
  coverages: ProfileCoverage[];
  specialNotes?: string[];
}

interface ProfilePanelProps {
  /** 가상 샘플 증권 — 프로필이 없을 때 계산 예시로 쓰고, 프로필이 생기면 이 패널이 프로필 계산을 맡는다. */
  samplePolicy: Policy;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export default function ProfilePanel({ samplePolicy }: ProfilePanelProps) {
  const [profile, setProfile] = useState<PolicyProfile | null>(null);
  const [uploadedPolicy, setUploadedPolicy] = useState<UploadedPolicyInfo | null>(null);
  const [busy, setBusy] = useState<"" | "policy" | "terms" | "calc">("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  // 프로필 계산 입력 (질병·진료)
  const [cause, setCause] = useState<"injury" | "disease" | "unknown">("disease");
  const [visit, setVisit] = useState<"in" | "out" | "unknown">("out");
  const [nhi, setNhi] = useState<"yes" | "no" | "auto" | "unknown">("yes");
  const [hosp, setHosp] = useState("general");
  const [covered, setCovered] = useState("17000");
  const [uncovered, setUncovered] = useState("33000");
  const [drug, setDrug] = useState("8000");
  const [excluded, setExcluded] = useState("0");
  const [roomDiff, setRoomDiff] = useState("0");
  const [days, setDays] = useState("1");
  const [diagnosis, setDiagnosis] = useState("급성 기관지염");
  const [calcShown, setCalcShown] = useState(false);
  const pw = usePdfPassword();
  const policyInputRef = useRef<HTMLInputElement>(null);
  const termsInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bindPdfPagehideReset();
    setProfile(readJson<PolicyProfile>(PROFILE_KEY));
    setUploadedPolicy(readJson<UploadedPolicyInfo>(POLICY_KEY));
    return () => resetBatchPw();
  }, []);

  function saveProfile(p: PolicyProfile) {
    try {
      window.localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
    } catch {
      // ignore
    }
    setProfile(p);
    window.dispatchEvent(new Event("storage"));
  }
  function savePolicy(p: UploadedPolicyInfo) {
    try {
      window.localStorage.setItem(POLICY_KEY, JSON.stringify(p));
    } catch {
      // ignore
    }
    setUploadedPolicy(p);
  }
  function clearProfile() {
    try {
      window.localStorage.removeItem(PROFILE_KEY);
    } catch {
      // ignore
    }
    setProfile(null);
    setCalcShown(false);
    window.dispatchEvent(new Event("storage"));
  }

  async function upload(kind: "policy" | "terms", file: File | null | undefined) {
    if (!file || busy) return;
    setErr("");
    setMsg("");
    setBusy(kind);
    try {
      const payloads = await prepareTermsPayloads(file, pw.ask, kind === "terms" ? "약관" : "보험증권", (m) => setMsg(m));
      setMsg(kind === "terms" ? "약관 읽는 중…" : "증권 읽는 중…");
      const r = await postJson("/api/policy", { docType: kind, files: payloads }, 70000);
      const data = (r.data || {}) as Record<string, unknown>;
      if (!data.ok) {
        setErr(aiFailureText(data, r.status));
        return;
      }
      if (kind === "terms") {
        const rawProfile = data.profile as Partial<PolicyProfile> | undefined;
        if (!rawProfile) {
          setErr("약관에서 계산 프로필을 읽지 못했어요. 약관 원문 PDF로 다시 시도해 주세요.");
          return;
        }
        const p = normalizeProfile({ ...rawProfile, source: "terms_upload", termsVerified: true, estimateOnly: false });
        saveProfile(p);
        setMsg("약관 원문에서 계산 프로필을 저장했어요 — 이 프로필로 아래 [예상 수령액 계산] 이 동작합니다.");
      } else {
        const pol = (data.policy || {}) as Partial<UploadedPolicyInfo>;
        savePolicy({
          insurer: String(pol.insurer || ""),
          productName: String(pol.productName || ""),
          policyNumber: pol.policyNumber || null,
          contractDate: pol.contractDate || null,
          policyType: String(pol.policyType || "unknown"),
          generation: String(pol.generation || "unknown"),
          coverages: Array.isArray(pol.coverages) ? pol.coverages : [],
          specialNotes: Array.isArray(pol.specialNotes) ? pol.specialNotes : [],
        });
        setMsg("증권에서 보험사·상품명·담보 목록을 저장했어요. 이어서 약관 PDF를 올리면 예상 수령액 계산 프로필이 연결돼요.");
      }
    } catch (e) {
      const m = e instanceof Error ? e.message : netFailureText(e);
      setErr(m);
    } finally {
      resetBatchPw();
      setBusy("");
    }
  }

  const num = (s: string) => parseInputAmount(s) ?? 0;
  const calcResult = profile
    ? computeProfileExpected(profile, {
        cause,
        visit,
        nhi,
        covered: num(covered),
        uncovered: num(uncovered),
        drug: num(drug),
        excluded: num(excluded),
        roomDiff: num(roomDiff),
        days: Math.max(1, num(days) || 1),
        hosp,
        diagnosis,
      })
    : null;

  const limitGauges = profile
    ? buildLimitGauges(profile, 0, 0)
    : null;

  const chips = profile ? profileRuleChips(profile) : [];

  return (
    <section className="profilePanel" aria-labelledby="profile-title" style={{ marginTop: 28 }}>
      <div className="blockHead">
        <h2 className="sectionTitle" id="profile-title">
          내 증권·약관 올리기 → 질병·진료 입력 → 예상 수령액
        </h2>
        <span className="blockMeta">증권·약관 PDF/사진 · 이 브라우저에만 저장</span>
      </div>
      <p className="fine">
        증권(보장내역서)과 약관(상품요약서·사업방법서)을 올리면 그 문서에서 읽은 보상률·통원 공제·한도로 예상 수령액을 계산해요. 문서에 없는
        숫자는 지어내지 않고 「약관 원문 확인 필요」로 멈춰요.
      </p>

      <div className="fieldRow">
        <div className="field">
          <label className="fieldLabel" htmlFor="policyFileInput">
            보험 증권 · 보장내역서
          </label>
          <input
            ref={policyInputRef}
            id="policyFileInput"
            className="fileInput"
            type="file"
            accept="image/*,application/pdf"
            disabled={busy !== ""}
            onChange={(e) => {
              const f = e.target.files && e.target.files[0];
              void upload("policy", f);
              e.target.value = "";
            }}
          />
        </div>
        <div className="field">
          <label className="fieldLabel" htmlFor="termsFileInput">
            보험 약관 · 상품요약서
          </label>
          <input
            ref={termsInputRef}
            id="termsFileInput"
            className="fileInput"
            type="file"
            accept="image/*,application/pdf"
            disabled={busy !== ""}
            onChange={(e) => {
              const f = e.target.files && e.target.files[0];
              void upload("terms", f);
              e.target.value = "";
            }}
          />
        </div>
      </div>
      {busy ? <p className="fine">{msg || "문서 읽는 중…"}</p> : null}
      {msg && !busy ? <p className="noticeInfo">{msg}</p> : null}
      {err ? (
        <p className="notice" role="alert">
          {err}
        </p>
      ) : null}

      {uploadedPolicy ? (
        <div className="noticeInfo" style={{ marginTop: 12 }} id="uploadedPolicyBox">
          <strong>내 증권:</strong> {uploadedPolicy.insurer || "보험사 미확인"} · {uploadedPolicy.productName || "상품명 미확인"}
          {uploadedPolicy.policyNumber ? ` · 증권번호 ${uploadedPolicy.policyNumber}` : ""}
          {uploadedPolicy.contractDate ? ` · 가입일 ${uploadedPolicy.contractDate}` : ""}
          <br />
          담보 {uploadedPolicy.coverages.length}개:{" "}
          {uploadedPolicy.coverages
            .slice(0, 40)
            .map((c) => `${c.name}${c.amount ? ` ${c.amount}` : ""}`)
            .join(" / ") || "읽은 담보 없음"}
        </div>
      ) : null}

      {profile ? (
        <div id="profileCard" style={{ marginTop: 14 }}>
          <div className="resultHead">
            <span className="resultKicker">현재 적용 중인 약관 프로필</span>
            <button type="button" className="clauseClose" onClick={clearProfile}>
              프로필 지우기
            </button>
          </div>
          <p className="subTitle">
            {profile.generationLabel || "세대 미확인"} · {profile.insurer || "보험사 미확인"} · {profile.productName || "상품명 미확인"}
          </p>
          <div className="chipRow">
            {chips.length ? chips.map((c, i) => <span className="chip" key={i}>{c}</span>) : <span className="fine">약관에서 확인된 규칙 칩이 없어요(보상률을 못 읽으면 계산을 보류합니다).</span>}
          </div>
          {limitGauges ? (
            <p className="fine" id="profileLimitState" data-limit-state={limitGauges.medical.state}>
              누적 한도 상태: {limitGauges.medical.headline}
            </p>
          ) : null}
          {profile.exclusions && profile.exclusions.length ? (
            <p className="fine">주요 면책·제외: {profile.exclusions.slice(0, 8).join(" / ")}</p>
          ) : null}
        </div>
      ) : (
        <p className="fine" style={{ marginTop: 10 }}>
          아직 올린 약관 프로필이 없어요. 위 <strong>가상 샘플 증권</strong>으로 먼저 계산해 보거나, 약관 PDF를 올려 프로필을 만들어 주세요.
        </p>
      )}

      <div className="profileCalcForm" style={{ marginTop: 16 }}>
        <p className="subTitle">질병·진료 입력 → 예상 수령액 계산</p>
        <div className="fieldRow">
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-cause">
              원인
            </label>
            <select id="pf-cause" className="select" value={cause} onChange={(e) => setCause(e.target.value as typeof cause)}>
              <option value="disease">질병</option>
              <option value="injury">상해</option>
              <option value="unknown">모름</option>
            </select>
          </div>
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-visit">
              진료 형태
            </label>
            <select id="pf-visit" className="select" value={visit} onChange={(e) => setVisit(e.target.value as typeof visit)}>
              <option value="out">통원(외래)</option>
              <option value="in">입원</option>
              <option value="unknown">모름</option>
            </select>
          </div>
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-nhi">
              건강보험 적용
            </label>
            <select id="pf-nhi" className="select" value={nhi} onChange={(e) => setNhi(e.target.value as typeof nhi)}>
              <option value="yes">적용(급여)</option>
              <option value="no">미적용(비급여)</option>
              <option value="auto">자동차·산재</option>
              <option value="unknown">모름</option>
            </select>
          </div>
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-hosp">
              의료기관 종류
            </label>
            <select id="pf-hosp" className="select" value={hosp} onChange={(e) => setHosp(e.target.value)}>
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
            <label className="fieldLabel" htmlFor="pf-diag">
              궁금한 질병·진단명
            </label>
            <input id="pf-diag" className="input" type="text" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
          </div>
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-days">
              입원 일수
            </label>
            <input id="pf-days" className="input" type="text" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
          </div>
        </div>
        <div className="fieldRow">
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-covered">
              급여 본인부담금
            </label>
            <input id="pf-covered" className="input" type="text" inputMode="numeric" value={covered} onChange={(e) => setCovered(toInputAmount(num(e.target.value)))} />
          </div>
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-uncovered">
              비급여
            </label>
            <input id="pf-uncovered" className="input" type="text" inputMode="numeric" value={uncovered} onChange={(e) => setUncovered(toInputAmount(num(e.target.value)))} />
          </div>
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-drug">
              처방 약제비
            </label>
            <input id="pf-drug" className="input" type="text" inputMode="numeric" value={drug} onChange={(e) => setDrug(toInputAmount(num(e.target.value)))} />
          </div>
        </div>
        <div className="fieldRow">
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-excluded">
              제외 항목
            </label>
            <input id="pf-excluded" className="input" type="text" inputMode="numeric" value={excluded} onChange={(e) => setExcluded(toInputAmount(num(e.target.value)))} />
          </div>
          <div className="field">
            <label className="fieldLabel" htmlFor="pf-room">
              상급병실료 차액
            </label>
            <input id="pf-room" className="input" type="text" inputMode="numeric" value={roomDiff} onChange={(e) => setRoomDiff(toInputAmount(num(e.target.value)))} />
          </div>
        </div>
        <div className="actions actionsTight">
          <button type="button" id="profileCalcBtn" className="btn btnPrimary" onClick={() => setCalcShown(true)}>
            예상 수령액 계산
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setCause("disease");
              setVisit("out");
              setNhi("yes");
              setHosp("general");
              setCovered("17000");
              setUncovered("33000");
              setDrug("8000");
              setExcluded("0");
              setRoomDiff("0");
              setDays("1");
              setDiagnosis("급성 기관지염");
              setCalcShown(false);
            }}
          >
            가상 샘플 값 채우기
          </button>
        </div>

        <div id="profileCalcResult" aria-live="polite">
          {calcShown && calcResult ? (
            calcResult.needsTerms && !profile ? (
              <p className="noticeInfo" style={{ marginTop: 12 }}>
                약관이 연결되지 않아 예상 수령액을 계산하지 않았어요. 위에서 약관 PDF를 올려 주세요.
              </p>
            ) : (
              <>
                <p className="fine" style={{ marginTop: 12 }}>
                  {calcResult.covTitle} · {diagnosis || "질병 미입력"} · 총 의료비 {formatWon(calcResult.total)} · 공제{" "}
                  {calcResult.deduct == null ? "—" : formatWon(calcResult.deduct)}
                </p>
                <p className="amountBig" id="profileExpectedAmt">
                  {calcResult.net == null ? "확인 필요" : formatWon(calcResult.net)}
                </p>
                {calcResult.needsConfirm ? (
                  <p className="notice">
                    판독·입력값 중 확인하지 못한 항목({calcResult.confirmFields.join(", ")})이 있어 예상 수령액 계산을 보류했어요. 위 선택칸에서 직접
                    골라 주세요.
                  </p>
                ) : null}
                {calcResult.needsTerms && profile ? (
                  <p className="notice">약관에서 보상률({calcResult.rateMissing.join(" · ")})을 확인하지 못해 계산을 보류했어요 — 100%로 가정하지 않아요.</p>
                ) : null}
                <div className="tableWrap" style={{ marginTop: 10 }}>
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
                      {calcResult.items.map((it) => (
                        <tr key={it.key}>
                          <td className="tdName">
                            {it.name}
                            <span className="tdSub">{it.desc}</span>
                          </td>
                          <td className="tdNum">{it.val < 0 ? formatSignedWon(it.val) : formatWon(it.val)}</td>
                        </tr>
                      ))}
                      <tr className="totalRow">
                        <td>{calcResult.net == null ? "예상 수령액 (확인 필요)" : "예상 수령액"}</td>
                        <td className="tdNum">{calcResult.net == null ? "—" : formatWon(calcResult.net)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="fine">{calcResult.clauseRef}</p>
              </>
            )
          ) : null}
        </div>
      </div>

      <p className="fine" style={{ marginTop: 8 }}>
        가상 샘플(S-01) 기준 예시: 급성 기관지염 통원 → 예상 {formatWon(43100)}. 업로드한 증권·약관 프로필로 바꾸면 그 문서의 보상률·공제가
        적용돼요. {profile ? "누적 한도 게이지는 청구한 뒤(지급내역서 일괄 업로드) 화면에서 이 프로필 기준으로 표시돼요." : `${samplePolicy.sampleId} 가상 샘플 증권으로 먼저 계산해 볼 수 있어요.`}
      </p>

      <PdfPasswordModal state={pw.modal} onSubmit={(p, all) => void pw.submit(p, all)} onCancel={pw.cancel} />
    </section>
  );
}
