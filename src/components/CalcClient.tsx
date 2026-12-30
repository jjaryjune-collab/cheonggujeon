"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { calculateExpected, visitTypeLabel, type CalcInputs, type CalcLine } from "@/lib/insurance/engine";
import { formatPercent, formatSignedWon, formatWon, parseInputAmount, toInputAmount } from "@/lib/insurance/format";
import type { Disease, ItemizedReceiptSample, Policy, PolicyTerm, VisitType } from "@/lib/insurance/types";
import { getDefaultDiseaseForPolicy, getDiseasesForPolicy, policySelectLabel } from "@/lib/samples";

interface CalcClientProps {
  initialSampleId: string;
  initialDiseaseId: string;
  policies: Policy[];
  diseases: Disease[];
  receipts: ItemizedReceiptSample[];
  demo: boolean;
}

interface SavedCalc {
  diseaseId?: string;
  visitType?: VisitType;
  days?: string;
  selfPay?: string;
  nonCovered?: string;
  prescription?: string;
}

function storageKey(sampleId: string): string {
  return `cheonggujeon:calc:${sampleId}`;
}

function digitsToDisplay(digits: string): string {
  if (digits === "") return "";
  const n = Number(digits);
  if (!Number.isFinite(n)) return "";
  return n.toLocaleString("ko-KR");
}

function formatMoneyInput(value: string): string {
  const digits = value.replace(/[^0-9]/g, "").slice(0, 9);
  return digitsToDisplay(digits);
}

/** 음수 차감 항목(끝수처리 −86원)은 부호를 살려 적는다. */
function formatReceiptAmount(value: number): string {
  return value < 0 ? formatSignedWon(value) : formatWon(value);
}

function capNote(line: CalcLine, visitType: VisitType): string | null {
  if (line.cappedBy === "visit_limit") return visitType === "inpatient" ? "1일 한도 적용" : "1회 한도 적용";
  if (line.cappedBy === "annual_limit") return "연간 잔여 한도 적용";
  return null;
}

function findTerm(policy: Policy, lineKey: PolicyTerm["lineKey"]): PolicyTerm | null {
  return policy.terms.find((term) => term.lineKey === lineKey && term.accepted) ?? null;
}

export default function CalcClient({ initialSampleId, initialDiseaseId, policies, diseases, receipts, demo }: CalcClientProps) {
  const initialPolicy = policies.find((p) => p.sampleId === initialSampleId) ?? policies[0];
  const initialDisease =
    getDiseasesForPolicy(initialPolicy, diseases).find((d) => d.id === initialDiseaseId) ??
    getDefaultDiseaseForPolicy(initialPolicy, diseases) ??
    diseases[0];

  const [sampleId, setSampleId] = useState(initialPolicy.sampleId);
  const [diseaseId, setDiseaseId] = useState(initialDisease.id);
  const [visitType, setVisitType] = useState<VisitType>(initialDisease.visitType);
  const [days, setDays] = useState(String(initialDisease.days));
  const [selfPay, setSelfPay] = useState(toInputAmount(initialDisease.amounts.selfPay));
  const [nonCovered, setNonCovered] = useState(toInputAmount(initialDisease.amounts.nonCovered));
  const [prescription, setPrescription] = useState(toInputAmount(initialDisease.amounts.prescription));
  const [openTermId, setOpenTermId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [restored, setRestored] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const selfPayRef = useRef<HTMLInputElement>(null);
  const nonCoveredRef = useRef<HTMLInputElement>(null);
  const prescriptionRef = useRef<HTMLInputElement>(null);
  const daysRef = useRef<HTMLInputElement>(null);

  // 이전에 계산한 입력값이 sessionStorage 에 있으면 되살린다(브라우저 탭을 닫으면 사라짐).
  useEffect(() => {
    if (demo) return;
    try {
      const raw = window.sessionStorage.getItem(storageKey(initialPolicy.sampleId));
      if (!raw) return;
      const saved = JSON.parse(raw) as SavedCalc;
      const allowed = getDiseasesForPolicy(initialPolicy, diseases);
      if (saved.diseaseId && allowed.some((d) => d.id === saved.diseaseId)) setDiseaseId(saved.diseaseId);
      if (saved.visitType === "outpatient" || saved.visitType === "inpatient") setVisitType(saved.visitType);
      if (saved.days) setDays(saved.days.replace(/[^0-9]/g, "").slice(0, 2) || "1");
      if (saved.selfPay !== undefined) setSelfPay(digitsToDisplay(saved.selfPay.replace(/[^0-9]/g, "")));
      if (saved.nonCovered !== undefined) setNonCovered(digitsToDisplay(saved.nonCovered.replace(/[^0-9]/g, "")));
      if (saved.prescription !== undefined) setPrescription(digitsToDisplay(saved.prescription.replace(/[^0-9]/g, "")));
      setRestored(true);
    } catch {
      // 저장값을 읽지 못하면 기본 샘플 값으로 시작한다.
    }
    // 최초 마운트에서만 복원한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 입력이 바뀔 때마다 현재 샘플의 계산 상태를 sessionStorage 에 둔다(서버 전송 없음).
  useEffect(() => {
    if (demo) return;
    try {
      const payload: SavedCalc = { diseaseId, visitType, days, selfPay, nonCovered, prescription };
      window.sessionStorage.setItem(storageKey(sampleId), JSON.stringify(payload));
    } catch {
      // 저장소를 못 쓰면 계산은 그대로 동작한다.
    }
  }, [demo, sampleId, diseaseId, visitType, days, selfPay, nonCovered, prescription]);

  const policy = policies.find((p) => p.sampleId === sampleId) ?? policies[0];
  const availableDiseases = getDiseasesForPolicy(policy, diseases);
  const disease = availableDiseases.find((d) => d.id === diseaseId) ?? availableDiseases[0] ?? diseases[0];
  const receipt = policy.receiptSampleId ? receipts.find((r) => r.sampleId === policy.receiptSampleId) ?? null : null;

  const parsedSelfPay = parseInputAmount(selfPay);
  const parsedNonCovered = parseInputAmount(nonCovered);
  const parsedPrescription = parseInputAmount(prescription);
  const parsedDays = parseInputAmount(days);
  const isInpatient = visitType === "inpatient";

  const selfPayTerm = findTerm(policy, isInpatient ? "inpatientDaily" : "selfPay");
  const nonCoveredTerm = findTerm(policy, "nonCovered");
  const prescriptionTerm = findTerm(policy, "prescription");
  const fixedTerm = findTerm(policy, "fixedVisit");
  const selfPayLabel = isInpatient ? "급여 본인부담 (1일)" : "급여 본인부담";

  const errors = {
    selfPay: parsedSelfPay === null ? (selfPay.trim() === "" ? "금액을 입력해 주세요" : "숫자만 입력해 주세요") : null,
    nonCovered:
      parsedNonCovered === null ? (nonCovered.trim() === "" ? "금액을 입력해 주세요" : "숫자만 입력해 주세요") : null,
    prescription:
      prescriptionTerm && parsedPrescription === null
        ? prescription.trim() === ""
          ? "금액을 입력해 주세요"
          : "숫자만 입력해 주세요"
        : null,
    days: isInpatient && (parsedDays === null || parsedDays < 1) ? "입원 일수를 1 이상 숫자로 입력해 주세요" : null,
  };
  const hasError = Object.values(errors).some(Boolean);

  const inputs: CalcInputs = {
    visitType,
    days: parsedDays && parsedDays > 0 ? parsedDays : 1,
    selfPay: parsedSelfPay ?? 0,
    nonCovered: parsedNonCovered ?? 0,
    prescription: prescriptionTerm ? parsedPrescription ?? 0 : 0,
    diseaseName: disease.name,
    diseaseCode: disease.code,
  };

  const calc = useMemo(
    () => calculateExpected(policy, inputs),
    // inputs 는 매 렌더 새 객체지만 스칼라 값이 같으면 결과가 같다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [policy, visitType, parsedDays, parsedSelfPay, parsedNonCovered, parsedPrescription, prescriptionTerm, disease.name, disease.code],
  );

  const openTerm = policy.terms.find((term) => term.id === openTermId) ?? null;

  function applyDisease(nextDiseaseId: string) {
    const next = diseases.find((d) => d.id === nextDiseaseId) ?? availableDiseases[0] ?? diseases[0];
    if (!next) return;
    setDiseaseId(next.id);
    setVisitType(next.visitType);
    setDays(String(next.days));
    setSelfPay(toInputAmount(next.amounts.selfPay));
    setNonCovered(toInputAmount(next.amounts.nonCovered));
    setPrescription(toInputAmount(next.amounts.prescription));
  }

  function handleSampleChange(nextSampleId: string) {
    const nextPolicy = policies.find((p) => p.sampleId === nextSampleId) ?? policies[0];
    setSampleId(nextPolicy.sampleId);
    setOpenTermId(null);
    setSubmitted(false);
    // 다음 증권에 전용 샘플 질병이 있거나(S-04 익명 외래) 지금 질병이 이 증권에 없으면 그 증권의 기본 샘플로 채운다.
    const allowedNext = getDiseasesForPolicy(nextPolicy, diseases);
    const currentAllowed = allowedNext.some((d) => d.id === diseaseId);
    if (nextPolicy.defaultDiseaseId || !currentAllowed) {
      applyDisease(getDefaultDiseaseForPolicy(nextPolicy, diseases).id);
    }
  }

  function fillSampleValues() {
    setSelfPay(toInputAmount(disease.amounts.selfPay));
    setNonCovered(toInputAmount(disease.amounts.nonCovered));
    setPrescription(toInputAmount(disease.amounts.prescription));
    setDays(String(disease.days));
    setVisitType(disease.visitType);
    setSubmitted(false);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (hasError) {
      if (errors.selfPay) selfPayRef.current?.focus();
      else if (errors.nonCovered) nonCoveredRef.current?.focus();
      else if (errors.prescription) prescriptionRef.current?.focus();
      else if (errors.days) daysRef.current?.focus();
      return;
    }
    resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="split">
      <div>
        <form onSubmit={handleSubmit} noValidate aria-label="예상 수령액 입력">
          <div className="field">
            <label className="fieldLabel" htmlFor="sample-select">
              샘플 증권
              <span className="fieldHint">가상 {policies.length}종</span>
            </label>
            <select
              id="sample-select"
              className="select"
              value={sampleId}
              onChange={(event) => handleSampleChange(event.target.value)}
            >
              {policies.map((item) => (
                <option key={item.sampleId} value={item.sampleId}>
                  {policySelectLabel(item)}
                </option>
              ))}
            </select>
            <p className="fine">
              {policy.insurer.displayName} · {policy.productName} ({policy.policyNumber}) · {policy.summary}
            </p>
          </div>

          <div className="fieldRow">
            <div className="field">
              <label className="fieldLabel" htmlFor="visit-type-select">
                진료 유형
              </label>
              <select
                id="visit-type-select"
                className="select"
                value={visitType}
                onChange={(event) => setVisitType(event.target.value as VisitType)}
              >
                <option value="outpatient">통원(외래)</option>
                <option value="inpatient">입원</option>
              </select>
            </div>
            <div className="field">
              <label className="fieldLabel" htmlFor="disease-select">
                질병
                <span className="fieldHint">선택 시 샘플 금액 채움</span>
              </label>
              <select
                id="disease-select"
                className="select"
                value={disease.id}
                onChange={(event) => applyDisease(event.target.value)}
              >
                {availableDiseases.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {isInpatient ? (
            <div className="field">
              <label className="fieldLabel" htmlFor="days-input">
                입원 일수
                <span className="fieldHint">질병입원은 1일 한도 × 일수</span>
              </label>
              <div className="moneyField">
                <input
                  id="days-input"
                  ref={daysRef}
                  className="input"
                  type="text"
                  inputMode="numeric"
                  value={days}
                  aria-invalid={submitted && Boolean(errors.days)}
                  onChange={(event) => setDays(event.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
                />
                <span className="unit">일</span>
              </div>
              {submitted && errors.days ? <p className="fieldError">{errors.days}</p> : null}
            </div>
          ) : null}

          <div className="field">
            <label className="fieldLabel" htmlFor="selfpay-input">
              {selfPayLabel}
              <span className="fieldHint">
                {selfPayTerm
                  ? `${selfPayTerm.name} · ${formatPercent(selfPayTerm.copayRate)} 공제`
                  : "이 증권에는 해당 담보가 없습니다"}
              </span>
            </label>
            <div className="moneyField">
              <input
                id="selfpay-input"
                ref={selfPayRef}
                className="input"
                type="text"
                inputMode="numeric"
                value={selfPay}
                aria-invalid={submitted && Boolean(errors.selfPay)}
                onChange={(event) => setSelfPay(formatMoneyInput(event.target.value))}
              />
              <span className="unit">원</span>
            </div>
            {submitted && errors.selfPay ? <p className="fieldError">{errors.selfPay}</p> : null}
          </div>

          <div className="field">
            <label className="fieldLabel" htmlFor="noncovered-input">
              비급여 진료비
              <span className="fieldHint">
                {nonCoveredTerm
                  ? `${nonCoveredTerm.name} · ${formatPercent(nonCoveredTerm.copayRate)} 공제`
                  : "이 증권에는 해당 담보가 없습니다"}
              </span>
            </label>
            <div className="moneyField">
              <input
                id="noncovered-input"
                ref={nonCoveredRef}
                className="input"
                type="text"
                inputMode="numeric"
                value={nonCovered}
                aria-invalid={submitted && Boolean(errors.nonCovered)}
                onChange={(event) => setNonCovered(formatMoneyInput(event.target.value))}
              />
              <span className="unit">원</span>
            </div>
            {submitted && errors.nonCovered ? <p className="fieldError">{errors.nonCovered}</p> : null}
          </div>

          {prescriptionTerm ? (
            <div className="field">
              <label className="fieldLabel" htmlFor="prescription-input">
                처방조제 약제비
                <span className="fieldHint">
                  {prescriptionTerm.name} · {formatPercent(prescriptionTerm.copayRate)} 공제
                </span>
              </label>
              <div className="moneyField">
                <input
                  id="prescription-input"
                  ref={prescriptionRef}
                  className="input"
                  type="text"
                  inputMode="numeric"
                  value={prescription}
                  aria-invalid={submitted && Boolean(errors.prescription)}
                  onChange={(event) => setPrescription(formatMoneyInput(event.target.value))}
                />
                <span className="unit">원</span>
              </div>
              {submitted && errors.prescription ? <p className="fieldError">{errors.prescription}</p> : null}
            </div>
          ) : null}

          {fixedTerm ? (
            <p className="fine" style={{ marginBottom: 12 }}>
              정액 담보(가상): <strong>{fixedTerm.name}</strong> — 진료비와 관계없이 외래 방문 1회당{" "}
              {formatWon(fixedTerm.fixedAmount ?? fixedTerm.perVisitLimit ?? 0)}을 정액으로 더합니다. (연간 한도{" "}
              {formatWon(fixedTerm.annualLimit)})
            </p>
          ) : null}

          <div className="actions actionsTight">
            <button type="submit" className="btn btnSmall">
              계산하기
            </button>
            <button type="button" className="btn btnSmall" onClick={fillSampleValues}>
              샘플 값 채우기
            </button>
          </div>
          <p className="sampleSource">
            입력값은 이 브라우저 탭 안에서만 계산됩니다. 가상 샘플 약관 수치이며 실제 약관·상품과 다릅니다.
            {restored ? " 이전에 입력한 값을 브라우저 탭에서 되살렸습니다." : ""}
          </p>
        </form>
      </div>

      <div ref={resultRef} id="calc-result" aria-live="polite">
        {receipt ? (
          <div className="receiptBlock">
            <div className="resultHead">
              <span className="resultKicker">② 영수증 세부 항목</span>
              <span className="blockMeta">
                {receipt.sampleId} · {receipt.label} (가상)
              </span>
            </div>

            <div className="amountRow" style={{ marginTop: 12 }}>
              <div className="amountItem">
                <span className="amountLabel">진료비 총액</span>
                <span className="amountValue">{formatWon(receipt.totalBilled)}</span>
              </div>
              <div className="amountItem">
                <span className="amountLabel">공단부담</span>
                <span className="amountValue">{formatWon(receipt.publicShare)}</span>
              </div>
              <div className="amountItem">
                <span className="amountLabel">환자부담 (납부)</span>
                <span className="amountValue">{formatWon(receipt.patientPaid)}</span>
              </div>
            </div>

            <div className="tableWrap" style={{ marginTop: 12 }}>
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">세부 항목</th>
                    <th scope="col" className="thNum">
                      금액
                    </th>
                    <th scope="col">적용 담보(가상)</th>
                  </tr>
                </thead>
                <tbody>
                  {receipt.lines.map((line) => {
                    const term = policy.terms.find((t) => t.id === line.termId);
                    return (
                      <tr key={line.id}>
                        <td className="tdName">{line.label}</td>
                        <td className="tdNum">{formatReceiptAmount(line.amount)}</td>
                        <td>{term?.shortName ?? "미분류"}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tbody>
                  <tr className="totalRow">
                    <td colSpan={2}>환자부담 합계</td>
                    <td className="tdNum">{formatWon(receipt.patientPaid)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p className="fine" style={{ marginTop: 8 }}>
              공단부담 {formatWon(receipt.publicShare)} + 환자부담 {formatWon(receipt.patientPaid)} = 진료비 총액{" "}
              {formatWon(receipt.totalBilled)}
            </p>
            <p className="fine" style={{ marginTop: 4 }}>
              <strong>{receipt.note}</strong>
            </p>
          </div>
        ) : null}

        <div className="resultHead">
          <span className="resultKicker">③ 예상 수령액</span>
          <span className="blockMeta">
            {policy.sampleId} · {policy.insurer.displayName}
          </span>
        </div>

        <p className="fine" style={{ marginTop: 12 }}>
          예상 지급액
        </p>
        <p className="amountBig">{formatWon(calc.expectedTotal)}</p>
        <p className="resultDetail">
          {disease.name}({disease.code}) · {visitTypeLabel(visitType)}
          {isInpatient ? ` ${calc.days}일` : ""} · 영수증 결제액 {formatWon(calc.billedTotal)} · 공제{" "}
          {formatWon(calc.deductTotal)}
        </p>

        <div className="tableWrap" style={{ marginTop: 18 }}>
          <table className="table table--compact">
            <thead>
              <tr>
                <th scope="col">담보</th>
                <th scope="col">근거(가상)</th>
                <th scope="col" className="thNum">
                  예상
                </th>
              </tr>
            </thead>
            <tbody>
              {calc.lines.length === 0 ? (
                <tr>
                  <td colSpan={3} className="statusNeutral">
                    금액을 넣으면 담보별 예상 지급액이 표시됩니다.
                  </td>
                </tr>
              ) : (
                calc.lines.map((line) => {
                  const note = capNote(line, visitType);
                  const isFixed = policy.terms.find((t) => t.id === line.termId)?.payoutType === "fixed";
                  return (
                    <tr key={line.termId}>
                      <td className="tdName">
                        {line.name}
                        {isFixed ? <span className="tdSub">정액형 · 진료비와 무관</span> : null}
                        {line.units > 1 ? (
                          <span className="tdSub">
                            {formatWon(line.gross / line.units)} × {line.units}일
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="clauseTrigger"
                          aria-expanded={openTermId === line.termId}
                          onClick={() => setOpenTermId(openTermId === line.termId ? null : line.termId)}
                        >
                          {line.clause}
                        </button>
                      </td>
                      <td className="tdNum">
                        {formatWon(line.expected)}
                        {note ? <span className="tdSub">{note}</span> : null}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tbody>
              <tr className="subTotalRow">
                <td colSpan={2}>영수증 결제액</td>
                <td className="tdNum">{formatWon(calc.billedTotal)}</td>
              </tr>
              <tr className="subTotalRow">
                <td colSpan={2}>공제액 (가상 공제율)</td>
                <td className="tdNum">{formatWon(calc.deductTotal)}</td>
              </tr>
              <tr className="totalRow">
                <td colSpan={2}>예상 지급액</td>
                <td className="tdNum">{formatWon(calc.expectedTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {openTerm ? (
          <div className="clauseBox" role="region" aria-label="가상 약관 조항">
            <div className="clauseHead">
              <span className="clauseTitle">
                {openTerm.clause} · {openTerm.name} <span className="tag">가상 약관</span>
              </span>
              <button type="button" className="clauseClose" onClick={() => setOpenTermId(null)}>
                닫기
              </button>
            </div>
            <p>{openTerm.clauseText}</p>
            <p className="fine" style={{ marginTop: 6 }}>
              이 문구는 청구전 데모용 가상 약관이며 실제 보험 약관이 아닙니다.
            </p>
          </div>
        ) : (
          <p className="fine" style={{ marginTop: 10 }}>
            근거 조항을 누르면 가상 약관 문구를 볼 수 있습니다.
          </p>
        )}

        {receipt ? (
          <p className="fine" style={{ marginTop: 8 }}>
            {receipt.note}
          </p>
        ) : null}

        <div className="actions">
          <Link href={`/verify?sample=${policy.sampleId}`} className="btn btnPrimary">
            이 예상으로 지급내역서와 대조하기 →
          </Link>
          <Link href={`/coverage?sample=${policy.sampleId}`} className="btn">
            보장분석 보기
          </Link>
        </div>
      </div>
    </div>
  );
}
