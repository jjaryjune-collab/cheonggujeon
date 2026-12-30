"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { analyzeCoverage, buildGapScenario } from "@/lib/insurance/engine";
import { formatNumber, formatWon } from "@/lib/insurance/format";
import { buildLimitGauges, formatMoneyKR, sampleLimitLike } from "@/lib/claims/profileCalc";
import type { Policy } from "@/lib/insurance/types";
import { policySelectLabel } from "@/lib/samples";

interface CoverageClientProps {
  initialSampleId: string;
  policies: Policy[];
}

export default function CoverageClient({ initialSampleId, policies }: CoverageClientProps) {
  const initialPolicy = policies.find((p) => p.sampleId === initialSampleId) ?? policies[0];
  const [sampleId, setSampleId] = useState(initialPolicy.sampleId);
  const [showScenario, setShowScenario] = useState(false);

  const policy = policies.find((p) => p.sampleId === sampleId) ?? policies[0];
  const coverage = useMemo(() => analyzeCoverage(policy), [policy]);
  const limitGauge = useMemo(() => buildLimitGauges(sampleLimitLike(policy), 0, 0), [policy]);
  const limitState = limitGauge.medical.state;
  const scenario = useMemo(() => buildGapScenario(policy), [policy]);
  const excludedInputs = scenario.inputs.filter((input) => !input.included);
  const otherPolicies = policies.filter((item) => item.sampleId !== policy.sampleId);
  // 제외된 입력을 다른 샘플 증권은 계산에 반영하는지 담보 구성으로 확인한다.
  const coveringOtherIds = excludedInputs.length
    ? otherPolicies
        .filter((item) => {
          const accepted = item.terms.filter((term) => term.accepted);
          return excludedInputs.every((input) =>
            accepted.some((term) => term.lineKey === (input.key === "selfPay" ? "inpatientDaily" : input.key)),
          );
        })
        .map((item) => item.sampleId)
    : [];

  return (
    <div>
      <div className="field" style={{ maxWidth: 520 }}>
        <label className="fieldLabel" htmlFor="coverage-sample-select">
          샘플 증권
          <span className="fieldHint">바꾸면 표와 빈틈이 바로 바뀝니다</span>
        </label>
        <select
          id="coverage-sample-select"
          className="select"
          value={sampleId}
          onChange={(event) => setSampleId(event.target.value)}
        >
          {policies.map((item) => (
            <option key={item.sampleId} value={item.sampleId}>
              {policySelectLabel(item)}
            </option>
          ))}
        </select>
        <p className="fine">
          {policy.insurer.displayName} · {policy.policyNumber} · {policy.summary}
        </p>
      </div>

      <div className="amountRow" style={{ marginTop: 18 }}>
        <div className="amountItem">
          <span className="amountLabel">올해 사용 (가상 이력)</span>
          <span className="amountValue">{formatWon(coverage.usedTotal)}</span>
        </div>
        <div className="amountItem">
          <span className="amountLabel">남은 연간 한도 합계</span>
          <span className="amountValue">{formatWon(coverage.remainingTotal)}</span>
        </div>
        <div className="amountItem">
          <span className="amountLabel">없는 담보</span>
          <span className="amountValue">{coverage.gaps.length}개</span>
        </div>
      </div>

      <div className="gaugeBlock" id="coverageLimitState" data-limit-state={limitState} style={{ marginTop: 14 }}>
        <div className="gauge" data-gauge-split="medical">
          <div className="gaugeHead">
            <span className="gaugeLabel">누적 갱신거절 한도 — 이 증권의 약관 원문 기준</span>
            <span className="gaugePct">
              {limitState === "stated" ? "한도 명시" : limitState === "none" ? "한도 규정 없음" : "한도 미확인"}
            </span>
          </div>
          <div className="gaugeSub">
            {limitState === "stated"
              ? `약관 원문 명시: 누적 의료비 ${formatMoneyKR(Number(policy.cumulativeLimit?.medical) || 0)}${
                  policy.cumulativeLimit?.daily ? ` · 누적 입원일당 ${formatMoneyKR(Number(policy.cumulativeLimit.daily))}` : ""
                } (근거: ${policy.cumulativeLimit?.basis || "약관 원문 기준"}) — 청구한 뒤 ③ 지급내역서를 올리면 이 기준으로 게이지를 그려요.`
              : limitState === "none"
                ? "누적 한도 규정 없음(약관 기준) — 이 약관에는 누적 갱신거절 한도 규정이 없어 게이지를 표시하지 않고 누적 지급 합계만 보여요."
                : "누적 한도 미확인 — 약관·증권 원문 확인 필요. 약관이 연결되지 않아 임의의 누적 한도 금액을 넣지 않고 누적 지급 합계만 보여요."}
          </div>
        </div>
        {limitState === "stated" ? (
          <p className="fine">
            누적 한도는 이 계약의 약관·증권 원문에 금액이 명시된 경우에만 표시합니다. 다른 계약·다른 세대 실손에는 같은 규정이 없을 수 있습니다.
          </p>
        ) : null}
      </div>

      <div className="tableWrap" style={{ marginTop: 16 }}>
        <table className="table table--compact">
          <thead>
            <tr>
              <th scope="col">담보</th>
              <th scope="col">한도(가상)</th>
              <th scope="col" className="thNum">
                올해 사용
              </th>
              <th scope="col" className="thNum">
                남은 한도
              </th>
              <th scope="col" className="hideSm">
                내 증권
              </th>
            </tr>
          </thead>
          <tbody>
            {coverage.rows.map((row) => (
              <tr key={row.termId}>
                <td className="tdName">
                  {row.name}
                  <span className="tdSub">
                    {row.clause} · {row.payoutType === "fixed" ? "정액형" : "실손형"}
                  </span>
                </td>
                <td>
                  {row.limitKind === "visit" ? "1회" : "1일"} {formatNumber(row.limitAmount)}원
                  <span className="tdSub">연 {formatNumber(row.annualLimit)}원</span>
                </td>
                <td className="tdNum">{formatNumber(row.usedThisYear)}원</td>
                <td className="tdNum">{formatNumber(row.remainingAnnual)}원</td>
                <td className="hideSm">있음</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="block" aria-labelledby="gaps-title" style={{ borderBottom: "none", paddingBottom: 0 }}>
        <h2 className="sectionTitle" id="gaps-title" style={{ fontSize: 18 }}>
          없는 담보 {coverage.gaps.length}개
        </h2>
        {policy.anonymous ? (
          <p className="fine" style={{ marginTop: 6 }}>
            익명 가상 샘플 · 실제 보험금 계산 아님
          </p>
        ) : null}
        <ul className="dashList" style={{ marginTop: 8 }}>
          {coverage.gaps.map((gap) => (
            <li key={gap.name}>
              <strong>{gap.name}</strong> — {gap.note}
            </li>
          ))}
        </ul>

        <div className="actions">
          <button
            type="button"
            className="btn"
            aria-expanded={showScenario}
            onClick={() => setShowScenario((value) => !value)}
          >
            {showScenario ? "시나리오 닫기" : "입원·수술이 드는 순간 보기"}
          </button>
          <Link href={`/calc?sample=${policy.sampleId}`} className="btn btnPrimary">
            예상 수령액으로 →
          </Link>
          <Link href={`/verify?sample=${policy.sampleId}`} className="btn">
            지급내역서 대조
          </Link>
        </div>

        {showScenario ? (
          <div style={{ marginTop: 18 }}>
            <h3 className="subTitle" style={{ fontSize: 16 }}>
              가상 {scenario.days}일 입원 시나리오 — {scenario.days}일 합계 기준
            </h3>
            <p className="fine" style={{ marginTop: 4 }}>
              {policy.sampleId} · {policy.insurer.displayName} 기준. 추가 가입 권유가 아니라 빈틈 담보를 확인하기 위한 가상
              계산입니다.
            </p>

            <div className="noticeInfo" style={{ marginTop: 10 }}>
              <p>
                <strong>1일치와 {scenario.days}일 합계 구분</strong> — 이 시나리오는 {scenario.days}일 입원 기준이며, 아래
                표의 금액은 모두 {scenario.days}일 합계입니다.
              </p>
              {scenario.inputs.map((input) => (
                <p key={input.key}>
                  ·{" "}
                  {input.basis === "per_day"
                    ? `1일 ${input.label} ${formatNumber(input.perDayAmount ?? 0)}원 × ${scenario.days}일 = ${scenario.days}일 합계 ${formatWon(input.totalAmount)}`
                    : `${input.label} ${scenario.days}일 합계 ${formatWon(input.totalAmount)} (1일 금액이 아니라 ${scenario.days}일 합계로 입력)`}
                </p>
              ))}
              <p style={{ marginTop: 4 }}>
                계산 규칙상 입원은 급여 본인부담만 1일 금액 × 일수로 계산하고, 비급여·처방조제는 일수와 무관하게{" "}
                {scenario.days}일 합계 금액을 한 번 반영합니다.
              </p>
            </div>

            <div className="tableWrap" style={{ marginTop: 12 }}>
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col" style={{ whiteSpace: "nowrap" }}>
                      구분
                    </th>
                    <th scope="col">항목 · 담보 · 산정 ({scenario.days}일 합계 기준)</th>
                    <th scope="col" className="thNum">
                      받을 금액
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {scenario.calc.lines.map((line) => {
                    const input = scenario.inputs.find((item) => item.termId === line.termId);
                    return (
                      <tr key={line.termId}>
                        <td style={{ whiteSpace: "nowrap" }}>내 증권</td>
                        <td className="tdName">
                          {line.name}
                          <span className="tdSub">
                            {input
                              ? input.basis === "per_day"
                                ? `${input.basisText} = ${input.formula ?? ""}`
                                : `${input.basisText} ${input.formula ?? ""}`
                              : formatWon(line.gross)}
                          </span>
                        </td>
                        <td className="tdNum">{formatWon(line.expected)}</td>
                      </tr>
                    );
                  })}
                  {excludedInputs.map((input) => (
                    <tr key={input.key}>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="statusNeutral" style={{ fontWeight: 700 }}>
                          제외
                        </span>
                      </td>
                      <td className="tdName">
                        {input.label}
                        <span className="tdSub">
                          {input.basis === "per_day"
                            ? `${input.basisText} = ${formatWon(input.totalAmount)} · 이 증권에서 계산 제외 → 0원`
                            : `${input.basisText} ${formatWon(input.totalAmount)} · 이 증권에서 계산 제외 → 0원`}
                        </span>
                      </td>
                      <td className="tdNum statusNeutral">0원</td>
                    </tr>
                  ))}
                  {scenario.gapRows.map((gap) => (
                    <tr key={gap.name}>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="statusBad">빈틈</span>
                      </td>
                      <td className="tdName">{gap.name}</td>
                      <td className="tdNum statusBad">0원</td>
                    </tr>
                  ))}
                  <tr className="totalRow">
                    <td colSpan={2}>시나리오 예상 지급액 ({scenario.days}일 합계)</td>
                    <td className="tdNum">{formatWon(scenario.calc.expectedTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <ul className="dashList" style={{ marginTop: 10 }}>
              {scenario.inputs.map((input) => (
                <li key={input.key}>
                  <strong>
                    {input.label} {formatWon(input.totalAmount)}
                  </strong>{" "}
                  <span className="statusNeutral">({input.basisText})</span> —{" "}
                  <strong className={input.included ? "statusMatch" : "statusNeutral"}>
                    {input.included ? "포함" : "제외"}
                  </strong>
                  . {input.reason}
                </li>
              ))}
            </ul>

            <p className="fine" style={{ marginTop: 8 }}>
              빈틈 담보 {scenario.gapRows.map((gap) => gap.name).join(", ")}는 이 시나리오에서 0원으로 계산됩니다. 같은
              조건에서 다른 샘플 증권({otherPolicies.map((item) => item.sampleId).join(", ")})도 바꿔 비교해 보세요.
              {coveringOtherIds.length > 0
                ? ` 위에서 제외된 입력은 ${coveringOtherIds.join("·")}에는 해당 담보가 있어 계산에 반영됩니다.`
                : ""}
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
