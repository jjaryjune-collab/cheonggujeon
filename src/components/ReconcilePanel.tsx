"use client";

import { useMemo, useState } from "react";
import CGReconcile from "@/lib/claims/reconcile";
import { calculateExpected, visitTypeLabel } from "@/lib/insurance/engine";
import { formatSignedWon, formatWon } from "@/lib/insurance/format";
import type { Policy, PolicyTerm } from "@/lib/insurance/types";
import { buildDefaultInputsForPolicy, getDefaultDiseaseForPolicy } from "@/lib/samples";

interface ReconcilePanelProps {
  policies: Policy[];
  initialSampleId: string;
}

function categoryOfTerm(term: PolicyTerm): string {
  if (term.payoutType === "fixed") return "fixed";
  if (term.lineKey === "inpatientDaily") return "daily_allowance";
  return "medical";
}

function noticeNameFor(name: string): string {
  if (/의료비|실손|실비|입원일당|진단비|수술비|골절|화상|후유장해|장해|사망|배상책임|항암|방사선|약물|이식|인공관절|중증|치료비|진단|수술|일당/.test(name)) return name;
  if (name.includes("(")) return name.replace("(", "의료비(");
  return name + "의료비";
}

function sampleNoticeText(policy: Policy, expectedLabel: string, total: number, lines: { label: string; amount: number }[], treatmentDate: string): string {
  const insurer = String(CGReconcile.displayInsurer(policy.insurer.brandName) || policy.insurer.brandName || "가상보험사");
  const lineText = lines.map((l) => `${l.label} ${formatWon(l.amount)}`).join(" / ");
  return [
    `[${insurer}] 보험금 지급 안내`,
    `· 진료일: ${treatmentDate || "2026-12-20"}`,
    `· 지급일: ${treatmentDate || "2026-12-20"}`,
    `· 지급내역: ${lineText}`,
    `· 총 지급액: ${formatWon(total)}`,
  ].join("\n");
}

export default function ReconcilePanel({ policies, initialSampleId }: ReconcilePanelProps) {
  const initialPolicy = policies.find((p) => p.sampleId === initialSampleId) ?? policies[0];
  const [sampleId, setSampleId] = useState(initialPolicy.sampleId);
  const [text, setText] = useState("");
  const [treatmentDate, setTreatmentDate] = useState(() => {
    if (initialPolicy.sampleId === "S-01") return "2026-12-20";
    return "";
  });
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [notice, setNotice] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const policy = policies.find((p) => p.sampleId === sampleId) ?? policies[0];

  const expectedItems = useMemo(() => {
    const calc = calculateExpected(policy, buildDefaultInputsForPolicy(policy));
    return {
      calc,
      items: calc.lines.map((line) => {
        const term = policy.terms.find((t) => t.id === line.termId);
        return {
          coverageName: line.name,
          category: term ? categoryOfTerm(term) : "unknown",
          amount: line.expected,
        };
      }),
    };
  }, [policy]);

  function handleSampleChange(nextId: string) {
    const next = policies.find((p) => p.sampleId === nextId) ?? policies[0];
    setSampleId(next.sampleId);
    setText("");
    setResult(null);
    setNotice(null);
    setError(null);
    setTreatmentDate(next.sampleId === "S-01" ? "2026-12-20" : "");
  }

  function fillSample() {
    const first = expectedItems.items[0];
    const rest = expectedItems.items.slice(0, Math.max(1, expectedItems.items.length - 1));
    // 샘플: 마지막 담보(처방조제/정액)를 일부러 빠뜨린 알림 문구 — 대조하면 '누락 담보 의심'이 나온다.
    const lines = rest.length ? rest : first ? [first] : [];
    const missingAmount = expectedItems.items.slice(lines.length).reduce((s, it) => s + it.amount, 0);
    const total = lines.reduce((s, it) => s + it.amount, 0);
    setText(
      sampleNoticeText(
        policy,
        `${policy.sampleId} 가상 샘플`,
        total,
        lines.map((l) => ({ label: noticeNameFor(l.coverageName), amount: l.amount })),
        treatmentDate,
      ) + (missingAmount > 0 ? "" : ""),
    );
    setResult(null);
    setNotice(null);
    setError(null);
  }

  function runReconcile() {
    setError(null);
    const raw = text.trim();
    if (!raw) {
      setError("붙여넣은 내용이 비어 있습니다. 지급내역서·카톡 알림 문구를 붙여넣어 주세요.");
      setResult(null);
      return;
    }
    try {
      const notices = CGReconcile.parsePaidNotice(raw, { source: "sms" }) as Record<string, unknown>[];
      if (!notices.length) {
        setError("지급 안내 문구를 읽지 못했습니다. 카톡 알림톡·문자 지급 안내를 그대로 붙여넣어 주세요.");
        setResult(null);
        return;
      }
      const nt = notices[0];
      const expected = {
        source: "calc",
        sourceId: policy.sampleId,
        label: `${policy.sampleId} · ${getDefaultDiseaseForPolicy(policy).name} (예상)`,
        insurer: policy.insurer.brandName,
        policyId: policy.sampleId,
        policyLabel: `${policy.insurer.displayName} ${policy.productName}`,
        contractDate: policy.enrolledAt,
        snapshotAt: new Date().toISOString(),
        termsVerified: true,
        treatmentDate: treatmentDate || null,
        confirmedItems: expectedItems.items,
        needCheckItems: [],
        excludedCount: 0,
      };
      const r = CGReconcile.reconcile(expected, nt, { keepMaskedText: false }) as Record<string, unknown>;
      setNotice(nt);
      setResult(r);
    } catch (e) {
      setError(String((e as Error)?.message || e));
      setResult(null);
    }
  }

  const numbers = (result?.numbers || {}) as Record<string, number>;
  const items = (result?.items || []) as Record<string, unknown>[];
  const extraItems = (result?.extraItems || []) as Record<string, unknown>[];
  const reasons = (result?.reasons || []) as Record<string, unknown>[];
  const needCheckSeparated = (result?.needCheckSeparated || []) as Record<string, unknown>[];
  const verdict = String(result?.verdict || "");
  const verdictTone = verdict === "match" ? "statusMatch" : verdict === "missing_coverage_suspect" ? "statusBad" : "statusNeutral";
  const verdictLabel = result ? String(CGReconcile.verdictLabel(result.verdict, result.numbers, result.reasonCode)) : "";
  const noticesWarnings = (notice?.warnings || []) as string[];

  return (
    <section aria-labelledby="recon-title">
      <div className="blockHead">
        <h2 className="sectionTitle" id="recon-title">
          지급내역서 · 카톡 텍스트 붙여넣기 → 예상과 대조
        </h2>
        <span className="blockMeta">결정론 · AI 0회 · 서버 전송 0</span>
      </div>

      <div className="fieldRow">
        <div className="field">
          <label className="fieldLabel" htmlFor="recon-sample-select">
            대조 기준 가상 샘플 증권
          </label>
          <select id="recon-sample-select" className="select" value={sampleId} onChange={(e) => handleSampleChange(e.target.value)}>
            {policies.map((p) => (
              <option key={p.sampleId} value={p.sampleId}>
                {p.sampleId} · {p.insurer.displayName}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="fieldLabel" htmlFor="recon-treatment-date">
            진료일 (대조 날짜 기준 ±3일)
          </label>
          <input
            id="recon-treatment-date"
            className="input"
            type="date"
            value={treatmentDate}
            onChange={(e) => setTreatmentDate(e.target.value)}
          />
        </div>
      </div>

      <p className="fine" style={{ marginBottom: 8 }}>
        예상 수령액 기준: {policy.sampleId} · {getDefaultDiseaseForPolicy(policy).name} · {visitTypeLabel(getDefaultDiseaseForPolicy(policy).visitType)} ·
        예상 <strong className="num">{formatWon(expectedItems.calc.expectedTotal)}</strong> (담보 {expectedItems.items.map((it) => `${it.coverageName} ${formatWon(it.amount)}`).join(" / ")})
      </p>

      <div className="field">
        <label className="fieldLabel" htmlFor="reconText">
          지급내역서·카톡·문자 지급 안내를 그대로 붙여넣으세요
          <span className="fieldHint">원문은 저장하지 않음</span>
        </label>
        <textarea
          id="reconText"
          className="textarea"
          rows={8}
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
        />
      </div>
      <div className="actions actionsTight">
        <button type="button" id="reconRunBtn" className="btn btnPrimary" onClick={runReconcile}>
          대조하기
        </button>
        <button type="button" id="reconFillSample" className="btn" onClick={fillSample}>
          가상 샘플 알림 문구 채우기
        </button>
      </div>

      {error ? (
        <p className="notice" role="alert" style={{ marginTop: 12 }}>
          {error}
        </p>
      ) : null}

      {result ? (
        <div id="reconResult" style={{ marginTop: 16 }} aria-live="polite">
          <div className="resultHead">
            <span className="resultKicker">대조 결과</span>
            <span className={`${verdictTone}`}>{verdictLabel}</span>
          </div>

          <div className="amountRow" style={{ marginTop: 12 }}>
            <div className="amountItem">
              <span className="amountLabel">예상 합계</span>
              <span className="amountValue">{formatWon(Number(numbers.expectedTotal) || 0)}</span>
            </div>
            <div className="amountItem">
              <span className="amountLabel">실지급 합계</span>
              <span className="amountValue">{formatWon(Number(numbers.paidTotal) || 0)}</span>
            </div>
            <div className="amountItem">
              <span className="amountLabel">차액 (실지급 − 예상)</span>
              <span
                className={`amountValue ${Number(numbers.diff) < 0 ? "neg" : Number(numbers.diff) > 0 ? "pos" : ""}`}
              >
                {formatSignedWon(Number(numbers.diff) || 0)}
              </span>
            </div>
          </div>
          <p className="fine" style={{ marginTop: 6 }}>
            차액 = 실지급 − 예상 · 덜 받은 금액은 −, 더 받은 금액은 +
          </p>

          {numbers.referenceOnly ? (
            <p className="fine">참고용 숫자예요 — 아래 사유를 확인한 뒤 직접 판단해 주세요.</p>
          ) : null}
          {result.reasonCode ? <p className="fine">사유: {String(CGReconcile.reasonText(result.reasonCode) || result.reasonCode)}</p> : null}
          {noticesWarnings.length ? <p className="fine">알림 파싱 참고: {noticesWarnings.join(" / ")}</p> : null}

          {items.length ? (
            <div className="tableWrap" style={{ marginTop: 12 }}>
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">담보</th>
                    <th scope="col" className="thNum">
                      예상
                    </th>
                    <th scope="col" className="thNum">
                      지급
                    </th>
                    <th scope="col">판정</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => {
                    const state = String(it.state || "");
                    const label =
                      state === "match"
                        ? "정상 지급(일치)"
                        : state === "missing"
                          ? "누락 담보 의심"
                          : state === "short"
                            ? `과소 지급 의심 (−${formatWon(Math.max(0, (Number(it.expected) || 0) - (Number(it.paid) || 0)))})`
                            : state === "over"
                              ? "예상보다 많음"
                              : "확인 필요";
                    const cls = state === "match" ? "statusMatch" : state === "missing" || state === "short" ? "statusBad" : "statusNeutral";
                    return (
                      <tr key={idx}>
                        <td className="tdName">
                          {String(it.coverageName || "")}
                          <span className="tdSub">{String(CGReconcile.categoryLabel(it.category) || "")}</span>
                        </td>
                        <td className="tdNum">{formatWon(Number(it.expected) || 0)}</td>
                        <td className="tdNum">{it.paid == null ? "미확인" : formatWon(Number(it.paid) || 0)}</td>
                        <td>
                          <span className={cls}>{label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          {extraItems.length ? (
            <p className="fine" style={{ marginTop: 8 }}>
              지급내역서에만 있는 항목: {extraItems.map((e) => `${String(e.covRaw)} ${formatWon(Number(e.amount) || 0)}`).join(", ")}
            </p>
          ) : null}
          {needCheckSeparated.length ? (
            <p className="fine" style={{ marginTop: 8 }}>
              확인 필요(대조 제외): {needCheckSeparated.map((e) => `${String(e.coverageName)} — ${String(e.reason)}`).join(" / ")}
            </p>
          ) : null}
          {reasons.length ? (
            <div className="clauseBox" style={{ marginTop: 12 }} role="region" aria-label="약관 재확인 포인트">
              <div className="clauseHead">
                <span className="clauseTitle">약관 재확인 포인트</span>
              </div>
              <ul className="dashList">
                {reasons.map((rs, idx) => (
                  <li key={idx}>
                    <strong>{String(rs.label || "")}</strong> — {String(rs.point || "")}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="fine" style={{ marginTop: 10 }}>
            예상액은 계산된 예상치이며, 최종 지급 여부는 약관 원문과 보험사 심사에 따릅니다. 붙여넣은 원문은 저장하지 않으며, 개인정보는 파싱 전에
            가려요.
          </p>
        </div>
      ) : null}
    </section>
  );
}
