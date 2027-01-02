// @ts-nocheck
/* 청구전 — 예상 vs 실지급 대조 엔진 (결정론 · AI 0회 · 0초)
 * 4da46ff P0 대조 엔진(reconcile)을 청구전 계산 엔진으로 이식한 파일.
 *
 *  · 문자(SMS)·카카오톡 알림톡 복붙 → 브라우저 로컬 결정론 정규식 파서(parsePaidNotice) — AI 0회 · 서버 전송 0
 *  · 지급내역서 PDF/이미지 → 지급내역 판독 결과를 PaidNotice 로 변환해 같은 엔진에 투입
 *  · 매칭 키 = 보험사(정규명) + 사고/진료일(±3일) + 담보명/유형(classifyClaimCategory)
 *  · 상태 4종 = 정상 지급(일치) / 과소 지급 의심(차액 −N원) / 누락 담보 의심(미지급 N건) / 확인 필요(사유)
 *  · 차액 부호 기준 = 실지급 − 예상 (덜 받았으면 −, 더 받았으면 +, 일치하면 0원)
 *  · 확인 필요 항목은 예상 합계에 절대 넣지 않고 미지급·과소 판정 근거로도 쓰지 않는다(오탐 차단).
 *  · PII 는 파싱 전에 마스킹(주민번호·전화·계좌·카드·성명) — 원문은 저장하지 않는다.
 */
const CGReconcile = (function () {
  "use strict";

  var VERSION = "reconcile-1.0.0";
  var TOL_DATE_DAYS = 3;
  var TOL_AMOUNT = 10;
  var CLAIM_CATEGORIES = ["medical", "daily_allowance", "fixed", "unknown"];
  var STORE_LIMIT_WEB = 100;
  var STORE_LIMIT_PRO_PER_CLIENT = 50;

  /* ════════════════════════════════════════════════════════════
   *  공용 지급내역 규칙 사본 (api/_lib/paymentClaims.js 와 동일 결과 — 패리티 테스트)
   * ════════════════════════════════════════════════════════════ */
  function normClaimText(v, max) {
    return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 200);
  }
  function claimNormKey(v) {
    return String(v == null ? "" : v)
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\u00a0]+/g, "")
      .replace(/[〔\[{<「『]/g, "(")
      .replace(/[〕\]}>」』]/g, ")")
      .replace(/[·ㆍ•]/g, ".")
      .replace(/[‐‑‒–—]/g, "-");
  }
  function normClaimDate(v) {
    var s = String(v == null ? "" : v).trim();
    if (!s) return null;
    var m = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})/.exec(s);
    if (!m) m = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(s);
    if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return m[1] + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }
  function claimAmount(v) {
    if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.min(1000000000, Math.round(v)));
    var n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, ""));
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1000000000, Math.round(n)));
  }
  function classifyClaimCategory(claim) {
    var r = claim || {};
    var raw = String(r.category == null ? "" : r.category).trim().toLowerCase();
    var fallback = CLAIM_CATEGORIES.indexOf(raw) >= 0 ? raw : "unknown";
    var name = claimNormKey(r.coverageName != null ? r.coverageName : r.covRaw);
    if (!name) return fallback;
    if (/입원일당|장기입원|간병|일당/.test(name)) return "daily_allowance";
    if (/의료비|실손|실비/.test(name)) return "medical";
    if (/진단|수술|골절|화상|후유장애|후유장해|장해|사망|배상책임|항암|방사선|약물|이식|인공관절|중증|뇌혈관|허혈성|심근경색|치료비/.test(name)) return "fixed";
    return fallback;
  }
  function categoryLabel(cat) {
    return cat === "medical" ? "실손" : cat === "daily_allowance" ? "입원일당" : cat === "fixed" ? "정액" : "구분 불명";
  }

  /* ════════════════════════════════════════════════════════════
   *  보험사 정규명 · 별칭 사전 (공식 명단 30곳 — 공식 보험사 명단과 같은 목록)
   * ════════════════════════════════════════════════════════════ */
  var INSURERS = [
    "DB손해보험", "삼성화재", "현대해상", "KB손해보험", "메리츠화재", "한화손해보험", "롯데손해보험", "흥국화재",
    "하나손해보험", "NH농협손해보험", "교보생명", "삼성생명", "한화생명", "신한라이프", "KB라이프생명", "미래에셋생명",
    "동양생명", "ABL생명", "iM라이프", "NH농협생명", "DB생명", "흥국생명", "메트라이프생명", "AIA생명",
    "라이나생명", "라이나손해보험", "신한EZ손해보험", "카카오페이손해보험", "마이브라운", "예별손해보험"
  ];
  var INSURER_ALIAS_LIST = [
    ["신한라이프생명", "신한라이프"], ["신한라이프생명보험", "신한라이프"], ["신한생명", "신한라이프"], ["신한생명보험", "신한라이프"],
    ["오렌지라이프", "신한라이프"], ["오렌지라이프생명", "신한라이프"],
    ["동부화재", "DB손해보험"], ["동부화재해상보험", "DB손해보험"], ["DB손보", "DB손해보험"],
    ["삼성화재해상보험", "삼성화재"], ["현대해상화재보험", "현대해상"], ["메리츠화재해상보험", "메리츠화재"], ["메리츠", "메리츠화재"],
    ["흥국화재해상보험", "흥국화재"], ["신동아화재", "흥국화재"], ["신동아화재해상보험", "흥국화재"],
    ["교보생명보험", "교보생명"], ["대한생명", "교보생명"], ["대한생명보험", "교보생명"],
    ["삼성생명보험", "삼성생명"], ["한화생명보험", "한화생명"], ["kb라이프", "KB라이프생명"], ["KB라이프", "KB라이프생명"],
    ["LIG손해보험", "KB손해보험"], ["LIG손보", "KB손해보험"], ["리그손해보험", "KB손해보험"], ["리그손보", "KB손해보험"], ["KB손보", "KB손해보험"],
    ["알리안츠생명", "AIA생명"], ["알리안츠생명보험", "AIA생명"], ["알리코생명", "AIA생명"], ["ALICO", "AIA생명"],
    ["카디프손해보험", "신한EZ손해보험"], ["카디프손보", "신한EZ손해보험"], ["카디프", "신한EZ손해보험"], ["신한EZ손보", "신한EZ손해보험"],
    ["ABL생명보험", "ABL생명"], ["농협손해보험", "NH농협손해보험"], ["농협손보", "NH농협손해보험"], ["농협생명", "NH농협생명"],
    ["한화손보", "한화손해보험"], ["롯데손보", "롯데손해보험"], ["하나손보", "하나손해보험"],
    ["카카오페이손보", "카카오페이손해보험"], ["라이나손보", "라이나손해보험"], ["미래에셋", "미래에셋생명"],
    ["메트라이프", "메트라이프생명"]
  ];
  function normInsurerKey(s) {
    return String(s == null ? "" : s).normalize("NFKC").toLowerCase().replace(/\(주\)|주식회사|㈜/g, "").replace(/[^0-9a-z가-힣]/g, "");
  }
  var OFFICIAL_BY_KEY = {};
  var ALIAS_BY_KEY = {};
  (function () {
    var i;
    for (i = 0; i < INSURERS.length; i++) OFFICIAL_BY_KEY[normInsurerKey(INSURERS[i])] = INSURERS[i];
    for (i = 0; i < INSURER_ALIAS_LIST.length; i++) ALIAS_BY_KEY[normInsurerKey(INSURER_ALIAS_LIST[i][0])] = INSURER_ALIAS_LIST[i][1];
  })();
  function canonInsurer(s) {
    var k = normInsurerKey(s);
    if (!k) return "";
    if (OFFICIAL_BY_KEY[k]) return OFFICIAL_BY_KEY[k];
    if (ALIAS_BY_KEY[k]) return ALIAS_BY_KEY[k];
    return k;
  }
  function displayInsurer(s) {
    var c = canonInsurer(s);
    if (c && OFFICIAL_BY_KEY[normInsurerKey(c)]) return OFFICIAL_BY_KEY[normInsurerKey(c)];
    if (c && ALIAS_BY_KEY[normInsurerKey(c)]) return ALIAS_BY_KEY[normInsurerKey(c)];
    return String(s == null ? "" : s).trim();
  }
  function sameInsurer(a, b) {
    var ca = canonInsurer(a);
    return !!ca && ca === canonInsurer(b);
  }
  var DETECT_LIST = null;
  function detectInsurer(text) {
    var s = String(text == null ? "" : text).normalize("NFKC");
    if (!s.trim()) return "";
    // 1) 대괄호 접두/본문 [DB손해보험]
    var re = /\[([^\[\]\n]{1,24})\]/g, m;
    while ((m = re.exec(s))) {
      var inside = m[1];
      var k = normInsurerKey(inside);
      if (OFFICIAL_BY_KEY[k]) return OFFICIAL_BY_KEY[k];
      if (ALIAS_BY_KEY[k]) return ALIAS_BY_KEY[k];
    }
    // 2) 공식 명단 + 별칭 문자열 매칭(긴 이름 우선)
    if (!DETECT_LIST) {
      DETECT_LIST = [];
      var i;
      for (i = 0; i < INSURERS.length; i++) DETECT_LIST.push({ raw: INSURERS[i], canon: INSURERS[i] });
      for (i = 0; i < INSURER_ALIAS_LIST.length; i++) DETECT_LIST.push({ raw: INSURER_ALIAS_LIST[i][0], canon: INSURER_ALIAS_LIST[i][1] });
      DETECT_LIST.sort(function (a, b) { return b.raw.length - a.raw.length; });
    }
    var lower = s.toLowerCase();
    var compact = lower.replace(/\s+/g, "");
    for (var j = 0; j < DETECT_LIST.length; j++) {
      var raw = DETECT_LIST[j].raw.toLowerCase();
      if (lower.indexOf(raw) >= 0) return DETECT_LIST[j].canon;
      var rc = raw.replace(/\s+/g, "");
      if (rc && compact.indexOf(rc) >= 0) return DETECT_LIST[j].canon;
    }
    return "";
  }

  /* ════════════════════════════════════════════════════════════
   *  PII 마스킹 (파싱 전 선처리 · 결정론)
   * ════════════════════════════════════════════════════════════ */
  function maskName(name) {
    var s = String(name == null ? "" : name).trim();
    if (!s) return "";
    var first = s.slice(0, 1);
    return first + "○○";
  }
  function maskClaimNoToken(token) {
    var t = String(token == null ? "" : token).trim();
    if (!t) return "";
    if (/\*{2,}/.test(t)) {
      var tail0 = /(\d{4})/.exec(t.split("****").pop() || "") || /(\d{4})\D*$/.exec(t);
      var pre0 = t.split("****")[0] || "";
      return pre0 + "****" + (tail0 ? tail0[1] : "");
    }
    var digitsOnly = t.replace(/[^0-9]/g, "");
    var last4 = /(\d{4})\D*$/.exec(t);
    var tail = digitsOnly.length >= 4 ? digitsOnly.slice(-4) : t.slice(-4);
    if (!tail) return "****";
    var prefix = "";
    if (last4) {
      var idx = t.lastIndexOf(last4[1]);
      if (idx >= 4) prefix = t.slice(0, 4) + (t.charAt(4) === "-" ? "-" : "");
    } else if (t.length >= 8) {
      prefix = t.slice(0, 4) + (t.charAt(4) === "-" ? "-" : "");
    }
    return prefix + "****" + tail;
  }
  var NAME_STOP = { "고객": 1, "담당": 1, "직원": 1, "상담": 1, "안내": 1, "대리": 1, "가입": 1, "수신": 1, "본인": 1, "계약": 1, "예금": 1, "입금": 1, "출금": 1, "보험": 1, "회사": 1, "지점": 1, "센터": 1, "체리": 1, "고객님": 1, "신청": 1, "처리": 1, "담당자": 1 };
  function isLikelyName(w) {
    if (!w || w.length < 2 || w.length > 4) return false;
    if (!/^[가-힣]+$/.test(w)) return false;
    if (NAME_STOP[w]) return false;
    if (/^(고객|담당|직원|상담|대리|가입|수신|본인|계약|예금|입금|출금|보험|회사|지점|센터|신청|처리)/.test(w) && w.length >= 3) return false;
    return true;
  }
  function maskPII(raw) {
    var t = String(raw == null ? "" : raw).normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\r\n?/g, "\n");
    var found = { rrn: 0, phone: 0, card: 0, account: 0, name: 0, claimNo: 0, policyNo: 0 };

    // 1) 주민등록번호
    t = t.replace(/\d{6}\s*[-–]\s*\d{7}/g, function () { found.rrn++; return "[비공개]"; });
    // 2) 증권번호 → 표시·저장 안 함
    t = t.replace(/(증권\s*번호\s*[:：]?\s*)([A-Za-z0-9-]{4,})/g, function (m, p) { found.policyNo++; return p + "[비공개]"; });
    // 3) 접수·청구번호 → 앞 0~4자 + **** + 뒤 4자 (문자열 치환은 마스킹 토큰 그대로)
    t = t.replace(/((?:접수|청구)\s*번호\s*[:：]?\s*)([A-Za-z0-9-]{4,24})/g, function (m, p, tok) {
      found.claimNo++;
      var masked = maskClaimNoToken(tok);
      if (masked.indexOf("****") < 0 && /\*/.test(tok)) masked = tok;
      return p + masked;
    });
    // 이미 마스킹된 토큰(예: SL20****7881)도 같은 규칙으로 정리해 둔다(멱등)
    t = t.replace(/((?:접수|청구)\s*번호\s*[:：]?\s*)([A-Za-z0-9-]{2,10}\*{2,}[A-Za-z0-9]{2,6})/g, function (m, p, tok) {
      return p + maskClaimNoToken(tok);
    });
    // 5) 카드번호 4-4-4-4
    t = t.replace(/(?<!\d)\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}(?!\d)/g, function () { found.card++; return "[비공개]"; });
    // 6) 휴대폰
    t = t.replace(/(?<!\d)01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g, function () { found.phone++; return "[비공개]"; });
    // 4) 계좌번호 — 문맥(입금계좌·계좌·예금주·받는 분) 또는 연속 10~16자리 → *** + 뒷4자리
    t = t.replace(/((?:입금\s*계좌|계좌\s*번호|계좌|예금\s*주|받는\s*분|송금처|입금처)\s*[:：]?\s*)([^\n]*)/g, function (m, p, rest) {
      var changed = rest.replace(/\*{2,}[- ]?\d{2,4}|\d[\d\- ]{6,}\d/g, function (num) {
        if (/\*/.test(num)) { found.account++; return num; }
        var digits = num.replace(/\D/g, "");
        if (digits.length < 8) return num;
        if (/^(19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}$/.test(num.trim())) return num; // 날짜는 계좌가 아니다
        found.account++;
        return "***" + digits.slice(-4);
      });
      return p + changed;
    });
    t = t.replace(/(?<!\d)(?:\d{2,6}(?:[- ]\d{2,8}){1,3})(?!\d)/g, function (num) {
      var digits = num.replace(/\D/g, "");
      if (digits.length < 10) return num;
      if (/^(19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}$/.test(num.trim())) return num;
      found.account++;
      return "***" + digits.slice(-4);
    });
    t = t.replace(/(?<!\d)\d{10,16}(?!\d)/g, function (num) {
      found.account++;
      return "***" + num.slice(-4);
    });
    // 7) 성명 — 라벨 뒤 이름 또는 「○○님」 → 첫 글자 + ○○
    t = t.replace(/((?:성명|성함|이름|고객명|받는\s*분|예금주명|예금주)\s*[:：]?\s*)([가-힣]{2,4})/g, function (m, p, nm) {
      if (!isLikelyName(nm) || /[○*]/.test(nm)) return p + nm;
      found.name++;
      return p + maskName(nm);
    });
    t = t.replace(/([가-힣]{2,4})\s*(고객)?\s*님/g, function (m, nm, g) {
      if (!isLikelyName(nm)) return m;
      found.name++;
      return maskName(nm) + (g ? " 고객" : "") + "님";
    });
    return { maskedText: t, found: found };
  }

  /* ════════════════════════════════════════════════════════════
   *  날짜 · 금액 추출 헬퍼
   * ════════════════════════════════════════════════════════════ */
  function findDates(s) {
    var out = [];
    var re = /(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})|(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일|(?:^|[^\d])((?:19|20)\d{2})(\d{2})(\d{2})(?!\d)/g;
    var m;
    while ((m = re.exec(String(s || "")))) {
      var ymd;
      if (m[1]) {
        ymd = normClaimDate(m[1] + "-" + m[2] + "-" + m[3]);
      } else if (m[4]) {
        ymd = normClaimDate(m[4] + "-" + m[5] + "-" + m[6]);
      } else {
        ymd = normClaimDate(m[7] + "-" + m[8] + "-" + m[9]);
      }
      if (ymd) out.push({ ymd: ymd, index: m.index });
    }
    return out;
  }
  function diffDays(a, b) {
    if (!a || !b) return null;
    var da = Date.parse(a + "T00:00:00Z"), db = Date.parse(b + "T00:00:00Z");
    if (!Number.isFinite(da) || !Number.isFinite(db)) return null;
    return Math.round((db - da) / 86400000);
  }
  function moneyIn(text) {
    var out = [];
    var s = String(text || "");
    var re = /(\d{1,3}(?:,\d{3})+|\d{1,10})\s*원/g, m;
    while ((m = re.exec(s))) out.push({ amount: claimAmount(m[1]), index: m.index, raw: m[0] });
    var re2 = /[₩￦]\s*(\d{1,3}(?:,\d{3})+|\d{1,10})/g;
    while ((m = re2.exec(s))) out.push({ amount: claimAmount(m[1]), index: m.index, raw: m[0] });
    out.sort(function (a, b) { return a.index - b.index; });
    // 중복(같은 위치 겹침) 제거
    var dedup = [];
    for (var i = 0; i < out.length; i++) {
      if (i > 0 && out[i].index < out[i - 1].index + out[i - 1].raw.length) continue;
      dedup.push(out[i]);
    }
    return dedup;
  }

  var TOTAL_KEYS = /총\s*지급액|총\s*지급\s*금액|총\s*지급\s*보험금|지급\s*금액|지급\s*보험금|지급액|총액|합계|입금\s*금액|입금금액|지급\s*보험금액/;
  var CLAIMED_KEYS = /청구\s*금액|청구액/;
  var COV_FIELD_KEYS = /지급\s*내역|지급\s*담보|담보\s*내역|지급\s*항목|보장\s*내역|담보\s*명|담보|보험금\s*내역/;
  var COV_WORD = /의료비|실손|실비|입원일당|진단비|수술비|골절|화상|후유장해|후유장애|장해|사망|배상책임|항암|방사선|약물|이식|인공관절|중증|치료비|진단|수술|일당/;
  var REASON_KEYS = /부지급\s*사유|감액\s*사유|감액사유|지급\s*사유|안내\s*사항|안내사항|심사\s*결과|비고|사유/;
  var LABEL_LINE = /^[\s·•\-*▪■▶◆※]*([가-힣A-Za-z0-9()/\s]{1,14})\s*[:：]/;

  function cleanCovName(raw) {
    var s = String(raw == null ? "" : raw).replace(/\u00a0/g, " ").trim();
    s = s.replace(/^[\s·•\-*▪■▶◆※]+/, "");
    s = s.replace(/^(지급\s*내역|지급\s*담보|담보\s*내역|지급\s*항목|보장\s*내역|담보\s*명|담보|보험금\s*내역|청구\s*담보|지급\s*보험금액|지급\s*보험금|보험금)\s*[:：]?\s*/, "");
    s = s.replace(/(\d{1,3}(?:,\d{3})+|\d{1,10})\s*원.*$/, "");
    s = s.replace(/[₩￦]\s*\d[\d,]*.*$/, "");
    s = s.replace(/\s*[:：]\s*$/, "").trim();
    s = s.replace(/\s*\([^()]{0,24}\)\s*$/, "").trim(); // 끝 괄호 수식어 제거 — 질병통원의료비(4세대 실손) → 질병통원의료비
    s = s.replace(/[:：]\s*$/, "").trim();
    s = s.replace(/\s{2,}/g, " ");
    return s.slice(0, 30);
  }

  function isNoticeHeader(line) {
    var s = String(line || "").trim();
    if (!s) return false;
    if (/^\[[^\[\]]{2,24}\]/.test(s) && /(보험금|지급|보험)/.test(s)) return true;
    if (/^(?:■|▶|★|●)?\s*\[?[^\]]{0,20}\]?\s*.*(보험금\s*지급\s*(?:안내|완료|결과|내역)|지급\s*(?:결과|완료)\s*안내)/.test(s) && s.length <= 80) return true;
    return false;
  }

  function splitNotices(text) {
    var t = String(text == null ? "" : text).normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\r\n?/g, "\n");
    // 줄별 공백 정리(줄바꿈 구조 유지)
    t = t.split("\n").map(function (l) { return l.replace(/[ \t\u00a0]+/g, " ").trim(); }).join("\n");
    t = t.replace(/^\[Web발신\]\s*/i, "").replace(/(^|\n)\s*(?:\(광고\)|\[광고\])\s*/g, "$1");
    t = t.replace(/\n{3,}/g, "\n\n").trim();
    if (!t) return [];
    var blocks = t.split(/\n\s*\n\s*\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var out = [];
    for (var bi = 0; bi < blocks.length; bi++) {
      var lines = blocks[bi].split("\n");
      var cur = [];
      for (var li = 0; li < lines.length; li++) {
        var line = lines[li];
        var nonEmpty = cur.filter(function (x) { return x.trim(); }).length;
        if (isNoticeHeader(line) && nonEmpty >= 2) {
          out.push(cur.join("\n").trim());
          cur = [];
        }
        cur.push(line);
      }
      if (cur.join("\n").trim()) out.push(cur.join("\n").trim());
    }
    return out.filter(Boolean);
  }

  var NOTICE_SEQ = 0;
  function makeNoticeId(prefix) {
    NOTICE_SEQ++;
    return (prefix || "nt") + "_" + Date.now().toString(36) + NOTICE_SEQ.toString(36) + Math.random().toString(36).slice(2, 6);
  }

  /**
   * 알림 1건 파싱 — 입력: 원문(문자·카톡). 원문은 밖으로 나가지 않고, maskedText 만 결과에 담는다.
   * 반환: PaidNotice (v:1)
   */
  function parseOneNotice(rawBlock, opts) {
    var o = opts || {};
    var maskedInfo = maskPII(rawBlock);
    var text = maskedInfo.maskedText;
    // 먼저 [Web발신]/(광고) 정리
    text = text.replace(/^\[Web발신\]\s*/i, "").replace(/^\s*(?:\(광고\)|\[광고\])\s*/g, "").trim();
    var warnings = [];
    var linesRaw = text.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);

    var notice = {
      v: 1,
      id: makeNoticeId("nt"),
      source: o.source || "sms",
      insurer: "",
      claimNoMasked: "",
      accountTail: "",
      paidDate: null,
      treatmentDate: null,
      accidentDate: null,
      admissionDate: null,
      diagnosisDate: null,
      admitDays: null,
      diagnosisHint: "",
      kcdHint: "",
      outcome: "paid",
      totalPaid: null,
      claimedAmount: null,
      lines: [],
      reasonText: "",
      nameMasked: "",
      confidence: "medium",
      warnings: warnings,
      maskedText: text
    };

    // 보험사
    notice.insurer = detectInsurer(text) || "";

    // 접수번호 (마스킹된 토큰)
    var mClaim = /(?:접수|청구)\s*번호\s*[:：]?\s*([A-Za-z0-9*\-]{4,24})/.exec(text);
    if (mClaim) notice.claimNoMasked = mClaim[1].indexOf("****") >= 0 ? mClaim[1] : maskClaimNoToken(mClaim[1]);

    // 계좌 (은행명 + *** + 뒷4자리만)
    for (var ai = 0; ai < linesRaw.length; ai++) {
      var accRaw = linesRaw[ai];
      if (!/(?:입금\s*계좌|계좌\s*번호|계좌|예금주|받는\s*분)/.test(accRaw)) continue;
      var accLine = accRaw.replace(/^.*?(?:입금\s*계좌|계좌\s*번호|계좌|예금주|받는\s*분)\s*[:：]?\s*/, "");
      var bankM = /([가-힣]{2,8}(?:은행|증권|캐피탈|저축은행|카드|생명|화재))/.exec(accLine);
      var tailM = /\*{2,}[- ]*(\d{4})/.exec(accLine);
      if (tailM) { notice.accountTail = (bankM ? bankM[1] + " " : "") + "***" + tailM[1]; break; }
    }

    // 성명 마스킹값(○○) — 원문 이름은 저장하지 않는다
    var mName = /([가-힣]○○)/.exec(text);
    if (mName) notice.nameMasked = mName[1];

    // 상병코드 · 진단명 힌트
    var mKcd = /상병\s*코드\s*[:：]?\s*([A-Z]\d{2}(?:\.\d{1,2})?)\s*(?:\(([^)]{1,60})\))?/.exec(text);
    if (mKcd) {
      notice.kcdHint = mKcd[1];
      if (mKcd[2]) notice.diagnosisHint = normClaimText(mKcd[2], 60);
    } else {
      var mKcd2 = /\b([A-Z]\d{2}\.\d{1,2})\b/.exec(text);
      if (mKcd2) notice.kcdHint = mKcd2[1];
    }
    var mDiag = /(?:질병명|진단명)\s*[:：]?\s*([^\n/·]{2,40})/.exec(text);
    if (mDiag && !notice.diagnosisHint) notice.diagnosisHint = normClaimText(mDiag[1], 60);

    // 금액 후보 수집 + 날짜 추출 + 담보 필드 + 사유
    function dateAfterKw(s, kwRe) {
      var km = kwRe.exec(s);
      var idx = km ? km.index : -1;
      var ds = findDates(s);
      if (!ds.length) return null;
      if (idx >= 0) { for (var di = 0; di < ds.length; di++) if (ds[di].index >= idx) return ds[di].ymd; }
      return ds[0].ymd;
    }

    var totalCands = [];
    var covFieldNames = [];
    var covFieldSeen = false;
    var itemLines = [];
    var reasonParts = [];
    var inReason = false;
    var inCovList = false;

    function stripBullet(s) { return String(s || "").replace(/^[\s·•\-*▪■▶◆※]+/, "").trim(); }

    for (var i = 0; i < linesRaw.length; i++) {
      var line = linesRaw[i];
      // 헤더 줄(제목) — 금액/날짜 없음
      var lineTrim = stripBullet(line);

      // 날짜 필드 (라벨 기준 — 라벨 뒤에 나오는 첫 날짜를 그 필드의 값으로; "진단일: A / 지급일: B" 같은 한 줄도 구분)
      var TREAT_KW = /(?:진료\s*일자|진료일|진료\(입원\)일|입원\s*일자|입원일|통원일|치료일)/;
      if (TREAT_KW.test(line)) {
        var ds = findDates(line);
        var tStart = dateAfterKw(line, TREAT_KW);
        if (tStart) {
          if (/입원/.test(line) && !notice.admissionDate) notice.admissionDate = tStart;
          if (!notice.treatmentDate) notice.treatmentDate = tStart;
          if (ds.length >= 2) {
            var dd = diffDays(ds[0].ymd, ds[1].ymd);
            if (dd != null && dd >= 0) notice.admitDays = dd + 1;
          }
          var mDays = /\(\s*(\d+)\s*일\s*\)/.exec(line);
          if (mDays) notice.admitDays = Number(mDays[1]);
        }
      }
      if (/(?:사고\s*일|사고일자|재해일)/.test(line) && !notice.accidentDate) {
        var accDate = dateAfterKw(line, /(?:사고\s*일|사고일자|재해일)/);
        if (accDate) notice.accidentDate = accDate;
      }
      if (/(?:진단\s*일|진단일자|진단\s*확정일)/.test(line) && !notice.diagnosisDate) {
        var diagDate = dateAfterKw(line, /(?:진단\s*일|진단일자|진단\s*확정일)/);
        if (diagDate) notice.diagnosisDate = diagDate;
      }
      var PAID_KW = /(?:지급일|지급\s*완료일|입금일|입금일자|입금\s*완료일|지급일자)/;
      if (PAID_KW.test(line) && !notice.paidDate) {
        var paidDate = dateAfterKw(line, PAID_KW);
        if (paidDate) notice.paidDate = paidDate;
      } else if (!notice.paidDate && /(?:입금\s*(?:하였|완료|됨|되었|된)|지급\s*(?:하였|완료|됨|되었))/.test(line)) {
        var paidDate2 = dateAfterKw(line, /(?:입금\s*(?:하였|완료|됨|되었|된)|지급\s*(?:하였|완료|됨|되었))/);
        if (paidDate2) notice.paidDate = paidDate2;
      }

      // 사유 문구 수집
      if (REASON_KEYS.test(lineTrim) && /[:：]/.test(lineTrim)) {
        var afterReason = lineTrim.replace(/^.*?(?:부지급\s*사유|감액\s*사유|감액사유|지급\s*사유|안내\s*사항|안내사항|심사\s*결과|비고|사유)\s*[:：]\s*/, "").trim();
        if (afterReason) { reasonParts.push(afterReason); inReason = true; }
        continue;
      } else if (inReason) {
        if (LABEL_LINE.test(lineTrim) || isNoticeHeader(lineTrim) || /(?:접수|청구)\s*번호/.test(lineTrim) || /(?:계좌|입금\s*(?:없이|완료|되었)|종결|문의|감사|고객센터|상담|대표전화|http|www\.)/.test(lineTrim)) {
          inReason = false;
        } else if (lineTrim && !/^[\d,원₩\s]+$/.test(lineTrim) && !COV_FIELD_KEYS.test(lineTrim)) {
          reasonParts.push(lineTrim);
          continue;
        } else {
          inReason = false;
        }
      }

      // 지급내역 섹션 시작 표시
      if (/^(?:지급\s*내역|보험금\s*지급\s*내역|지급\s*항목)\s*[:：]?\s*$/.test(lineTrim)) { inCovList = true; covFieldSeen = true; continue; }
      if (inCovList && /^[\s·•\-*▪■▶◆※]/.test(line) === false && !/[:：]/.test(lineTrim)) inCovList = false;

      // 줄을 "/" 로 나눠 필드별 처리
      var segs = lineTrim.split(/\s*\/\s*/);
      for (var si = 0; si < segs.length; si++) {
        var seg = stripBullet(segs[si]);
        if (!seg) continue;
        var monies = moneyIn(seg);
        var isClaimed = CLAIMED_KEYS.test(seg);
        var isTotal = TOTAL_KEYS.test(seg) && !isClaimed;
        var isCovField = COV_FIELD_KEYS.test(seg);
        var hasCovWord = COV_WORD.test(seg);

        if (isClaimed) {
          if (monies.length) notice.claimedAmount = monies[0].amount;
          continue;
        }
        // "청구금액: 412,000원 / 지급금액: 268,700원" — 지급금액 세그먼트
        if (isTotal && !isCovField) {
          if (monies.length) {
            var amt = monies[0].amount;
            // "지급금액: 0원 (부지급)"
            totalCands.push({ amount: amt, raw: seg });
            if (!notice.totalPaid && !(amt === 0 && notice.totalPaid === 0)) notice.totalPaid = amt;
            else if (notice.totalPaid === 0 && amt !== 0) notice.totalPaid = amt;
          }
          // "지급금액: 유방암진단비 30,000,000원" 처럼 담보명이 함께 있으면 줄로도 추가
          if (hasCovWord && monies.length) {
            var nm0 = cleanCovName(seg);
            if (nm0.length >= 2) {
              if (!notice.totalPaid) notice.totalPaid = monies[0].amount;
              itemLines.push({ covRaw: nm0, amount: monies[0].amount });
            }
          }
          continue;
        }
        // 지급내역 필드/목록 줄 — 담보명 + 금액
        var segNoLabel = seg.replace(/^(?:지급\s*내역|지급\s*담보|담보\s*내역|지급\s*항목|보장\s*내역|담보\s*명|담보|보험금\s*내역)\s*[:：]?\s*/, "");
        var segHasCov = COV_WORD.test(segNoLabel);
        if ((isCovField || inCovList || /^[\-*▪■·•]/.test(segs[si])) && segHasCov) {
          if (monies.length) {
            var nm = cleanCovName(segNoLabel);
            if (nm && nm.length >= 2 && COV_WORD.test(nm)) itemLines.push({ covRaw: nm, amount: monies[0].amount });
          } else {
            // 담보명 필드에 금액이 없는 경우 (예: "담보: 상해후유장해, 상해골절진단비")
            var cn = segNoLabel.replace(/^[\s·•\-*]+/, "").trim();
            if (cn) {
              cn.split(/[,、]/).forEach(function (one) {
                var nm2 = cleanCovName(one);
                if (nm2 && nm2.length >= 2 && COV_WORD.test(nm2)) covFieldNames.push(nm2);
              });
              covFieldSeen = true;
            }
          }
          continue;
        }
        // 그 밖의 줄: 담보 키워드 + 금액이 함께 있으면 줄 내역
        if (hasCovWord && monies.length && !isNoticeHeader(seg) && !/(?:보험금|요청하신)/.test(seg)) {
          var nm3 = cleanCovName(seg);
          if (nm3 && nm3.length >= 2 && COV_WORD.test(nm3)) itemLines.push({ covRaw: nm3, amount: monies[0].amount });
        }
      }
    }

    // 담보 줄 확정
    var seenCov = {};
    for (var li2 = 0; li2 < itemLines.length; li2++) {
      var it = itemLines[li2];
      var key = claimNormKey(it.covRaw) + "|" + it.amount;
      if (seenCov[key]) continue;
      seenCov[key] = 1;
      notice.lines.push({ covRaw: it.covRaw, category: classifyClaimCategory({ coverageName: it.covRaw }), amount: it.amount });
    }
    // 금액 없는 담보명 필드 → 줄 추가 (총액이 하나이고 담보가 1개면 그 총액을 줄 금액으로)
    var uniqFieldNames = [];
    covFieldNames.forEach(function (n) { if (uniqFieldNames.indexOf(n) < 0) uniqFieldNames.push(n); });
    if (!notice.lines.length && uniqFieldNames.length) {
      if (uniqFieldNames.length === 1 && notice.totalPaid != null) {
        notice.lines.push({ covRaw: uniqFieldNames[0], category: classifyClaimCategory({ coverageName: uniqFieldNames[0] }), amount: notice.totalPaid });
      } else {
        uniqFieldNames.forEach(function (n) {
          notice.lines.push({ covRaw: n, category: classifyClaimCategory({ coverageName: n }), amount: null });
        });
      }
    } else if (uniqFieldNames.length) {
      // 줄에 없는 담보명도 남긴다(금액 미상)
      uniqFieldNames.forEach(function (n) {
        if (!notice.lines.some(function (l) { return coverageNorm(l.covRaw) === coverageNorm(n); })) {
          notice.lines.push({ covRaw: n, category: classifyClaimCategory({ coverageName: n }), amount: null });
        }
      });
    }

    // 총액 확정 — 명시 총액이 없으면 줄 금액 합으로 (줄 금액이 모두 있고 1건 이상일 때만)
    if (notice.totalPaid == null && notice.lines.length && notice.lines.every(function (l) { return l.amount != null; })) {
      notice.totalPaid = notice.lines.reduce(function (s, l) { return s + (Number(l.amount) || 0); }, 0);
    }
    notice.lines = notice.lines.slice(0, 20);

    // 중복 총액 후보 경고
    var distinctTotals = [];
    totalCands.forEach(function (c) { if (distinctTotals.indexOf(c.amount) < 0) distinctTotals.push(c.amount); });
    if (distinctTotals.length > 1) warnings.push("금액 후보가 2개라 확인이 필요해요");

    // 진료일 보정 — 입원일만 있으면 진료일 = 입원일
    if (!notice.treatmentDate && notice.admissionDate) notice.treatmentDate = notice.admissionDate;

    // 사유 문구
    notice.reasonText = normClaimText(reasonParts.join(" "), 200);

    // 결과 분류
    if ((notice.totalPaid === 0) || /부지급/.test(text)) notice.outcome = "denied";
    else if (/일부\s*지급|부분\s*지급|감액\s*지급|감액\s*사유|감액사유/.test(text)) notice.outcome = "partial";
    else notice.outcome = "paid";
    if (notice.totalPaid == null) {
      warnings.push("지급금액을 찾지 못했어요 — 직접 입력해 주세요");
    }
    if (!notice.insurer) warnings.push("보험사를 찾지 못했어요 — 직접 선택해 주세요");
    if (!notice.paidDate) warnings.push("지급일을 찾지 못했어요 — 직접 입력할 수 있어요");
    if (!notice.lines.length && notice.totalPaid != null) warnings.push("담보별 내역 없이 총액만 있어요");
    if (notice.lines.some(function (l) { return l.amount == null; })) warnings.push("담보별 금액이 일부 비어 있어요 — 확인이 필요해요");
    if (!notice.treatmentDate && !notice.accidentDate && !notice.diagnosisDate) warnings.push("진료일·사고일을 찾지 못했어요 — 직접 입력하면 매칭이 정확해져요");
    notice.warnings = warnings.slice(0, 5);

    // 신뢰도
    var hasDate = !!(notice.treatmentDate || notice.accidentDate || notice.diagnosisDate);
    if (!notice.insurer || notice.totalPaid == null) notice.confidence = "low";
    else if (!notice.lines.length || !hasDate || notice.lines.some(function (l) { return l.amount == null; })) notice.confidence = "medium";
    else notice.confidence = "high";

    // PII 발견 플래그(화면 안내용 — 값 자체는 담지 않는다)
    notice._piiFound = maskedInfo.found;
    return notice;
  }

  /** 붙여넣은 원문 → PaidNotice[] (여러 통이면 여러 건) */
  function parsePaidNotice(text, opts) {
    var blocks = splitNotices(text);
    var out = [];
    for (var i = 0; i < blocks.length; i++) {
      try {
        out.push(parseOneNotice(blocks[i], opts || {}));
      } catch (e) {
        // 파싱 실패한 블록은 조용히 버리지 않고 최소 골격으로라도 돌려준다
        out.push({
          v: 1, id: makeNoticeId("nt"), source: (opts && opts.source) || "sms", insurer: "", claimNoMasked: "", accountTail: "",
          paidDate: null, treatmentDate: null, accidentDate: null, admissionDate: null, diagnosisDate: null, admitDays: null,
          diagnosisHint: "", kcdHint: "", outcome: "paid", totalPaid: null, claimedAmount: null, lines: [], reasonText: "",
          nameMasked: "", confidence: "low", warnings: ["알림을 읽지 못했어요 — 직접 입력해 주세요"], maskedText: "", _piiFound: {}
        });
      }
    }
    return out;
  }

  /** PDF/이미지 OCR claims[] → PaidNotice[] (같은 paidDate 묶음, 없으면 파일 1개 = 1건) */
  function noticeFromClaims(claims, opts) {
    var o = opts || {};
    var list = Array.isArray(claims) ? claims.filter(Boolean) : [];
    if (!list.length) return [];
    var groups = {};
    var order = [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var pd = normClaimDate(c.paidDate);
      var gk = pd ? "pd:" + pd : "file:" + (o.fileName || "one");
      if (!groups[gk]) { groups[gk] = { paidDate: pd, claims: [] }; order.push(gk); }
      groups[gk].claims.push(c);
    }
    var out = [];
    for (var gi = 0; gi < order.length; gi++) {
      var g = groups[order[gi]];
      var first = g.claims[0];
      var lines = [];
      var total = 0;
      var treatmentDate = null, accidentDate = null, admissionDate = null, diagnosisDate = null, admitDays = null, insurer = "";
      var kcd = "", diag = "", reasonParts = [];
      for (var j = 0; j < g.claims.length; j++) {
        var cl = g.claims[j];
        var amt = claimAmount(cl.paidAmount != null ? cl.paidAmount : cl.net);
        total += amt;
        var nm = normClaimText(cl.coverageName || cl.category || "담보", 100).slice(0, 30);
        lines.push({ covRaw: nm, category: classifyClaimCategory({ coverageName: nm, category: cl.category }), amount: amt });
        if (!insurer && cl.insurer) insurer = displayInsurer(cl.insurer);
        if (!treatmentDate) treatmentDate = normClaimDate(cl.treatmentDate) || normClaimDate(cl.admissionDate);
        if (!admissionDate) admissionDate = normClaimDate(cl.admissionDate);
        if (!accidentDate) accidentDate = normClaimDate(cl.accidentDate);
        if (!diagnosisDate) diagnosisDate = normClaimDate(cl.diagnosisDate);
        if (admitDays == null && cl.admitDays != null) admitDays = Number(cl.admitDays) || 0;
        if (!kcd && cl.kcdCodes && cl.kcdCodes[0]) kcd = String(cl.kcdCodes[0]);
        if (!diag && cl.diagnosis) diag = normClaimText(cl.diagnosis, 60);
        if (cl.note && reasonParts.indexOf(normClaimText(cl.note, 120)) < 0) reasonParts.push(normClaimText(cl.note, 120));
      }
      var warnings = [];
      var n = {
        v: 1, id: makeNoticeId("nt"), source: o.source || "pdf",
        insurer: insurer, claimNoMasked: "", accountTail: "",
        paidDate: g.paidDate || null, treatmentDate: treatmentDate || null, accidentDate: accidentDate || null,
        admissionDate: admissionDate || null, diagnosisDate: diagnosisDate || null, admitDays: admitDays,
        diagnosisHint: diag, kcdHint: kcd, outcome: total === 0 ? "denied" : (lines.length ? "paid" : "paid"),
        totalPaid: total, claimedAmount: null, lines: lines.slice(0, 20),
        reasonText: normClaimText(reasonParts.join(" · "), 200), nameMasked: "",
        confidence: (insurer && (treatmentDate || accidentDate)) ? (lines.length ? "high" : "medium") : "medium",
        warnings: warnings, maskedText: ""
      };
      if (!n.paidDate) warnings.push("지급일을 확인하지 못했어요 — PDF 지급내역서에서 직접 입력할 수 있어요");
      if (!n.insurer) warnings.push("보험사를 찾지 못했어요 — 직접 선택해 주세요");
      if (!n.treatmentDate && !n.accidentDate) warnings.push("진료일을 찾지 못했어요 — 직접 입력하면 매칭이 정확해져요");
      out.push(n);
    }
    return out;
  }

  /* ════════════════════════════════════════════════════════════
   *  담보명 매칭 (coverageNorm · coverageMatch 사본 + 보완)
   * ════════════════════════════════════════════════════════════ */
  function coverageNorm(name) {
    return String(name || "").toLowerCase().replace(/^\d+\s*[.)]\s*/, "").replace(/[()\[\]{}.,·\-_/\\'"~!?:;\s]/g, "");
  }
  function bigrams(s) {
    var out = [];
    for (var i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  }
  function diceBigram(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;
    var A = bigrams(a), B = bigrams(b), map = {}, i;
    for (i = 0; i < A.length; i++) map[A[i]] = (map[A[i]] || 0) + 1;
    var inter = 0;
    for (i = 0; i < B.length; i++) { if (map[B[i]]) { inter++; map[B[i]]--; } }
    return (2 * inter) / (A.length + B.length);
  }
  function covConflict(a, b) {
    // 원인(상해/질병) 충돌 — 둘 다 표시하고 서로 다르면 다른 담보
    var hasA = function (s, k) { return s.indexOf(k) >= 0; };
    if ((hasA(a, "상해") !== hasA(b, "상해")) && (hasA(a, "질병") || hasA(b, "질병"))) return true;
    // 유사암·소액암 vs 일반암
    if ((hasA(a, "유사암") || hasA(a, "소액암")) !== (hasA(b, "유사암") || hasA(b, "소액암"))) return true;
    // 입원 vs 통원 — 둘 다 이름에 있으면 충돌, 이름에 없으면 유형(실손 의료비)으로 매칭
    if ((hasA(a, "입원") && hasA(b, "통원")) || (hasA(a, "통원") && hasA(b, "입원"))) return true;
    // N종 수술비 종별
    var as = /([1-5])\s*종/.exec(a), bs = /([1-5])\s*종/.exec(b);
    if (as && bs && as[1] !== bs[1]) return true;
    return false;
  }
  function covClassTokens(name) {
    var n = coverageNorm(name), out = [];
    var table = [["입원일당", /입원일당|장기입원|간병|일당/], ["실손", /의료비|실손|실비/], ["진단", /진단/], ["수술", /수술/], ["골절", /골절/], ["화상", /화상/], ["후유장해", /후유장해|후유장애|장해/], ["사망", /사망/], ["배상책임", /배상책임/], ["항암", /항암|방사선|약물|이식/], ["인공관절", /인공관절/], ["중증", /중증|뇌혈관|허혈성|심근경색/], ["치료비", /치료비/]];
    for (var i = 0; i < table.length; i++) if (table[i][1].test(n)) out.push(table[i][0]);
    return out;
  }
  /**
   * 담보명 유사도 — 정확 일치 1 · 안전 별칭 0.95 · 부분 포함 0.85 · 다이스 ≥0.5 · 같은 유형(실손/입원일당) 0.6 · 같은 정액 키워드 0.55
   * 원인(상해/질병)·입원/통원·N종 충돌이면 0.
   */
  function coverageMatchScore(a, b) {
    var na = coverageNorm(a), nb = coverageNorm(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (covConflict(na, nb)) return 0;
    var ca = na.replace(/일반암/g, "암").replace(/(담보|특약)$/g, "");
    var cb = nb.replace(/일반암/g, "암").replace(/(담보|특약)$/g, "");
    if (ca === cb) return 0.95;
    if (ca.length >= 2 && cb.length >= 2 && (ca.indexOf(cb) >= 0 || cb.indexOf(ca) >= 0)) return 0.85;
    var d = diceBigram(ca, cb);
    if (d >= 0.5) return d;
    var ta = covClassTokens(ca), tb = covClassTokens(cb);
    var share = ta.some(function (t) { return tb.indexOf(t) >= 0; });
    if (share) {
      var catA = classifyClaimCategory({ coverageName: a }), catB = classifyClaimCategory({ coverageName: b });
      if (catA === catB && (catA === "medical" || catA === "daily_allowance")) return 0.6;
      if (catA === catB && catA === "fixed") return 0.55;
    }
    return 0;
  }

  /* ════════════════════════════════════════════════════════════
   *  사유 키워드 → 약관 재확인 포인트 (결정론 사전)
   * ════════════════════════════════════════════════════════════ */
  var REASON_KEYWORDS = [
    { key: "exemption", label: "면책", rx: "면책(?:기간)?", point: "가입일(부활일 있으면 부활일) 기준 면책기간 경과 여부 — 경과했으면 면책 거절이 타당한지 약관 조항 확인", termsKeyword: "면책", clauseSlot: "약관 제○조 면책기간" },
    { key: "reduction", label: "감액", rx: "감액(?:지급)?|비례|보상률\\s*\\d+\\s*%", point: "감액 사유·비율이 약관 감액표(연령·기간·비급여 등)와 맞는지, 감액 후 금액 산식 확인", termsKeyword: "감액", clauseSlot: "약관 제○조 감액" },
    { key: "noncovered", label: "비급여", rx: "비급여|선별급여|상급병실|3대\\s*비급여|도수치료|영양제", point: "비급여 보상률·3대 비급여 한도(횟수·금액)·상급병실료 차액 제외 여부", termsKeyword: "비급여", clauseSlot: "약관 제○조 비급여" },
    { key: "annual_limit", label: "연간 한도", rx: "연간\\s*한도|한도\\s*초과|연\\s*\\d+\\s*회|180일|30일", point: "한도 기준(보험년도·역년·365일·최종 통원일 180일 리셋)과 직전 지급일 대조", termsKeyword: "한도", clauseSlot: "약관 제○조 한도" },
    { key: "surgery_class", label: "수술분류", rx: "수술\\s*분류|수술\\s*종류|[1-5]\\s*종|수술비\\s*차등", point: "수술분류표상 그 수술의 종별(1~5종) 확인 — 문서에 적힌 종별과 실제 수술명 대조", termsKeyword: "수술분류표", clauseSlot: "약관 별표 수술분류표" },
    { key: "kcd_mismatch", label: "상병코드", rx: "상병\\s*코드|상병명|KCD|진단명\\s*불일치", point: "지급사유 상병코드(KCD)와 청구 진단명·진단서 코드 일치 여부", termsKeyword: "상병코드", clauseSlot: "약관 제○조 보험금 지급사유" },
    { key: "docs_needed", label: "서류 미비", rx: "서류\\s*미비|추가\\s*서류|진단서|수술기록지|소견서|보완", point: "요청 서류 목록과 제출 기한(보완 안내 기간) — 제출하면 재심사 대상", termsKeyword: "청구서류", clauseSlot: "약관 제○조 청구서류" },
    { key: "burden_disclosure", label: "고지의무", rx: "고지의무|가입\\s*전\\s*발병|부담보|계약\\s*전\\s*질환", point: "계약 부담보·고지의무 위반 주장이면 고지의무 법리(중요사항·인과관계)와 계약 조건 확인", termsKeyword: "고지의무", clauseSlot: "상법 제651조 · 약관 부담보 특별약관" },
    { key: "renewal_limit", label: "갱신거절", rx: "갱신\\s*거절|누적\\s*한도|1억|1,000만", point: "이 계약 약관에 적힌 누적 갱신거절 한도 도달 여부 — 약관 원문·앱 게이지 대조", termsKeyword: "갱신거절", clauseSlot: "약관 제○조 갱신거절" },
    { key: "medical_necessity", label: "입원 필요성", rx: "입원\\s*필요성|치료\\s*필요성|과잉진료|입원\\s*부적정", point: "입원 필요성 판단 기준(의사의 의학적 소견·입원 필요성 인정 범위) — 진료기록·소견서로 다툴 포인트", termsKeyword: "입원 필요성", clauseSlot: "약관 제○조 입원의 정의" },
    { key: "deductible", label: "자기부담금", rx: "자기부담금|공제|최저공제", point: "공제액 산식(급여 본인부담·비급여·처방약제비, 병원 종별 공제)과 적용 위치", termsKeyword: "자기부담금", clauseSlot: "약관 제○조 공제액" },
    { key: "duplicate", label: "중복", rx: "중복|이중\\s*청구|타사|비례보상", point: "타사 청구와 중복·비례보상 여부", termsKeyword: "비례보상", clauseSlot: "약관 제○조 비례보상" },
    { key: "waiting_cycle", label: "지급 주기", rx: "주기|재지급|직전\\s*지급일|\\d+일\\s*경과", point: "지급 주기(회당·연 1회·직전 지급일부터 N일)와 직전 지급일 대조", termsKeyword: "지급 주기", clauseSlot: "약관 제○조 지급 횟수" }
  ];
  function matchReasons(text) {
    var s = String(text == null ? "" : text);
    if (!s.trim()) return [];
    var hits = [];
    for (var i = 0; i < REASON_KEYWORDS.length; i++) {
      var k = REASON_KEYWORDS[i];
      var re = new RegExp(k.rx, "i");
      var m = re.exec(s);
      if (m) hits.push({ key: k.key, label: k.label, point: k.point, termsKeyword: k.termsKeyword, clauseSlot: k.clauseSlot, quote: normClaimText(m[0], 60), at: m.index, order: i });
    }
    hits.sort(function (a, b) { return a.at === b.at ? a.order - b.order : a.at - b.at; });
    var out = [], seen = {};
    for (var j = 0; j < hits.length && out.length < 6; j++) {
      if (seen[hits[j].key]) continue;
      seen[hits[j].key] = 1;
      out.push({ key: hits[j].key, label: hits[j].label, point: hits[j].point, termsKeyword: hits[j].termsKeyword, clauseSlot: hits[j].clauseSlot, quote: hits[j].quote });
    }
    return out;
  }

  /* ════════════════════════════════════════════════════════════
   *  Expected (예상측) 빌더
   * ════════════════════════════════════════════════════════════ */
  function num(v) {
    var n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, ""));
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1000000000, Math.round(n)));
  }
  function isoToKstLabel(iso) {
    var s = String(iso == null ? "" : iso).trim();
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
      var t = Date.parse(s);
      if (Number.isFinite(t)) {
        var d = new Date(t + 9 * 3600 * 1000);
        return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0") + " " + String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
      }
    }
    return s;
  }
  function cleanItemForExpected(it) {
    var o = it || {};
    var name = normClaimText(o.coverageName != null ? o.coverageName : o.covRaw, 100).slice(0, 60);
    var cat = CLAIM_CATEGORIES.indexOf(o.category) >= 0 ? o.category : classifyClaimCategory({ coverageName: name });
    return { coverageName: name, category: cat, amount: num(o.amount), formula: normClaimText(o.formula || "", 120), reason: normClaimText(o.reason || "", 200) };
  }
  function finalizeExpected(e) {
    var items = (e.confirmedItems || []).filter(function (x) { return x && x.coverageName && num(x.amount) > 0; });
    e.confirmedItems = items.slice(0, 30);
    e.confirmedTotal = e.confirmedItems.reduce(function (s, x) { return s + num(x.amount); }, 0);
    e.needCheckItems = (e.needCheckItems || []).slice(0, 20);
    e.excludedCount = num(e.excludedCount);
    e.v = 1;
    return e;
  }

  /** 계산 기록(웹=net만 · 프로=net+fixedAmount[+fixedItems]) → Expected */
  function buildExpectedFromCalcRecord(rec, ctx) {
    var c = ctx || {};
    var r = rec || {};
    var policies = Array.isArray(c.policies) ? c.policies : [];
    var pid = String(r.policyId || c.defaultPolicyId || "");
    var pol = null;
    for (var i = 0; i < policies.length; i++) if (policies[i] && String(policies[i].id) === pid) { pol = policies[i]; break; }
    if (!pol && c.mode !== "web" && policies.length === 1) pol = policies[0];
    var insurer = displayInsurer(r.insurer || (pol && pol.insurer) || "");
    var title = String(r.title || r.coverageName || "진료").trim();
    var itemName = String(r.coverageName || r.title || "진료").trim();
    var items = [], need = [];
    var net = num(r.net != null ? r.net : (r.fixedAmount ? 0 : r.paidAmount));
    if (net > 0) {
      var cat = classifyClaimCategory({ coverageName: itemName, category: r.category });
      if ((r.coverageName || r.category) && r.category && r.category !== "medical" && CLAIM_CATEGORIES.indexOf(r.category) >= 0) cat = r.category;
      items.push({ coverageName: itemName, category: cat, amount: net });
    }
    var fixedAmount = num(r.fixedAmount);
    if (c.mode !== "web" && fixedAmount > 0) {
      var fitems = Array.isArray(r.fixedItems) ? r.fixedItems : null;
      if (fitems && fitems.length) {
        for (var f = 0; f < fitems.length; f++) {
          var fi = fitems[f];
          var amt = num(fi && fi.amount);
          if (amt > 0) items.push({ coverageName: String(fi.coverageName || "정액 특약"), category: classifyClaimCategory({ coverageName: fi.coverageName || "수술비" }), amount: amt, reason: fi.termsVerified === false ? "정액 추정 규칙" : "" });
        }
      } else {
        need.push({ coverageName: "정액 특약(내역 미 기록)", reason: "needs_check · 저장 당시 정액 담보별 내역이 기록되지 않아 대조에서 제외했어요 — 합계에는 실손 예상만 반영" });
      }
    }
    var termsVerified;
    if (c.mode === "web") termsVerified = !!(pol && ((pol.boundTerms && pol.boundTerms.verified) || pol.termsVerified));
    else termsVerified = r.termsVerified != null ? !!r.termsVerified : !!(pol && pol.termsVerified);
    var tdate = normClaimDate(r.treatmentDate) || normClaimDate(r.admissionDate) || null;
    var edate = normClaimDate(r.accidentDate) || null;
    var snap = r.ts || (r.createdAt ? isoToKstLabel(r.createdAt) : "");
    return finalizeExpected({
      source: "calc", sourceId: String(r.id != null ? r.id : ""),
      label: "계산 기록 · " + title + " (" + (tdate || edate || snap || "날짜 없음") + ")",
      insurer: insurer, policyId: pid, policyLabel: pol ? (pol.productName || pol.alias || "") : "",
      contractDate: (pol && (pol.contractDate || (pol.boundProfile && pol.boundProfile.contractDate))) || null,
      revivalDate: (pol && pol.revivalDate) || null,
      snapshotAt: snap, termsVerified: termsVerified,
      treatmentDate: tdate, accidentDate: edate,
      diagnosisDate: null, admissionDate: normClaimDate(r.admissionDate) || null,
      confirmedItems: items, needCheckItems: need, excludedCount: 0
    });
  }

  /** 프로 질병 지급예상(previews rows + policies) → 같은 checkedAt 스냅샷별 Expected[] */
  function buildExpectedFromPreviews(rows, ctx) {
    var c = ctx || {};
    var policies = Array.isArray(c.policies) ? c.policies : [];
    var list = Array.isArray(rows) ? rows : [];
    var bySnap = {}, order = [];
    for (var i = 0; i < list.length; i++) {
      var pv = list[i];
      if (!pv) continue;
      var key = String(pv.checkedAt || pv.createdAt || "");
      if (!bySnap[key]) { bySnap[key] = []; order.push(key); }
      bySnap[key].push(pv);
    }
    var out = [];
    for (var oi = 0; oi < order.length; oi++) {
      var snapKey = order[oi];
      var group = bySnap[snapKey];
      var confirmed = [], need = [], excluded = 0;
      var insurers = [], termsVerified = false, pid = "", tdate = null, adate = null, ddate = null;
      var disease = (group[0] && group[0].disease) || {};
      var basis = (group[0] && group[0].basis) || {};
      for (var j = 0; j < group.length; j++) {
        var r = group[j];
        var rr = r.row || {};
        var st = String(rr.status || "");
        var cat = classifyClaimCategory({ coverageName: rr.coverageName, category: rr.kind === "daily" ? "daily_allowance" : (rr.kind || "") });
        if ((st === "payable" || st === "reduced") && rr.amount != null) {
          confirmed.push({ coverageName: rr.coverageName || "담보", category: cat, amount: num(rr.amount), formula: rr.formula || "", reason: rr.reason || "" });
          if (rr.basisRef && rr.basisRef.termsVerified) termsVerified = true;
        } else if (st === "needs_terms" || st === "needs_date" || st === "needs_input" || st === "reimbursement") {
          need.push({ coverageName: rr.coverageName || "담보", reason: st + " · " + (rr.reason || (st === "reimbursement" ? "실손 — 청구 계산에서 계산" : "약관·기준일 확인 필요")) });
        } else {
          excluded++;
        }
        var ppid = String(r.policyId || "");
        if (ppid) pid = pid || ppid;
        var pol = null;
        for (var k = 0; k < policies.length; k++) if (policies[k] && String(policies[k].id) === ppid) { pol = policies[k]; break; }
        var insName = pol ? displayInsurer(pol.insurer) : "";
        if (insName && insurers.indexOf(insName) < 0) insurers.push(insName);
      }
      ddate = normClaimDate(basis.diagnosisDate);
      var adm = normClaimDate(basis.admissionDate);
      var surg = normClaimDate(basis.surgeryDate);
      tdate = ddate || adm || surg || null;
      adate = null;
      var pol0 = null;
      for (var m = 0; m < policies.length; m++) if (policies[m] && String(policies[m].id) === pid) { pol0 = policies[m]; break; }
      var dlabel = normClaimText(disease.alias || disease.name || disease.code || "", 60);
      out.push(finalizeExpected({
        source: "preview", sourceId: "pv:" + snapKey,
        label: "질병 지급예상 스냅샷 · " + (disease.code ? disease.code + " " : "") + dlabel + " (" + isoToKstLabel(snapKey) + ")",
        insurer: insurers.length === 1 ? insurers[0] : (insurers.length ? "" : ""),
        policyId: pid, policyLabel: pol0 ? (pol0.productName || "") : "",
        contractDate: (pol0 && (pol0.contractDate || (pol0.boundProfile && pol0.boundProfile.contractDate))) || null,
        revivalDate: (pol0 && pol0.revivalDate) || null,
        snapshotAt: isoToKstLabel(snapKey), termsVerified: termsVerified,
        treatmentDate: tdate, accidentDate: adate, diagnosisDate: ddate, admissionDate: adm,
        confirmedItems: confirmed, needCheckItems: need, excludedCount: excluded
      }));
    }
    return out;
  }

  /** 연관담보 미리보기 결과 → Expected */
  function buildExpectedFromRelated(res, ctx) {
    var c = ctx || {};
    var policies = Array.isArray(c.policies) ? c.policies : [];
    var r = res || {};
    var groups = r.groups || {};
    var conf = Array.isArray(groups.confirmed) ? groups.confirmed : [];
    var needRows = Array.isArray(groups.needCheck) ? groups.needCheck : [];
    var excl = Array.isArray(groups.excluded) ? groups.excluded : [];
    var items = [], need = [];
    var insurers = [], termsVerified = conf.length > 0, pid = "";
    var polById = {};
    for (var i = 0; i < policies.length; i++) if (policies[i]) polById[String(policies[i].id)] = policies[i];
    for (var j = 0; j < conf.length; j++) {
      var row = conf[j];
      var amt = num(row.amount);
      if (amt <= 0) continue;
      var cat = classifyClaimCategory({ coverageName: row.coverageName });
      items.push({ coverageName: row.coverageName || "담보", category: cat, amount: amt, formula: row.formula || "", reason: row.reason || "" });
      var pol = polById[String(row.policyId || "")] || null;
      if (pol && pol.insurer) { var ins = displayInsurer(pol.insurer); if (ins && insurers.indexOf(ins) < 0) insurers.push(ins); }
      if (row.evidence && !row.evidence.termsVerified) termsVerified = false;
      if (row.policyId) pid = pid || String(row.policyId);
    }
    for (var k = 0; k < needRows.length; k++) {
      need.push({ coverageName: needRows[k].coverageName || "담보", reason: "needs_check · " + (needRows[k].reason || "원문 확인 필요") });
    }
    var inp = r.input || {};
    var tdate = normClaimDate(inp.eventDate) || normClaimDate(inp.surgeryDate) || normClaimDate(inp.admissionDate) || null;
    var pol0 = polById[pid] || null;
    var t = r.totals || {};
    var label = "연관담보 확정(예상) · " + normClaimText((r.scenarioEmoji ? r.scenarioEmoji + " " : "") + (r.scenarioLabel || "상황"), 40) + (r.kcd && (r.kcd.alias || r.kcd.name) ? " · " + (r.kcd.alias || r.kcd.name) : "");
    return finalizeExpected({
      source: "related", sourceId: "rc:" + String(r.scenarioId || ""),
      label: label,
      insurer: insurers.length === 1 ? insurers[0] : "",
      policyId: pid, policyLabel: pol0 ? (pol0.productName || "") : (policies.length > 1 ? "증권 " + policies.length + "건(보험사 "+insurers.length+"곳)" : ""),
      contractDate: (pol0 && (pol0.contractDate || (pol0.boundProfile && pol0.boundProfile.contractDate))) || null,
      revivalDate: (pol0 && pol0.revivalDate) || null,
      snapshotAt: c.nowLabel || isoToKstLabel(new Date().toISOString()), termsVerified: termsVerified,
      treatmentDate: tdate, accidentDate: null,
      diagnosisDate: null, admissionDate: normClaimDate(inp.admissionDate) || null,
      confirmedItems: items, needCheckItems: need, excludedCount: excl.length
    });
  }

  /** 직접 입력 — { total, items:[{coverageName, category, amount}], treatmentDate, accidentDate, insurer, policyLabel, contractDate, termsVerified } */
  function buildManualExpected(input) {
    var i = input || {};
    var items = [];
    var srcItems = Array.isArray(i.items) ? i.items : [];
    for (var k = 0; k < srcItems.length; k++) {
      var it = srcItems[k] || {};
      var amt = num(it.amount);
      if (amt > 0 && it.coverageName) items.push(cleanItemForExpected({ coverageName: it.coverageName, category: it.category, amount: amt }));
    }
    var total = num(i.total);
    if (!items.length && total > 0) {
      items.push({ coverageName: normClaimText(i.coverageName || "예상 합계", 60), category: i.category || "unknown", amount: total });
    } else if (items.length && total > 0 && items.length === 1) {
      // 항목 금액이 비어 있으면 합계를 그 항목에
      if (!items[0].amount) items[0].amount = total;
    }
    return finalizeExpected({
      source: "manual", sourceId: "manual",
      label: "직접 입력" + (total ? " · 예상 " + total.toLocaleString("ko-KR") + "원" : ""),
      insurer: displayInsurer(i.insurer || ""), policyId: "", policyLabel: normClaimText(i.policyLabel || "", 80),
      contractDate: normClaimDate(i.contractDate) || null, revivalDate: null,
      snapshotAt: isoToKstLabel(new Date().toISOString()), termsVerified: !!i.termsVerified,
      treatmentDate: normClaimDate(i.treatmentDate) || null, accidentDate: normClaimDate(i.accidentDate) || null,
      diagnosisDate: normClaimDate(i.diagnosisDate) || null, admissionDate: null,
      confirmedItems: items, needCheckItems: [], excludedCount: 0
    });
  }

  /* ════════════════════════════════════════════════════════════
   *  후보 점수 · 자동 선택 (추천 기본값 #1: 날짜 ±3일·보험사 일치 우선, 가장 최근 1건)
   * ════════════════════════════════════════════════════════════ */
  function candidateScore(expected, notice, nowMs) {
    if (!expected) return -1e9;
    var score = 0;
    if (notice && notice.insurer && expected.insurer) {
      if (sameInsurer(notice.insurer, expected.insurer)) score += 100;
      else score -= 50;
    }
    var expDate = expected.treatmentDate || expected.accidentDate || expected.diagnosisDate || null;
    var notiDate = notice ? (notice.treatmentDate || notice.accidentDate || notice.diagnosisDate || null) : null;
    if (notiDate && expDate) {
      var dd = Math.abs(diffDays(expDate, notiDate));
      if (dd === 0) score += 60;
      else if (dd <= TOL_DATE_DAYS) score += 40;
      else score -= 20;
    }
    var snap = String(expected.snapshotAt || "");
    var tm = Date.parse(snap) || Date.parse(snap.replace(" ", "T") + ":00+09:00");
    if (Number.isFinite(tm) && Number.isFinite(nowMs)) score += Math.max(0, 20 - (nowMs - tm) / 86400000 / 30);
    if (expected.source === "calc") score += 4;
    if (expected.termsVerified) score += 3;
    if (expected.confirmedTotal > 0) score += 1;
    return score;
  }
  /** 후보 목록 → { pick: 최고점 후보(1건), ambiguous: 최고점 동률(보험사·날짜 동시 일치) 여부 } */
  function pickAutoCandidate(candidates, notice, nowMs) {
    var list = Array.isArray(candidates) ? candidates.filter(function (c) { return c && c.source !== "manual" && c.confirmedTotal > 0; }) : [];
    if (!list.length) return { pick: null, ambiguous: false };
    var scored = list.map(function (c) { return { c: c, s: candidateScore(c, notice, nowMs) }; });
    scored.sort(function (a, b) { return b.s - a.s; });
    var top = scored[0];
    var amb = false;
    if (scored.length >= 2) {
      var t = scored[1];
      var bothIns = notice && notice.insurer && sameInsurer(notice.insurer, top.c.insurer) && sameInsurer(notice.insurer, t.c.insurer);
      var nd = notice ? (notice.treatmentDate || notice.accidentDate || notice.diagnosisDate) : null;
      var near = function (e) { var d = e.treatmentDate || e.accidentDate || e.diagnosisDate; return !!(nd && d && Math.abs(diffDays(d, nd)) <= TOL_DATE_DAYS); };
      if (bothIns && near(top.c) && near(t.c) && Math.abs(top.s - t.s) < 10) amb = true;
    }
    return { pick: top.c, ambiguous: amb };
  }

  /* ════════════════════════════════════════════════════════════
   *  대조 엔진 reconcile(expected, notice, opts)
   * ════════════════════════════════════════════════════════════ */
  function nowKstIso() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + "T" + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + "+09:00";
  }
  function todayKstLabel() {
    return nowKstIso().slice(0, 10);
  }
  function makeResultId() {
    NOTICE_SEQ++;
    return "rc_" + Date.now().toString(36) + "_" + NOTICE_SEQ.toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function verdictLabel(verdict, numbers, reasonCode) {
    var n = numbers || {};
    if (verdict === "match") return "정상 지급(일치)";
    if (verdict === "short_paid_suspect") return "과소 지급 의심(차액 " + signedWon(n.diff) + ")";
    if (verdict === "missing_coverage_suspect") return "누락 담보 의심(미지급 " + num(n.missingCount) + "건)";
    return "확인 필요" + (reasonText(reasonCode) ? " · " + reasonText(reasonCode) : "");
  }
  function reasonText(code) {
    var map = {
      insurer_unknown: "보험사 미확인", insurer_mismatch: "다른 보험사 — 대조 대상 아님",
      date_missing: "사고·진료일 미확인", date_mismatch: "날짜가 ±" + TOL_DATE_DAYS + "일을 벗어남",
      no_confirmed_expected: "확정(예상) 담보 없음", ambiguous_expected: "예상 후보가 2건 이상 — 선택 필요",
      total_only: "총액만 있어 담보별 분리 불가", breakdown_incomplete: "담보별 내역이 불완전",
      over_paid: "예상보다 많은 금액", total_only_single: ""
    };
    return map[code] || "";
  }
  function verdictTone(verdict) {
    if (verdict === "match") return "green";
    if (verdict === "missing_coverage_suspect") return "red";
    return "amber";
  }
  function decisionLabel(d) {
    return d === "ok" ? "확인함(이상 없음)" : d === "dispute" ? "이의 제기" : d === "dismiss" ? "무시" : "미확인";
  }

  function snapshotExpectedRef(e) {
    var out = {
      source: e.source, sourceId: e.sourceId || "", label: e.label || "",
      insurer: e.insurer || "", policyId: e.policyId || "", policyLabel: e.policyLabel || "",
      contractDate: e.contractDate || null, revivalDate: e.revivalDate || null,
      snapshotAt: e.snapshotAt || "", termsVerified: !!e.termsVerified,
      treatmentDate: e.treatmentDate || null, accidentDate: e.accidentDate || null,
      confirmedTotal: num(e.confirmedTotal),
      confirmedItems: (e.confirmedItems || []).slice(0, 20).map(function (it) {
        return { coverageName: normClaimText(it.coverageName, 100), category: it.category || classifyClaimCategory({ coverageName: it.coverageName }), amount: num(it.amount) };
      }),
      needCheckItems: (e.needCheckItems || []).slice(0, 15).map(function (it) {
        return { coverageName: normClaimText(it.coverageName, 100), reason: normClaimText(it.reason, 160) };
      }),
      excludedCount: num(e.excludedCount)
    };
    return out;
  }
  function sanitizeNotice(notice, keepMaskedText) {
    var n = notice || {};
    var out = {
      v: 1, id: String(n.id || makeNoticeId("nt")).slice(0, 40), source: ["sms", "kakao", "pdf", "image", "manual"].indexOf(n.source) >= 0 ? n.source : "manual",
      insurer: normClaimText(n.insurer, 40), claimNoMasked: normClaimText(n.claimNoMasked, 40), accountTail: normClaimText(n.accountTail, 40),
      paidDate: normClaimDate(n.paidDate), treatmentDate: normClaimDate(n.treatmentDate), accidentDate: normClaimDate(n.accidentDate),
      admissionDate: normClaimDate(n.admissionDate), diagnosisDate: normClaimDate(n.diagnosisDate),
      admitDays: n.admitDays == null || n.admitDays === "" ? null : Math.max(0, Math.min(3650, Math.round(Number(n.admitDays) || 0))),
      diagnosisHint: normClaimText(n.diagnosisHint, 60), kcdHint: normClaimText(n.kcdHint, 20),
      outcome: ["paid", "denied", "partial"].indexOf(n.outcome) >= 0 ? n.outcome : "paid",
      totalPaid: n.totalPaid == null || n.totalPaid === "" ? null : num(n.totalPaid),
      claimedAmount: n.claimedAmount == null || n.claimedAmount === "" ? null : num(n.claimedAmount),
      lines: (Array.isArray(n.lines) ? n.lines : []).slice(0, 20).map(function (l) {
        return { covRaw: normClaimText(l.covRaw, 60), category: CLAIM_CATEGORIES.indexOf(l.category) >= 0 ? l.category : classifyClaimCategory({ coverageName: l.covRaw }), amount: l.amount == null || l.amount === "" ? null : num(l.amount) };
      }),
      reasonText: normClaimText(n.reasonText, 200),
      nameMasked: normClaimText(n.nameMasked, 12),
      confidence: ["high", "medium", "low"].indexOf(n.confidence) >= 0 ? n.confidence : "medium",
      warnings: (Array.isArray(n.warnings) ? n.warnings : []).slice(0, 5).map(function (w) { return normClaimText(w, 120); })
    };
    if (keepMaskedText && n.maskedText) out.maskedText = normClaimText(n.maskedText, 600);
    return out;
  }

  function approvedState(s) { return s === "payable" || s === "reduced" || s === "confirmed" || s === "confirmed_reduced"; }

  /**
   * @param {object} expected  Expected (confirmedItems/confirmedTotal/needCheckItems …)
   * @param {object} notice    PaidNotice
   * @param {object} opts      { ambiguous:boolean, userDecision, keepMaskedText, nowLabel }
   * @returns result 스키마 v1
   */
  function reconcile(expected, notice, opts) {
    var o = opts || {};
    var e = expected || {};
    var n = notice || {};
    var items = (Array.isArray(e.confirmedItems) ? e.confirmedItems : []).map(function (it) {
      return { coverageName: normClaimText(it.coverageName, 100), category: it.category || classifyClaimCategory({ coverageName: it.coverageName }), amount: num(it.amount) };
    }).filter(function (it) { return it.amount > 0; });
    var expectedTotal = items.reduce(function (s, it) { return s + it.amount; }, 0);
    var needCheckSeparated = (Array.isArray(e.needCheckItems) ? e.needCheckItems : []).map(function (it) { return { coverageName: normClaimText(it.coverageName, 100), reason: normClaimText(it.reason, 160) }; });
    var notiLines = (Array.isArray(n.lines) ? n.lines : []).map(function (l) {
      var cat = CLAIM_CATEGORIES.indexOf(l.category) >= 0 ? l.category : classifyClaimCategory({ coverageName: l.covRaw });
      return { covRaw: normClaimText(l.covRaw, 60), category: cat, amount: l.amount == null || l.amount === "" ? null : num(l.amount) };
    });
    var paidTotal = n.totalPaid == null || n.totalPaid === "" ? null : num(n.totalPaid);
    var byCat = { medical: { expected: 0, paid: 0 }, daily_allowance: { expected: 0, paid: 0 }, fixed: { expected: 0, paid: 0 }, unknown: { expected: 0, paid: 0 } };
    items.forEach(function (it) { (byCat[it.category] || byCat.unknown).expected += it.amount; });
    notiLines.forEach(function (l) { if (l.amount != null) (byCat[l.category] || byCat.unknown).paid += l.amount; });

    var result = {
      v: 1, id: makeResultId(), createdAt: nowKstIso(),
      verdict: "needs_check", reasonCode: "",
      numbers: {
        expectedTotal: expectedTotal, paidTotal: paidTotal == null ? 0 : paidTotal,
        diff: (paidTotal == null ? 0 : paidTotal) - expectedTotal,
        missingSum: 0, missingCount: 0, shortSum: 0,
        byCat: byCat, referenceOnly: false
      },
      dateAnchor: { kind: "", expectedKind: "", expected: null, paid: null, deltaDays: null },
      items: [], extraItems: [],
      needCheckSeparated: needCheckSeparated, excludedCount: num(e.excludedCount),
      reasons: [], expectedRef: snapshotExpectedRef(e),
      notice: sanitizeNotice(n, !!o.keepMaskedText),
      userDecision: ["open", "ok", "dispute", "dismiss"].indexOf(o.userDecision) >= 0 ? o.userDecision : "open"
    };
    var reasonsSrc = String(n.reasonText || "");
    if (n.maskedText) reasonsSrc += " " + String(n.maskedText);
    result.reasons = matchReasons(reasonsSrc);

    function finish(verdict, reasonCode, flags) {
      result.verdict = verdict;
      result.reasonCode = reasonCode || "";
      if (flags) {
        if (flags.referenceOnly) result.numbers.referenceOnly = true;
        if (flags.items) result.items = flags.items;
        if (flags.extraItems) result.extraItems = flags.extraItems;
        if (flags.missingSum != null) result.numbers.missingSum = flags.missingSum;
        if (flags.missingCount != null) result.numbers.missingCount = flags.missingCount;
        if (flags.shortSum != null) result.numbers.shortSum = flags.shortSum;
      }
      result.verdictText = verdictLabel(result.verdict, result.numbers, result.reasonCode);
      return result;
    }
    function baseItemsWithState(state) {
      return items.map(function (it) { return { coverageName: it.coverageName, category: it.category, expected: it.amount, paid: 0, matchLevel: "none", state: state || "unmatched" }; });
    }

    // ── 게이트 1: 보험사 ──
    var ei = canonInsurer(e.insurer), ni = canonInsurer(n.insurer);
    if (!ei || !ni) return finish("needs_check", "insurer_unknown", { items: baseItemsWithState("unknown"), referenceOnly: true });
    if (ei !== ni) return finish("needs_check", "insurer_mismatch", { items: baseItemsWithState("unknown"), referenceOnly: true });

    // ── 게이트 2: 날짜 앵커 ──
    var nDate = n.treatmentDate || n.accidentDate || n.diagnosisDate || null;
    var nKind = n.treatmentDate ? "treatmentDate" : n.accidentDate ? "accidentDate" : n.diagnosisDate ? "diagnosisDate" : "";
    var eDate = e.treatmentDate || e.accidentDate || null;
    var eKind = e.treatmentDate ? "treatmentDate" : e.accidentDate ? "accidentDate" : "";
    if (!nDate || !eDate) {
      result.dateAnchor = { kind: nKind, expectedKind: eKind, expected: eDate, paid: nDate, deltaDays: null };
      return finish("needs_check", "date_missing", { items: baseItemsWithState("date_missing"), referenceOnly: true });
    }
    var delta = diffDays(eDate, nDate);
    result.dateAnchor = { kind: nKind, expectedKind: eKind, expected: eDate, paid: nDate, deltaDays: delta };
    if (delta == null || Math.abs(delta) > TOL_DATE_DAYS) {
      return finish("needs_check", "date_mismatch", { items: baseItemsWithState("date_mismatch"), referenceOnly: true });
    }

    // ── 게이트 3: 확정(예상) 항목 유무 ──
    if (!items.length) {
      return finish("needs_check", "no_confirmed_expected", { items: [], referenceOnly: true });
    }
    // ── 게이트 4: 예상 후보 모호 ──
    if (o.ambiguous) {
      return finish("needs_check", "ambiguous_expected", { items: baseItemsWithState("needs_check"), referenceOnly: true });
    }
    // ── 게이트 5: 금액 미확인 ──
    if (paidTotal == null) {
      return finish("needs_check", "amount_missing", { items: baseItemsWithState("needs_check"), referenceOnly: true });
    }

    // ── 부지급(0원) — 예상 전액 차액 ──
    if ((n.outcome === "denied" || paidTotal === 0) && expectedTotal > 0) {
      var deniedItems = items.map(function (it) { return { coverageName: it.coverageName, category: it.category, expected: it.amount, paid: 0, matchLevel: "none", state: "short" }; });
      return finish("short_paid_suspect", "denied_zero", { items: deniedItems, missingSum: 0, missingCount: 0, shortSum: expectedTotal, extraItems: [] });
    }

    // ── 담보별 줄 매칭 ──
    var lineUsed = notiLines.map(function () { return false; });
    var pairs = [];
    for (var i = 0; i < items.length; i++) {
      for (var j = 0; j < notiLines.length; j++) {
        var ln = notiLines[j];
        if (ln.category !== items[i].category) continue;
        var sc = coverageMatchScore(items[i].coverageName, ln.covRaw);
        if (sc > 0) pairs.push({ i: i, j: j, sc: sc });
      }
    }
    pairs.sort(function (a, b) { return b.sc - a.sc || a.i - b.i || a.j - b.j; });
    var pairOf = {};
    for (var p = 0; p < pairs.length; p++) {
      var pr = pairs[p];
      if (pairOf[pr.i] != null || lineUsed[pr.j]) continue;
      pairOf[pr.i] = pr.j;
      lineUsed[pr.j] = true;
    }

    var matchedItems = [], missingSum = 0, missingCount = 0, shortSum = 0, extraItems = [];
    for (var ii = 0; ii < items.length; ii++) {
      var it = items[ii];
      var li = pairOf[ii];
      if (li == null) {
        matchedItems.push({ coverageName: it.coverageName, category: it.category, expected: it.amount, paid: 0, matchLevel: "none", state: "missing" });
        missingSum += it.amount; missingCount++;
      } else {
        var line = notiLines[li];
        if (line.amount == null) {
          matchedItems.push({ coverageName: it.coverageName, category: it.category, expected: it.amount, paid: null, matchLevel: "unknown", state: "needs_check", lineName: line.covRaw });
        } else if (line.amount > it.amount + TOL_AMOUNT) {
          matchedItems.push({ coverageName: it.coverageName, category: it.category, expected: it.amount, paid: line.amount, matchLevel: "over", state: "over", lineName: line.covRaw });
        } else if (line.amount < it.amount - TOL_AMOUNT) {
          matchedItems.push({ coverageName: it.coverageName, category: it.category, expected: it.amount, paid: line.amount, matchLevel: "short", state: "short", lineName: line.covRaw });
          shortSum += (it.amount - line.amount);
        } else {
          matchedItems.push({ coverageName: it.coverageName, category: it.category, expected: it.amount, paid: line.amount, matchLevel: "match", state: "match", lineName: line.covRaw });
        }
      }
    }
    for (var lj = 0; lj < notiLines.length; lj++) {
      if (!lineUsed[lj]) extraItems.push({ covRaw: notiLines[lj].covRaw, category: notiLines[lj].category, amount: notiLines[lj].amount });
    }

    // ── 내역 완전성 ──
    var linesSum = notiLines.reduce(function (s, l) { return s + (l.amount == null ? 0 : l.amount); }, 0);
    var allLinesHaveAmt = notiLines.length > 0 && notiLines.every(function (l) { return l.amount != null; });
    var breakdownComplete = allLinesHaveAmt && Math.abs(linesSum - paidTotal) <= TOL_AMOUNT;

    // 줄이 아예 없는 총액만 알림
    if (!notiLines.length) {
      if (items.length === 1) {
        // 1건이면 총액 비교로 판정 가능
        var one = items[0];
        var paid1 = paidTotal;
        var state1 = paid1 > one.amount + TOL_AMOUNT ? "over" : paid1 < one.amount - TOL_AMOUNT ? "short" : "match";
        var items1 = [{ coverageName: one.coverageName, category: one.category, expected: one.amount, paid: paid1, matchLevel: state1 === "match" ? "match" : state1, state: state1 }];
        if (state1 === "over") return finish("needs_check", "over_paid", { items: items1, referenceOnly: false });
        if (state1 === "short") return finish("short_paid_suspect", "single_total", { items: items1, shortSum: one.amount - paid1, missingSum: 0, missingCount: 0 });
        return finish("match", "", { items: items1, missingSum: 0, missingCount: 0, shortSum: 0 });
      }
      // 2건 이상 + 총액만 → 확인 필요(total_only) · 참고 숫자만
      var refItems = items.map(function (it) { return { coverageName: it.coverageName, category: it.category, expected: it.amount, paid: null, matchLevel: "unknown", state: "needs_check" }; });
      return finish("needs_check", "total_only", { items: refItems, referenceOnly: true, missingSum: 0, missingCount: 0, shortSum: 0 });
    }

    // 내역이 불완전(금액 빠진 줄 또는 줄 합 ≠ 총액) → 판정 대신 확인 필요
    if (!breakdownComplete) {
      return finish("needs_check", "breakdown_incomplete", { items: matchedItems, extraItems: extraItems, referenceOnly: true, missingSum: 0, missingCount: 0, shortSum: 0 });
    }

    // ── 판정(우선순위) ──
    if (missingCount >= 1) {
      return finish("missing_coverage_suspect", "", { items: matchedItems, extraItems: extraItems, missingSum: missingSum, missingCount: missingCount, shortSum: shortSum });
    }
    if (shortSum > 0 || paidTotal < expectedTotal - TOL_AMOUNT) {
      return finish("short_paid_suspect", "", { items: matchedItems, extraItems: extraItems, missingSum: 0, missingCount: 0, shortSum: shortSum || Math.max(0, expectedTotal - paidTotal) });
    }
    if (paidTotal > expectedTotal + TOL_AMOUNT) {
      return finish("needs_check", "over_paid", { items: matchedItems, extraItems: extraItems, missingSum: 0, missingCount: 0, shortSum: 0 });
    }
    if (Math.abs(paidTotal - expectedTotal) <= TOL_AMOUNT) {
      return finish("match", "", { items: matchedItems, extraItems: extraItems, missingSum: 0, missingCount: 0, shortSum: 0 });
    }
    return finish("needs_check", "breakdown_incomplete", { items: matchedItems, extraItems: extraItems, referenceOnly: true, missingSum: 0, missingCount: 0, shortSum: 0 });
  }

  function won(n) { return Math.round(Number(n) || 0).toLocaleString("ko-KR") + "원"; }
  /** 차액 부호 표기 — 기준: 차액 = 실지급 − 예상. -6400 -> "−6,400원", 2000 -> "+2,000원", 0 -> "0원" */
  function signedWon(n) {
    var v = Math.round(Number(n) || 0);
    if (!v) return "0원";
    return (v > 0 ? "+" : "−") + Math.abs(v).toLocaleString("ko-KR") + "원";
  }
  function sanitizeResultForSave(result, opts) {
    var o = opts || {};
    var r = result || {};
    var out = JSON.parse(JSON.stringify(r));
    delete out.verdictText;
    if (out.notice) {
      var keep = !!o.keepMaskedText;
      out.notice = sanitizeNotice(out.notice, keep);
      delete out.notice.maskedText;
      if (keep && r.notice && r.notice.maskedText) out.notice.maskedText = normClaimText(r.notice.maskedText, 600);
    }
    return out;
  }

  var USER_DECISIONS = [
    { id: "open", label: "미확인" },
    { id: "ok", label: "확인함(이상 없음)" },
    { id: "dispute", label: "이의 제기" },
    { id: "dismiss", label: "무시" }
  ];

  return {
    VERSION: VERSION,
    TOL_DATE_DAYS: TOL_DATE_DAYS, TOL_AMOUNT: TOL_AMOUNT,
    STORE_LIMIT_WEB: STORE_LIMIT_WEB, STORE_LIMIT_PRO_PER_CLIENT: STORE_LIMIT_PRO_PER_CLIENT,
    CLAIM_CATEGORIES: CLAIM_CATEGORIES, USER_DECISIONS: USER_DECISIONS,
    normClaimText: normClaimText, claimNormKey: claimNormKey, normClaimDate: normClaimDate, claimAmount: claimAmount, classifyClaimCategory: classifyClaimCategory,
    categoryLabel: categoryLabel,
    INSURERS: INSURERS, canonInsurer: canonInsurer, displayInsurer: displayInsurer, sameInsurer: sameInsurer, detectInsurer: detectInsurer,
    maskName: maskName, maskClaimNoToken: maskClaimNoToken, maskPII: maskPII,
    splitNotices: splitNotices, parsePaidNotice: parsePaidNotice, parseOneNotice: parseOneNotice, noticeFromClaims: noticeFromClaims,
    coverageNorm: coverageNorm, coverageMatchScore: coverageMatchScore,
    REASON_KEYWORDS: REASON_KEYWORDS, matchReasons: matchReasons,
    buildExpectedFromCalcRecord: buildExpectedFromCalcRecord, buildExpectedFromPreviews: buildExpectedFromPreviews,
    buildExpectedFromRelated: buildExpectedFromRelated, buildManualExpected: buildManualExpected,
    candidateScore: candidateScore, pickAutoCandidate: pickAutoCandidate,
    reconcile: reconcile, verdictLabel: verdictLabel, verdictTone: verdictTone, reasonText: reasonText, decisionLabel: decisionLabel,
    sanitizeNotice: sanitizeNotice, sanitizeResultForSave: sanitizeResultForSave,
    snapshotExpectedRef: snapshotExpectedRef, isoToKstLabel: isoToKstLabel, nowKstIso: nowKstIso, todayKstLabel: todayKstLabel,
    diffDays: diffDays
  };
})();

export default CGReconcile;
