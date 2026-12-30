// @ts-nocheck
/* 청구전 — 방문(진료일×병원) 단위 그룹핑·중복 제거·약국 귀속 엔진
 * 4da46ff 방문 엔진(visitEngine)을 청구전으로 이식한 파일.
 * - 판독 문서 배열(docs)을 진료일 × 병원(방문) 단위 카드로 묶는다.
 * - 같은 방문의 영수증·계산서와 세부내역서가 같은 금액이면 세부내역서 1건만 반영하고 그 근거를 ledger에 남긴다.
 * - 약국 영수증은 같은 날 처방 병원 방문에 자동 귀속(여러 곳이면 금액이 큰 방문에 귀속하고 바꿀 수 있다).
 * - 병원 종류·질환·입원/통원은 방문 카드마다 독립으로 정하고 다른 방문에 덮어쓰지 않는다.
 * - 유사 병원명·병원명 확인 불가 문서는 수동 합치기/분리하기를 지원한다.
 */
const CGVisitEngine = (function () {
  "use strict";

  var HOSP_LABEL = { upper: "상급종합병원", tertiary: "종합병원", general: "병원·의원", dental_clinic: "치과병원·치과의원", oriental: "한방병원·한의원", pharmacy: "약국", unknown: "미확인" };
  var KIND_LABEL = { receipt: "진료비 계산서·영수증", detail: "진료비 세부내역서", pharmacy: "약국 영수증", prescription: "처방전", other: "기타 문서" };
  var SIM_THRESHOLD = 0.5;

  function num(v) {
    if (typeof v === "number" && isFinite(v)) return Math.max(0, Math.round(v));
    var n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, ""));
    if (!isFinite(n)) return 0;
    return Math.max(0, Math.round(n));
  }
  function won(n) {
    var x = Math.round(Number(n) || 0);
    try { return x.toLocaleString("ko-KR") + "원"; } catch (e) { return String(x) + "원"; }
  }
  function normName(s) {
    return String(s == null ? "" : s).replace(/\s+/g, "").replace(/[()[\]{}<>]/g, "").replace(/주식회사|유한회사|㈜|\(주\)/g, "").toLowerCase();
  }
  function normDate(s) {
    var v = String(s == null ? "" : s).trim().slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
  }
  function isPharmacy(d) {
    if (!d) return false;
    return d.kind === "pharmacy" || d.hospitalType === "pharmacy";
  }
  function docAmounts(d) {
    if (isPharmacy(d)) {
      var t = num(d.amtDrug);
      if (!t) t = num(d.amtCovered) + num(d.amtUncovered);
      if (!t) t = num(d.totalOnDocument);
      return { covered: 0, uncovered: 0, drug: t, excluded: num(d.amtExcluded), roomDiff: 0, total: t };
    }
    var covered = num(d.amtCovered), uncovered = num(d.amtUncovered), drug = num(d.amtDrug), roomDiff = num(d.amtRoomDiff), excluded = num(d.amtExcluded);
    return { covered: covered, uncovered: uncovered, drug: drug, excluded: excluded, roomDiff: roomDiff, total: covered + uncovered + drug + roomDiff };
  }
  function docPrintedTotal(d) {
    var a = docAmounts(d);
    var t = num(d.totalOnDocument);
    return t > 0 ? t : a.total + a.excluded;
  }
  function nearAmount(a, b) {
    if (!a || !b) return false;
    return Math.abs(a - b) <= Math.max(50, Math.round(Math.max(a, b) * 0.005));
  }
  function bigrams(s) {
    var out = [];
    for (var i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  }
  /** 병원명 유사도(0~1) — 서울조은내과 vs 서울조이내과처럼 한 글자 다른 이름을 잡아낸다. */
  function simScore(a, b) {
    var na = normName(a), nb = normName(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.length >= 2 && nb.length >= 2 && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0)) return 0.85;
    if (na.length < 2 || nb.length < 2) return 0;
    var A = bigrams(na), B = bigrams(nb), map = {}, inter = 0;
    for (var i = 0; i < A.length; i++) map[A[i]] = (map[A[i]] || 0) + 1;
    for (var j = 0; j < B.length; j++) {
      if (map[B[j]]) { inter++; map[B[j]]--; }
    }
    return (2 * inter) / (A.length + B.length);
  }
  function docTotalOnDoc(d) {
    var a = docAmounts(d);
    var t = num(d.totalOnDocument);
    return t > 0 ? t : a.total + a.excluded;
  }

  function normalizeDoc(raw, fallback) {
    var d = raw && typeof raw === "object" ? raw : {};
    var f = fallback || {};
    var days = d.daysElapsed != null && d.daysElapsed !== "" && isFinite(Number(d.daysElapsed)) ? Math.max(0, Math.round(Number(d.daysElapsed))) : null;
    var admit = d.admitDays != null && d.admitDays !== "" && isFinite(Number(d.admitDays)) ? Math.max(0, Math.round(Number(d.admitDays))) : null;
    return {
      id: String(d.id || f.id || ("doc-" + Math.random().toString(36).slice(2, 9))),
      fileName: String(d.fileName || f.fileName || "").slice(0, 120),
      kind: String(d.kind || "other"),
      hospitalName: String(d.hospitalName || "").replace(/\s+/g, " ").trim().slice(0, 80),
      treatmentDate: normDate(d.treatmentDate) || null,
      hospitalType: String(d.hospitalType || "unknown"),
      cause: d.cause === "injury" || d.cause === "disease" ? d.cause : "unknown",
      visit: d.visit === "in" || d.visit === "out" ? d.visit : "unknown",
      nhi: d.nhi === "no" || d.nhi === "auto" ? d.nhi : d.nhi === "yes" ? "yes" : "unknown",
      amtCovered: num(d.amtCovered),
      amtUncovered: num(d.amtUncovered),
      amtDrug: num(d.amtDrug),
      amtExcluded: num(d.amtExcluded),
      amtRoomDiff: num(d.amtRoomDiff),
      daysElapsed: days,
      admitDays: admit,
      diagnosis: String(d.diagnosis || "").trim().slice(0, 100),
      accidentDate: normDate(d.accidentDate) || null,
      totalOnDocument: num(d.totalOnDocument),
      pharmacyFor: String(d.pharmacyFor || "").trim().slice(0, 80),
      hasSurgery: !!d.hasSurgery,
      hasPrescription: !!d.hasPrescription || d.kind === "pharmacy",
      dental: !!d.dental,
      oriental: !!d.oriental,
      notes: String(d.notes || "").slice(0, 400),
      warnings: Array.isArray(d.warnings) ? d.warnings.slice(0, 8).map(String) : [],
      confidence: d.confidence || "medium"
    };
  }

  function baseKeyOf(d) {
    var date = normDate(d.treatmentDate) || "undated";
    var hn = normName(d.hospitalName);
    if (!hn) return date + "|__unknown__|" + d.id;
    return date + "|" + hn;
  }

  function pickFirst(list, fn) {
    for (var i = 0; i < list.length; i++) {
      var v = fn(list[i]);
      if (v) return v;
    }
    return "";
  }
  function pickMaxNum(list, key) {
    var best = null;
    list.forEach(function (d) {
      if (d[key] != null && (best == null || d[key] > best)) best = d[key];
    });
    return best;
  }
  function majority(list, key) {
    var count = {}, order = [];
    list.forEach(function (d) {
      var t = d[key];
      if (!t || t === "unknown" || t === "pharmacy") return;
      if (!count[t]) { count[t] = 0; order.push(t); }
      count[t]++;
    });
    var best = "", bc = 0;
    order.forEach(function (t) {
      if (count[t] > bc) { bc = count[t]; best = t; }
    });
    return best;
  }
  function firstNhi(list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].nhi && list[i].nhi !== "unknown") return list[i].nhi;
    }
    // 2026-12-25 P0 2차 — 못 읽었으면 'yes'(건강보험 적용)로 짐작하지 않고 'unknown'으로 둔다.
    return "unknown";
  }
  /** OCR 판독값이 unknown인 항목 — 임의 기본값으로 덮지 않고 '확인 필요'로 남긴다. */
  function markNeedsConfirm(v) {
    var nc = [];
    if (v.cause !== "injury" && v.cause !== "disease") nc.push("cause");
    if (v.visit !== "in" && v.visit !== "out") nc.push("visit");
    if (v.nhi !== "yes" && v.nhi !== "no" && v.nhi !== "auto") nc.push("nhi");
    if (v.hospitalType === "unknown") nc.push("hospitalType");
    v.needsConfirm = nc;
    return v;
  }
  function confirmWarnings(v) {
    var w = [];
    if (v.cause !== "injury" && v.cause !== "disease") w.push("원인(질병/상해)을 판독하지 못했어요 — 카드에서 직접 선택해 주세요.");
    if (v.visit !== "in" && v.visit !== "out") w.push("입원/통원을 판독하지 못했어요 — 카드에서 직접 선택해 주세요.");
    if (v.nhi !== "yes" && v.nhi !== "no" && v.nhi !== "auto") w.push("건강보험 적용 여부(급여/비급여)를 판독하지 못했어요 — 카드에서 직접 선택해 주세요.");
    if (v.hospitalType === "unknown") w.push("의료기관 종류를 판독하지 못했어요 — 병원·의원 기준 공제로 임시 계산하니 카드에서 확인해 주세요.");
    return w;
  }

  /** 같은 방문 안에서 영수증·계산서 ↔ 세부내역서 중복 판정. 같은 금액이면 세부내역서만 반영하고 근거를 돌려준다. */
  function reconcile(vdocs) {
    var details = vdocs.filter(function (d) { return d.kind === "detail"; });
    var ledger = [];
    vdocs.forEach(function (d) {
      d._dup = false;
      d._dupOf = null;
      d._dupMatchFile = "";
      if (d.kind === "detail" || !details.length) return;
      var rPrinted = docTotalOnDoc(d), rAmt = docAmounts(d).total;
      for (var i = 0; i < details.length; i++) {
        var dt = details[i];
        var dPrinted = docTotalOnDoc(dt), dAmt = docAmounts(dt).total;
        if (nearAmount(rPrinted, dPrinted) || nearAmount(rAmt, dPrinted) || nearAmount(rAmt, dAmt) || nearAmount(rPrinted, dAmt)) {
          d._dup = true;
          d._dupOf = dt.id;
          d._dupMatchFile = dt.fileName || "";
          ledger.push({
            type: "dup",
            docId: d.id,
            fileName: d.fileName,
            kind: d.kind,
            matchId: dt.id,
            matchFileName: dt.fileName,
            matchKind: dt.kind,
            amount: docAmounts(d).total,
            printedAmount: docTotalOnDoc(d),
            text: (KIND_LABEL[d.kind] || "문서") + " " + won(docAmounts(d).total) + " ↔ " + (KIND_LABEL[dt.kind] || "세부내역서") + " " + won(docAmounts(dt).total) + " — 같은 진료비 내역이라 " + (KIND_LABEL[dt.kind] || "세부내역서") + " 1건만 반영하고 " + (KIND_LABEL[d.kind] || "문서") + " " + won(docAmounts(d).total) + "을(를) 중복 제외"
          });
          break;
        }
      }
    });
    return ledger;
  }

  function buildMedicalVisit(group) {
    var vdocs = group.docs.slice();
    var ledger = reconcile(vdocs);
    var amounts = { covered: 0, uncovered: 0, drug: 0, excluded: 0, roomDiff: 0 };
    var rawTotal = 0, dupTotal = 0, printed = 0;
    vdocs.forEach(function (d) {
      var a = docAmounts(d);
      rawTotal += a.total;
      printed += docTotalOnDoc(d);
      if (d._dup) dupTotal += a.total;
      else {
        amounts.covered += a.covered;
        amounts.uncovered += a.uncovered;
        amounts.drug += a.drug;
        amounts.excluded += a.excluded;
        amounts.roomDiff += a.roomDiff;
      }
    });
    var names = [];
    vdocs.forEach(function (d) {
      if (d.hospitalName && names.indexOf(d.hospitalName) < 0) names.push(d.hospitalName);
    });
    var date = pickFirst(vdocs, function (d) { return normDate(d.treatmentDate); });
    var hospType = majority(vdocs, "hospitalType") || "unknown";
    var cause = majority(vdocs, "cause") || "unknown";
    var visit = majority(vdocs, "visit") || "unknown";
    var v = {
      key: group.key,
      kind: "medical",
      hasMedical: true,
      merged: group.baseKeys.length > 1,
      baseKeys: group.baseKeys.slice(),
      date: date || "",
      hospitalName: names.join(" + "),
      hospitalNames: names,
      hospitalLabel: HOSP_LABEL[hospType] || HOSP_LABEL.unknown,
      hospitalType: hospType,
      // 2026-12-25 P0 2차 — cause unknown→disease, visit unknown→out 강제 기본값 제거: unknown은 '확인 필요'로 남긴다.
      cause: cause === "injury" ? "injury" : cause === "disease" ? "disease" : "unknown",
      visit: visit === "in" ? "in" : visit === "out" ? "out" : "unknown",
      nhi: firstNhi(vdocs),
      daysElapsed: pickMaxNum(vdocs, "daysElapsed"),
      admitDays: pickMaxNum(vdocs, "admitDays"),
      diagnosis: pickFirst(vdocs, function (d) { return d.diagnosis; }),
      accidentDate: pickFirst(vdocs, function (d) { return d.accidentDate; }) || null,
      docs: vdocs,
      pharmacyDocs: [],
      amounts: amounts,
      totals: {
        raw: rawTotal,
        dupExcluded: dupTotal,
        final: rawTotal - dupTotal,
        printed: printed,
        eligibleBase: Math.max(0, amounts.covered + amounts.uncovered + amounts.drug - amounts.excluded)
      },
      ledger: ledger,
      warnings: [],
      edited: false
    };
    if (hdrs(vdocs)) v.warnings.push("같은 날 같은 병원 문서의 병원 종류 표기가 달라요 — 카드의 병원 종류를 확인해 주세요.");
    markNeedsConfirm(v);
    confirmWarnings(v).forEach(function (msg) { v.warnings.push(msg); });
    return v;
  }
  function hdrs(vdocs) {
    var types = {};
    vdocs.forEach(function (d) {
      if (d.hospitalType && d.hospitalType !== "unknown") types[d.hospitalType] = 1;
    });
    return Object.keys(types).length > 1;
  }

  function buildPharmacyVisit(pdocs, key) {
    var amounts = { covered: 0, uncovered: 0, drug: 0, excluded: 0, roomDiff: 0 };
    var rawTotal = 0, printed = 0;
    pdocs.forEach(function (d) {
      var a = docAmounts(d);
      amounts.drug += a.drug;
      amounts.excluded += a.excluded;
      rawTotal += a.total;
      printed += docTotalOnDoc(d);
    });
    var names = [];
    pdocs.forEach(function (d) {
      if (d.hospitalName && names.indexOf(d.hospitalName) < 0) names.push(d.hospitalName);
    });
    var date = pickFirst(pdocs, function (d) { return normDate(d.treatmentDate); });
    var pcause = majority(pdocs, "cause") || "unknown";
    var pv = {
      key: key,
      kind: "pharmacy",
      hasMedical: false,
      merged: false,
      baseKeys: [key],
      date: date || "",
      hospitalName: names.join(" + "),
      hospitalNames: names,
      hospitalLabel: HOSP_LABEL.pharmacy,
      hospitalType: "pharmacy",
      cause: pcause === "injury" ? "injury" : pcause === "disease" ? "disease" : "unknown",
      visit: "out",
      nhi: firstNhi(pdocs),
      daysElapsed: pickMaxNum(pdocs, "daysElapsed"),
      admitDays: null,
      diagnosis: pickFirst(pdocs, function (d) { return d.diagnosis; }),
      accidentDate: pickFirst(pdocs, function (d) { return d.accidentDate; }) || null,
      docs: [],
      pharmacyDocs: pdocs.slice(),
      amounts: amounts,
      totals: {
        raw: rawTotal,
        dupExcluded: 0,
        final: rawTotal,
        printed: printed,
        eligibleBase: Math.max(0, amounts.drug - amounts.excluded)
      },
      ledger: [],
      warnings: [],
      edited: false
    };
    markNeedsConfirm(pv);
    confirmWarnings(pv).forEach(function (msg) { pv.warnings.push(msg); });
    return pv;
  }

  /**
   * docs: AI 판독 문서 배열 (normalizeDoc 형태)
   * overrides: { merges: [[keyA, keyB, ...]], pharmacy: { docId: visitKey | "__self__" }, cardEdits: { visitKey: {...} } }
   */
  function buildVisits(docsInput, overrides) {
    overrides = overrides || {};
    var merges = Array.isArray(overrides.merges) ? overrides.merges : [];
    var pharmMap = overrides.pharmacy && typeof overrides.pharmacy === "object" ? overrides.pharmacy : {};
    var cardEdits = overrides.cardEdits && typeof overrides.cardEdits === "object" ? overrides.cardEdits : {};

    var docs = (docsInput || []).map(function (d, i) { return normalizeDoc(d, { id: "doc-" + i }); });
    var med = docs.filter(function (d) { return !isPharmacy(d); });
    var pharm = docs.filter(isPharmacy);

    var keyOf = {};
    var allKeys = [];
    med.forEach(function (d) {
      keyOf[d.id] = baseKeyOf(d);
      if (allKeys.indexOf(keyOf[d.id]) < 0) allKeys.push(keyOf[d.id]);
    });

    var parent = {};
    function find(k) {
      if (!parent[k]) parent[k] = k;
      while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; }
      return k;
    }
    function union(a, b) {
      var ra = find(a), rb = find(b);
      if (ra === rb) return;
      if (ra < rb) parent[rb] = ra; else parent[ra] = rb;
    }
    allKeys.forEach(find);
    merges.forEach(function (grp) {
      if (!Array.isArray(grp)) return;
      var ks = grp.filter(function (k) { return typeof k === "string" && allKeys.indexOf(k) >= 0; });
      for (var i = 1; i < ks.length; i++) union(ks[0], ks[i]);
    });

    var groups = {};
    med.forEach(function (d) {
      var root = find(keyOf[d.id]);
      if (!groups[root]) groups[root] = { key: root, baseKeys: [], docs: [] };
      if (groups[root].baseKeys.indexOf(keyOf[d.id]) < 0) groups[root].baseKeys.push(keyOf[d.id]);
      groups[root].docs.push(d);
    });

    var visits = Object.keys(groups).map(function (root) { return buildMedicalVisit(groups[root]); });

    function visitByKeyOrMember(k) {
      for (var i = 0; i < visits.length; i++) {
        if (visits[i].key === k || visits[i].baseKeys.indexOf(k) >= 0) return visits[i];
      }
      return null;
    }

    var pharmInfo = [];
    var orphan = [];
    pharm.forEach(function (p) {
      var date = normDate(p.treatmentDate);
      var cands = visits.filter(function (v) { return v.hasMedical && v.date === (date || ""); });
      var override = pharmMap[p.id];
      var target = null, how = "auto", ambiguous = false;
      if (override === "__self__") how = "manual-separate";
      else if (override) {
        target = visitByKeyOrMember(override);
        if (target) how = "manual";
      }
      if (!target && how !== "manual-separate") {
        if (date && p.pharmacyFor) {
          var best = null, bs = 0;
          cands.forEach(function (v) {
            v.hospitalNames.forEach(function (n) {
              var s = simScore(p.pharmacyFor, n);
              if (s > bs) { bs = s; best = v; }
            });
          });
          if (best && bs >= SIM_THRESHOLD) { target = best; how = "prescriber"; }
        }
        if (!target && cands.length === 1) { target = cands[0]; how = "same-day"; }
        if (!target && cands.length > 1) {
          var big = null;
          cands.forEach(function (v) { if (!big || v.totals.final > big.totals.final) big = v; });
          target = big;
          how = "same-day-largest";
          ambiguous = true;
        }
      }
      if (target) {
        target.pharmacyDocs.push(p);
        var a = docAmounts(p);
        target.amounts.drug += a.drug;
        target.amounts.excluded += a.excluded;
        target.totals.raw += a.total;
        target.totals.final += a.total;
        target.totals.printed += docTotalOnDoc(p);
        target.totals.eligibleBase = Math.max(0, target.amounts.covered + target.amounts.uncovered + target.amounts.drug - target.amounts.excluded);
        if (ambiguous) target.warnings.push("같은 날 병원이 여러 곳이라 약국(" + (p.hospitalName || p.fileName || "약국") + ")을 이 방문에 자동 귀속했어요 — 아래 약국 귀속에서 바꿀 수 있어요.");
        pharmInfo.push({ docId: p.id, fileName: p.fileName, hospitalName: p.hospitalName, date: date || "", targetKey: target.key, how: how, ambiguous: ambiguous });
      } else {
        orphan.push(p);
        pharmInfo.push({ docId: p.id, fileName: p.fileName, hospitalName: p.hospitalName, date: date || "", targetKey: null, how: how, ambiguous: false });
      }
    });

    // 귀속 병원이 없는 약국 → 같은 날짜·같은 약국명끼리 약국 방문 카드로 묶는다.
    var orphanGroups = {};
    orphan.forEach(function (p) {
      var date = normDate(p.treatmentDate) || "undated";
      var hn = normName(p.hospitalName) || ("__n__" + p.id);
      var k = "pharmacy|" + date + "|" + hn;
      if (!orphanGroups[k]) orphanGroups[k] = { key: k, date: date === "undated" ? "" : date, docs: [] };
      orphanGroups[k].docs.push(p);
    });
    Object.keys(orphanGroups).forEach(function (k) {
      visits.push(buildPharmacyVisit(orphanGroups[k].docs, k));
    });

    // 유사 병원명·병원명 확인 불가 같은 날 방문 합치기 제안
    var suggestions = [];
    for (var i = 0; i < visits.length; i++) {
      for (var j = i + 1; j < visits.length; j++) {
        var A = visits[i], B = visits[j];
        if (!A.hasMedical || !B.hasMedical) continue;
        if (!A.date || A.date !== B.date) continue;
        var aUnknown = !A.hospitalNames.length, bUnknown = !B.hospitalNames.length;
        var score = simScore(A.hospitalName, B.hospitalName);
        if (aUnknown || bUnknown || score >= SIM_THRESHOLD) {
          suggestions.push({
            a: A.key, b: B.key, score: score,
            unknown: aUnknown || bUnknown,
            aName: A.hospitalName || "병원명 확인 불가",
            bName: B.hospitalName || "병원명 확인 불가",
            date: A.date
          });
        }
      }
    }

    // 직접 수정(수기 입력)값 반영
    visits.forEach(function (v) {
      var ed = cardEdits[v.key];
      if (!ed) return;
      if (ed.hospitalType) v.hospitalType = ed.hospitalType;
      if (ed.cause) v.cause = ed.cause === "injury" ? "injury" : ed.cause === "disease" ? "disease" : "unknown";
      if (ed.visit) v.visit = ed.visit === "in" ? "in" : ed.visit === "out" ? "out" : "unknown";
      if (ed.nhi) v.nhi = ed.nhi === "no" || ed.nhi === "auto" ? ed.nhi : ed.nhi === "yes" ? "yes" : "unknown";
      if (ed.diagnosis != null) v.diagnosis = String(ed.diagnosis || "").slice(0, 100);
      if (ed.daysElapsed != null) v.daysElapsed = Math.max(0, Math.round(Number(ed.daysElapsed) || 0));
      if (ed.admitDays != null) v.admitDays = Math.max(0, Math.round(Number(ed.admitDays) || 0));
      var keys = ["covered", "uncovered", "drug", "excluded", "roomDiff"];
      var any = false;
      keys.forEach(function (k) {
        if (ed[k] != null && isFinite(Number(ed[k]))) { v.amounts[k] = num(ed[k]); any = true; }
      });
      if (any) {
        v.totals.final = v.amounts.covered + v.amounts.uncovered + v.amounts.drug + v.amounts.roomDiff;
        v.totals.eligibleBase = Math.max(0, v.amounts.covered + v.amounts.uncovered + v.amounts.drug - v.amounts.excluded);
        v.edited = true;
      }
      v.hospitalLabel = HOSP_LABEL[v.hospitalType] || HOSP_LABEL.unknown;
      markNeedsConfirm(v);
    });

    // 표시 순서: 진료일 빠른 순 → 같은 날은 금액 큰 순
    visits.sort(function (x, y) {
      var dx = x.date || "9999-12-31", dy = y.date || "9999-12-31";
      if (dx !== dy) return dx < dy ? -1 : 1;
      return y.totals.final - x.totals.final;
    });

    return { visits: visits, suggestions: suggestions, pharmacy: pharmInfo, docCount: docs.length };
  }

  function mergeVisits(overrides, visit) {
    overrides = overrides || {};
    var merges = (overrides.merges || []).map(function (g) { return g.slice(); });
    if (visit && visit.baseKeys && visit.baseKeys.length > 1) {
      merges.push(visit.baseKeys.slice());
    }
    overrides.merges = merges;
    return overrides;
  }
  function splitVisit(overrides, visit) {
    overrides = overrides || {};
    var keys = (visit && visit.baseKeys) || [];
    overrides.merges = (overrides.merges || []).filter(function (g) {
      return !g.some(function (k) { return keys.indexOf(k) >= 0; });
    });
    return overrides;
  }

  return {
    VERSION: "2026-12-25.2",
    HOSP_LABEL: HOSP_LABEL,
    KIND_LABEL: KIND_LABEL,
    SIM_THRESHOLD: SIM_THRESHOLD,
    normalizeDoc: normalizeDoc,
    buildVisits: buildVisits,
    buildMedicalVisit: buildMedicalVisit,
    docAmounts: docAmounts,
    docTotalOnDoc: docTotalOnDoc,
    simScore: simScore,
    normName: normName,
    normDate: normDate,
    mergeVisits: mergeVisits,
    splitVisit: splitVisit,
    won: won
  };
})();

export default CGVisitEngine;
