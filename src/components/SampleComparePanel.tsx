import Link from "next/link";
import CopyTextButton from "./CopyTextButton";
import { citationTypeCounts, getSnapshot } from "@/lib/genrank";
import { calculateExpected, verifyPayment, visitTypeLabel, type VerifyLine } from "@/lib/insurance/engine";
import { formatSignedWon, formatWon } from "@/lib/insurance/format";
import { parsePaymentStatement } from "@/lib/insurance/parser";
import { buildInputsForDisease, getDefaultDiseaseForPolicy, getPolicy, getStatementForPolicy } from "@/lib/samples";

function statusClass(status: VerifyLine["status"]): string {
  if (status === "match") return "statusMatch";
  if (status === "missing" || status === "short" || status === "over") return "statusBad";
  return "statusNeutral";
}

function statusShort(line: VerifyLine): string {
  if (line.status === "match") return "일치";
  if (line.status === "missing") return "누락";
  if (line.status === "short") return "과소";
  if (line.status === "over") return "초과";
  return "—";
}

/**
 * GenRank 비교 뷰의 왼쪽 열: 가상 샘플 S-01~S-04 기본 계산과 지급내역서 샘플의 대조 결과.
 * 오른쪽 GenRank.com 수치와 다른 열로 분리한다.
 */
export default function SampleComparePanel({ sampleId }: { sampleId?: string | null }) {
  const snapshot = getSnapshot();
  const policy = getPolicy(sampleId);
  const disease = getDefaultDiseaseForPolicy(policy);
  const calc = calculateExpected(policy, buildInputsForDisease(disease));
  const statement = getStatementForPolicy(policy);
  const parsed = parsePaymentStatement(statement.rawText);
  if (!parsed.ok) return null;
  const verify = verifyPayment(calc, parsed.statement, policy);

  const citations = snapshot.focusQuestion.citations;
  const typeCounts = citationTypeCounts(snapshot);
  const publicDomains = citations.domains.filter((d) => d.type === "public");
  const publicModels = Array.from(new Set(publicDomains.flatMap((d) => d.models)));
  const topDomains = citations.domains.slice(0, 4);

  return (
    <div>
      <div className="colHead">
        <strong>왼쪽 · 내 가상 청구 대조</strong>
        <span>
          {policy.sampleId} · {policy.insurer.displayName}
        </span>
      </div>

      <p className="fine">
        {disease.name} {visitTypeLabel(disease.visitType)} 기본 샘플(가상)과 지급내역서 샘플 {statement.sampleId}의 대조
        결과입니다.
      </p>

      <div className="amountRow" style={{ marginTop: 10 }}>
        <div className="amountItem">
          <span className="amountLabel">예상 지급액</span>
          <span className="amountValue">{formatWon(verify.expectedTotal)}</span>
        </div>
        <div className="amountItem">
          <span className="amountLabel">실지급액 (가상)</span>
          <span className="amountValue">{formatWon(verify.paidTotal)}</span>
        </div>
        <div className="amountItem">
          <span className="amountLabel">차액</span>
          <span className={`amountValue ${verify.diff < 0 ? "neg" : verify.diff > 0 ? "pos" : ""}`}>
            {formatSignedWon(verify.diff)}
          </span>
        </div>
      </div>

      <p className="resultHeadline">{verify.headline}</p>

      <div className="tableWrap" style={{ marginTop: 10 }}>
        <table className="table table--compact">
          <thead>
            <tr>
              <th scope="col">항목</th>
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
            {verify.lines.map((line, index) => (
              <tr key={`${line.termId ?? "unknown"}-${index}`}>
                <td className="tdName">{line.name}</td>
                <td className="tdNum">{formatWon(line.expected)}</td>
                <td className="tdNum">{formatWon(line.paid)}</td>
                <td className={statusClass(line.status)}>{statusShort(line)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="fine" style={{ marginTop: 8 }}>
        {verify.detail}
      </p>

      {verify.reclaimText ? <div className="reclaimPreview">{verify.reclaimText}</div> : null}

      <div className="actions actionsTight">
        {verify.reclaimText ? (
          <CopyTextButton text={verify.reclaimText} label="재청구 문구 복사" className="btn btnSmall btnPrimary" />
        ) : null}
        <Link href={`/verify?sample=${policy.sampleId}`} className="btn btnSmall">
          지급내역서 대조 열기
        </Link>
        <Link href={`/calc?sample=${policy.sampleId}`} className="btn btnSmall">
          내 조건으로 계산
        </Link>
      </div>

      <div style={{ marginTop: 22, paddingTop: 16, borderTop: "1px solid var(--rule)" }}>
        <h3 className="subTitle">
          AI 추천은 무엇을 보고 그랬나? <span className="tag">청구전 계산</span>
        </h3>
        <p className="fine" style={{ marginTop: 6 }}>
          &lsquo;{snapshot.focusQuestion.text}&rsquo; 답변이 인용한 출처 {citations.totalDomains}곳(표시 {citations.shownDomains}
          곳 + 외 {citations.otherCount}곳) 중 공공기관은 {publicDomains.length}곳(
          {publicDomains.map((d) => d.domain).join(", ")})뿐이고, 이를 인용한 AI는 {publicModels.join(", ") || "없음"}{" "}
          {publicModels.length}곳입니다.
        </p>
        <ul className="dashList" style={{ marginTop: 4 }}>
          {typeCounts.map((item) => (
            <li key={item.type}>
              {item.label} {item.count}곳
              {item.type === "public" ? ` — ${item.domains.join(", ")}` : ""}
            </li>
          ))}
          <li>분류 미표시(외 {citations.otherCount}곳)</li>
        </ul>
        <p className="fine" style={{ marginTop: 6 }}>
          상위:{" "}
          {topDomains
            .map((d) => `${d.domain}(${d.modelCount > 0 ? `AI ${d.modelCount}곳` : `AI ${d.modelCount}곳`})`)
            .join(", ")}
          {" …"}
        </p>
        <p className="resultDetail" style={{ marginTop: 8 }}>
          → AI 추천은 후기·기사 기반 참고입니다. 내 지급은 지급내역서로 직접 대조하세요.{" "}
          <Link className="textLink" href={`/ranking/insurance/${snapshot.focusQuestion.slug}`}>
            질문 상세 보기 →
          </Link>
        </p>
        <p className="fine" style={{ marginTop: 6 }}>
          {citations.classificationNote}
        </p>
      </div>
    </div>
  );
}
