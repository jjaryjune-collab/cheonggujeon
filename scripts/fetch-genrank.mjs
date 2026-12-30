#!/usr/bin/env node
/**
 * GenRank.com 보험 카테고리 주간 스냅샷 갱신 스크립트.
 *
 * - API 키는 process.env.GENRANK_API_KEY 에서만 읽는다. 저장소·코드·로그에 값을 찍지 않는다.
 * - 페이지 방문 때는 이 스크립트를 쓰지 않는다. 주 1회 배치(월요일 06:00 KST)에서만 실행한다.
 * - GenRank 주간 측정일은 일요일(KST)이고 일요일에는 분·일 한도가 기본 값(10/100)으로 내려가므로
 *   일요일 실행을 막는다(--force 로만 우회).
 * - 응답 필드 매핑은 API 문서(docs.md) 기준이며, 실제 키로 첫 호출한 뒤 확정이 필요할 수 있다.
 *
 * 사용:
 *   node scripts/fetch-genrank.mjs              # 주간 갱신 (KST 월요일만, 아니면 종료)
 *   node scripts/fetch-genrank.mjs --check      # /runs 만 확인
 *   node scripts/fetch-genrank.mjs --force      # 요일 확인 건너뛰기(수동 갱신)
 *   node scripts/fetch-genrank.mjs --validate   # 저장된 스냅샷 스키마 검증만
 *   node scripts/fetch-genrank.mjs --validate path/to/snapshot.json
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SNAPSHOT_PATH = path.join(ROOT, "src", "data", "genrank_snapshot.json");
const ARCHIVE_DIR = path.join(ROOT, "src", "data", "genrank_archive");

const API_BASE = "https://www.genrank.com/api/v2";
const CATEGORY_KEY = "services-financial-insurance";
const FOCUS_QUESTION = "financial-insurance-best-general-3";
const SAMPLE_BRANDS = ["KB손보", "현대해상", "삼성화재"];
const REQUEST_INTERVAL_MS = 2000;
const MAX_RETRIES = 1;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const kstWeekday = () =>
  new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", weekday: "long" }).format(new Date());

function log(...args) {
  console.log("[fetch-genrank]", ...args);
}

// ---------------------------------------------------------------------------
// 스키마 검증 (저장된/새 스냅샷 모두 이 함수로 확인한다)
// ---------------------------------------------------------------------------

export function validateSnapshot(data) {
  const errors = [];
  const need = (cond, message) => {
    if (!cond) errors.push(message);
  };
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const isStr = (v) => typeof v === "string" && v.length > 0;
  const isSunday = (dateText) => {
    const d = new Date(`${dateText}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.getUTCDay() === 0;
  };

  if (!data || typeof data !== "object") {
    return { ok: false, errors: ["스냅샷이 객체가 아닙니다."] };
  }
  const meta = data.meta ?? {};
  need(meta.source === "GenRank.com", "meta.source 는 'GenRank.com' 이어야 합니다.");
  need(/^\d{4}-\d{2}$/.test(meta.week ?? ""), "meta.week 는 YYYY-WW 형식이어야 합니다.");
  need(/^\d{4}-\d{2}-\d{2}$/.test(meta.weekStart ?? ""), "meta.weekStart 는 YYYY-MM-DD 여야 합니다.");
  need(isSunday(meta.weekStart ?? ""), "meta.weekStart 는 일요일이어야 합니다(GenRank 주 시작).");
  need(isStr(meta.methodologyVersion), "meta.methodologyVersion 이 없습니다.");
  need(meta.language === "ko", "meta.language 는 'ko' 여야 합니다.");
  need(typeof meta.isMock === "boolean", "meta.isMock 이 boolean 이 아닙니다.");

  const category = data.category ?? {};
  need(category.key === CATEGORY_KEY, `category.key 는 '${CATEGORY_KEY}' 여야 합니다.`);
  need(isNum(category.brandCount), "category.brandCount 가 숫자가 아닙니다.");
  need(isNum(category.questionCount), "category.questionCount 가 숫자가 아닙니다.");
  need(isStr(category.url) && category.url.startsWith("https://www.genrank.com/"), "category.url 이 GenRank.com 주소가 아닙니다.");

  need(Array.isArray(data.rankings) && data.rankings.length > 0, "rankings 가 비어 있습니다.");
  if (Array.isArray(data.rankings)) {
    const slugs = new Set();
    for (const row of data.rankings) {
      need(isStr(row.slug) && isStr(row.name), "rankings 행에 slug/name 이 없습니다.");
      need(isNum(row.rank) && isNum(row.score), `rankings 행(${row.name ?? "?"})에 rank/score 가 없습니다.`);
      need(!slugs.has(row.slug), `rankings slug 중복: ${row.slug}`);
      slugs.add(row.slug);
    }
  }

  need(Array.isArray(data.questions) && data.questions.length > 0, "questions 가 비어 있습니다.");
  if (Array.isArray(data.questions)) {
    need(data.questions.length === category.questionCount, "questions 개수와 category.questionCount 가 다릅니다.");
    for (const q of data.questions) {
      need(isStr(q.slug) && isStr(q.text), "question 에 slug/text 가 없습니다.");
      need(Array.isArray(q.top3) && q.top3.length === 3, `question(${q.slug}) top3 가 3개가 아닙니다.`);
    }
  }

  const focus = data.focusQuestion ?? {};
  need(isStr(focus.slug) && isStr(focus.text), "focusQuestion 에 slug/text 가 없습니다.");
  need(Array.isArray(focus.rankings) && focus.rankings.length > 0, "focusQuestion.rankings 가 비어 있습니다.");
  if (Array.isArray(focus.rankings)) {
    for (const row of focus.rankings) {
      need(isNum(row.rank) && isNum(row.score) && isStr(row.name), "focusQuestion.rankings 행에 rank/score/name 이 없습니다.");
    }
  }
  const citations = focus.citations ?? {};
  need(Array.isArray(citations.domains), "focusQuestion.citations.domains 가 배열이 아닙니다.");
  need(isNum(citations.totalDomains) && isNum(citations.shownDomains) && isNum(citations.otherCount), "citations 수치 필드가 없습니다.");
  if (Array.isArray(citations.domains)) {
    need(citations.totalDomains >= citations.domains.length, "citations.totalDomains 가 표시 도메인 수보다 작습니다.");
    for (const domain of citations.domains) {
      need(isStr(domain.domain) && isStr(domain.type), "citations 도메인에 domain/type 이 없습니다.");
    }
  }

  need(data.models && Array.isArray(data.models) && data.models.length > 0, "models 가 비어 있습니다.");
  need(data.brands && typeof data.brands === "object" && Object.keys(data.brands).length > 0, "brands 가 비어 있습니다.");
  if (data.brands) {
    for (const brand of Object.values(data.brands)) {
      need(isStr(brand.slug) && isStr(brand.name), "brands 행에 slug/name 이 없습니다.");
      need(Array.isArray(brand.questionRanks), `brand(${brand.slug}) questionRanks 가 배열이 아닙니다.`);
    }
  }
  need(data.sourceUrls?.category?.startsWith("https://www.genrank.com/"), "sourceUrls.category 가 없습니다.");
  need(data.sourceUrls?.terms?.includes("genrank.com"), "sourceUrls.terms 가 없습니다.");

  return { ok: errors.length === 0, errors };
}

async function runValidate(args) {
  const target = args[0] ?? SNAPSHOT_PATH;
  const raw = await readFile(target, "utf8");
  const data = JSON.parse(raw);
  const result = validateSnapshot(data);
  if (result.ok) {
    log(`스냅샷 검증 통과: ${path.relative(ROOT, target)} (${data.meta.week}주, ${data.meta.weekStart}, 질문 ${data.questions.length}개, 브랜드 ${Object.keys(data.brands).length}개)`);
    return 0;
  }
  console.error("[fetch-genrank] 스냅샷 검증 실패:");
  for (const message of result.errors) console.error(" -", message);
  return 1;
}

// ---------------------------------------------------------------------------
// API 호출 (키 값은 절대 로그로 찍지 않는다)
// ---------------------------------------------------------------------------

function requireKey() {
  // 로컬 실행 편의: 환경변수가 없으면 .env.local(gitignore 대상)에서 GENRANK_API_KEY 만 읽는다. 값은 출력하지 않는다.
  if (!process.env.GENRANK_API_KEY) {
    try {
      const envText = readFileSync(path.join(ROOT, ".env.local"), "utf8");
      for (const line of envText.split(/\r?\n/)) {
        const match = line.match(/^\s*(?:export\s+)?GENRANK_API_KEY\s*=\s*(.+?)\s*$/);
        if (match) {
          process.env.GENRANK_API_KEY = match[1].replace(/^['"]|['"]$/g, "");
          break;
        }
      }
    } catch {
      // .env.local 이 없으면 아래에서 환경변수 누락으로 안내한다.
    }
  }
  const key = process.env.GENRANK_API_KEY;
  if (!key || !key.startsWith("grk_")) {
    console.error(
      "[fetch-genrank] GENRANK_API_KEY 환경변수가 없거나 형식이 올바르지 않습니다. .env.local(로컬) 또는 GitHub Actions Secret 에 설정하세요.",
    );
    return null;
  }
  return key;
}

async function apiGet(key, pathname, { retries = MAX_RETRIES } = {}) {
  const url = `${API_BASE}${pathname}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      "User-Agent": "cheonggujeon-snapshot/1.0 (https://www.genrank.com/ko-kr/contest)",
    },
    cache: "no-store",
  });

  if (response.status === 304) return null;

  if (response.status === 429 || response.status === 503) {
    const retryAfter = Number(response.headers.get("retry-after") ?? "5");
    const waitSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 5;
    if (retries > 0) {
      log(`${pathname} → ${response.status}. Retry-After ${waitSeconds}초 대기 후 1회 재시도`);
      await sleep(waitSeconds * 1000);
      return apiGet(key, pathname, { retries: retries - 1 });
    }
    throw new Error(`${pathname} → ${response.status} (재시도 후에도 실패)`);
  }

  if (!response.ok) {
    // 상태 코드만 남긴다(키·응답 본문의 민감값 없음).
    throw new Error(`${pathname} → HTTP ${response.status}`);
  }
  return response.json();
}

// ---------------------------------------------------------------------------
// 응답 → 앱 스냅샷 매핑 (docs.md 기준, 실호출 후 필드 확정 필요)
// ---------------------------------------------------------------------------

const QUESTION_TYPE_LABELS = {
  public: "공공기관",
  portal: "포털·블로그",
  media: "언론",
  comparison: "비교·정보 블로그",
  community: "커뮤니티",
  reference: "참고·지수",
  social: "소셜",
  directory: "디렉터리",
  shopping: "쇼핑",
  other: "기타",
};

const slugify = (name) =>
  String(name)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");

const brandUrl = (slug) => `https://www.genrank.com/ko-kr/e/${encodeURIComponent(slug)}`;

function weekLabelFromStart(weekStart) {
  // GenRank 주는 일요일 시작. 2026-12-27 → 2026-53 (연도 내 주차 근사: 12월 마지막 일요일 주를 53으로 표기)
  const d = new Date(`${weekStart}T00:00:00Z`);
  const year = d.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const dayOfYear = Math.floor((d - jan1) / 86400000) + 1;
  const week = Math.ceil((dayOfYear + new Date(Date.UTC(year, 0, 1)).getUTCDay()) / 7);
  return `${year}-${String(Math.min(week, 53)).padStart(2, "0")}`;
}

function mapCitations(citationsResponse, totalDomainsHint) {
  const domainsRaw = citationsResponse?.domains ?? citationsResponse?.citations ?? [];
  const domains = domainsRaw
    .filter((row) => row && row.domain)
    .slice(0, 12)
    .map((row) => ({
      domain: row.domain,
      type: QUESTION_TYPE_LABELS[row.type] ? row.type : "other",
      modelCount: Number(row.responses ?? row.model_count ?? (Array.isArray(row.by_model) ? row.by_model.length : 0)) || 0,
      models: Array.isArray(row.by_model)
        ? row.by_model.map((m) => m.model_name ?? m.name ?? m.model_id ?? String(m)).slice(0, 6)
        : [],
      note: null,
    }));
  const total = Number(totalDomainsHint ?? citationsResponse?.total_domains ?? citationsResponse?.meta?.total ?? domainsRaw.length) || domainsRaw.length;
  const shown = domains.length;
  return {
    classification: "cheonggujeon",
    classificationNote: "출처 유형은 청구전이 도메인 이름을 보고 붙인 분류이며 GenRank.com 공식 분류가 아닙니다.",
    totalDomains: Math.max(total, shown),
    shownDomains: shown,
    otherCount: Math.max(0, Math.max(total, shown) - shown),
    typeLabels: QUESTION_TYPE_LABELS,
    domains,
  };
}

function buildSnapshot({ runsResponse, categoryResponse, rankingsResponse, questionsResponse, focusResponse, citationsResponse, modelsResponse, methodologyResponse, entityOverviews }) {
  const latestRun = (runsResponse?.runs ?? []).find((run) => run.status === "completed");
  if (!latestRun) throw new Error("/runs 에서 완료된 측정 주를 찾지 못했습니다.");
  const weekStart = latestRun.week_start;
  const week = weekLabelFromStart(weekStart);

  const rankingsRaw = rankingsResponse?.rankings ?? rankingsResponse?.items ?? [];
  const rankings = rankingsRaw
    .slice()
    .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999))
    .slice(0, 12)
    .map((row) => ({
      slug: row.slug ?? slugify(row.name),
      name: row.name,
      rank: row.rank,
      score: row.score,
      trend: Array.isArray(row.trend) ? row.trend.map((t) => (typeof t === "number" ? t : t.rank)) : row.previous_rank ? [row.previous_rank, row.rank] : null,
    }));

  const questionsRaw = questionsResponse?.questions ?? [];
  const focus = focusResponse ?? {};
  const focusRankingsRaw = focus.rankings ?? focus.results ?? focus.brands ?? [];
  const focusRankings = focusRankingsRaw
    .slice()
    .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999))
    .slice(0, 10)
    .map((row) => ({
      slug: row.slug ?? slugify(row.name),
      name: row.name,
      rank: row.rank,
      mentionedAnswers: row.mentioned_answers ?? row.mentions ?? row.mention_count ?? 0,
      answers: row.answers ?? row.total_answers ?? focus.answers ?? 24,
      score: row.score,
      margin: row.margin ?? row.confidence ?? 0,
    }));

  const questions = questionsRaw.map((q) => ({
    slug: q.slug,
    text: q.text ?? q.question ?? q.name,
    questionScore: q.score ?? q.question_score ?? q.rank ?? 0,
    brandCount: q.brand_count ?? q.brands ?? q.entity_count ?? 0,
    top3: (q.top3 ?? q.top_brands ?? q.top_entities ?? []).slice(0, 3).map((b) => (typeof b === "string" ? b : b.name)),
    hasDetail: q.slug === FOCUS_QUESTION,
  }));

  const models = (modelsResponse?.models ?? []).map((m) => ({
    id: m.id ?? m.model_id,
    name: m.name ?? m.display_name ?? m.model_id,
    weight: Math.round((m.weight ?? 0) <= 1 ? (m.weight ?? 0) * 100 : (m.weight ?? 0)),
    modelLabel: m.version_label ?? m.model_version ?? null,
  }));

  const brands = {};
  for (const overview of entityOverviews) {
    if (!overview) continue;
    const entity = overview.entity ?? overview.brand ?? overview;
    const slug = entity.slug ?? slugify(entity.name);
    const catRow = (overview.categories ?? []).find((c) => c.key === CATEGORY_KEY || c.slug === CATEGORY_KEY);
    brands[slug] = {
      slug,
      name: entity.name,
      brandUrl: brandUrl(slug),
      categoryRank: catRow?.rank ?? null,
      categoryTotal: catRow?.total ?? categoryResponse?.brand_count ?? 76,
      categoryScore: catRow?.score ?? null,
      categoryTrend: Array.isArray(overview.trend) ? overview.trend.slice(-4).map((t) => t.rank) : null,
      questionRanks: (overview.questions ?? []).map((q) => ({
        slug: q.slug,
        rank: q.rank,
        score: q.score ?? null,
        mentionedAnswers: q.mentioned_answers ?? q.mentions ?? null,
        answers: q.answers ?? null,
      })),
      modelRanksInFocus: null,
      citedSources: Array.isArray(overview.sources)
        ? overview.sources.slice(0, 10).map((s) => ({ domain: s.domain, type: s.type && QUESTION_TYPE_LABELS[s.type] ? s.type : "other", count: s.count ?? s.responses ?? 0 }))
        : null,
      citedSourcesNote: Array.isArray(overview.sources) ? "GenRank 브랜드 프로필의 인용 출처 표 기준 상위 10곳." : null,
    };
  }

  const methodologyVersion = methodologyResponse?.current?.version ?? categoryResponse?.rollup?.methodology_version ?? "unknown";

  return {
    meta: {
      source: "GenRank.com",
      week,
      weekStart,
      methodologyVersion: String(methodologyVersion),
      language: "ko",
      fetchedAt: new Date().toISOString(),
      snapshotKind: "api-v2-snapshot",
      isMock: false,
      isStale: false,
      notice: "GenRank API v2 응답에서 scripts/fetch-genrank.mjs 가 생성한 주간 스냅샷입니다. 출처: GenRank.com",
    },
    category: {
      key: CATEGORY_KEY,
      name: categoryResponse?.name ?? "보험",
      brandCount: categoryResponse?.brand_count ?? rankingsResponse?.meta?.total ?? 76,
      questionCount: questions.length,
      panelModels: models.length || 6,
      url: `https://www.genrank.com/ko-kr/c/${CATEGORY_KEY}`,
      weekUrl: `https://www.genrank.com/ko-kr/w/${week}/c/${CATEGORY_KEY}`,
    },
    weeks: [week],
    rankings,
    questions,
    focusQuestion: {
      slug: FOCUS_QUESTION,
      text: questions.find((q) => q.slug === FOCUS_QUESTION)?.text ?? focus.text ?? "보험금 청구 빠르고 잘 주는 보험사 어디야?",
      questionScore: questions.find((q) => q.slug === FOCUS_QUESTION)?.questionScore ?? focus.question_score ?? 0,
      brandCount: questions.find((q) => q.slug === FOCUS_QUESTION)?.brandCount ?? focus.brand_count ?? 0,
      answers: focusResponsesAnswerCount(focus),
      url: `https://www.genrank.com/ko-kr/q/${FOCUS_QUESTION}`,
      rankings: focusRankings,
      questionTrends: {},
      citations: mapCitations(citationsResponse, focus.citation_total ?? focus.total_citations),
    },
    models,
    brands,
    sourceUrls: {
      category: `https://www.genrank.com/ko-kr/c/${CATEGORY_KEY}`,
      weekCategory: `https://www.genrank.com/ko-kr/w/${week}/c/${CATEGORY_KEY}`,
      methodology: "https://www.genrank.com/methodology",
      terms: "https://www.genrank.com/terms#data-license",
      contest: "https://www.genrank.com/ko-kr/contest",
      questionBase: "https://www.genrank.com/ko-kr/q/",
      brandBase: "https://www.genrank.com/ko-kr/e/",
    },
  };
}

function focusResponsesAnswerCount(focus) {
  if (typeof focus.answers === "number") return focus.answers;
  if (Array.isArray(focus.responses)) return focus.responses.length;
  if (Array.isArray(focus.results)) return focus.results.length;
  return 24;
}

async function fetchAll(key) {
  const calls = [
    ["/runs?language=ko&weeks=2"],
    [`/categories/${CATEGORY_KEY}?language=ko`],
    [`/categories/${CATEGORY_KEY}/rankings?language=ko&limit=100`],
    [`/categories/${CATEGORY_KEY}/questions?language=ko`],
    [`/questions/${FOCUS_QUESTION}/results?language=ko`],
    [`/categories/${CATEGORY_KEY}/citations?language=ko`],
    ["/models?language=ko"],
    ["/methodology?language=ko"],
  ];
  const results = [];
  for (const [pathname] of calls) {
    log(`GET ${pathname}`);
    results.push(await apiGet(key, pathname));
    await sleep(REQUEST_INTERVAL_MS);
  }
  const [runsResponse, categoryResponse, rankingsResponse, questionsResponse, focusResponse, citationsResponse, modelsResponse, methodologyResponse] = results;

  const entityOverviews = [];
  for (const name of SAMPLE_BRANDS) {
    const searchPath = `/entities/search?q=${encodeURIComponent(name)}&language=ko`;
    log(`GET ${searchPath}`);
    const search = await apiGet(key, searchPath);
    await sleep(REQUEST_INTERVAL_MS);
    const hit = (search?.entities ?? search?.results ?? [])[0];
    const id = hit?.id ?? hit?.entity_id;
    if (!id) continue;
    const overviewPath = `/entities/${encodeURIComponent(id)}/overview?language=ko`;
    log(`GET ${overviewPath}`);
    entityOverviews.push(await apiGet(key, overviewPath));
    await sleep(REQUEST_INTERVAL_MS);
  }

  return { runsResponse, categoryResponse, rankingsResponse, questionsResponse, focusResponse, citationsResponse, modelsResponse, methodologyResponse, entityOverviews };
}

async function main() {
  const args = process.argv.slice(2);

  if (args[0] === "--validate") {
    return runValidate(args.slice(1));
  }

  const force = args.includes("--force");
  const checkOnly = args.includes("--check");
  const todayKst = kstWeekday();
  if (todayKst === "Sunday" && !force) {
    log("KST 일요일은 GenRank 주간 측정일이라 분·일 API 한도가 기본 값(10/100)으로 내려갑니다. 오늘은 실행하지 않습니다.");
    return 0;
  }
  if (todayKst !== "Monday" && !force) {
    log(`KST 오늘이 ${todayKst} 이라 정기 갱신(월요일)이 아닙니다. 스킵합니다. (수동 실행은 --force)`);
    return 0;
  }

  const key = requireKey();
  if (!key) return 1;

  const current = JSON.parse(await readFile(SNAPSHOT_PATH, "utf8").catch(() => "null"));

  log("GET /runs?language=ko&weeks=2");
  const runsResponse = await apiGet(key, "/runs?language=ko&weeks=2");
  const latestRun = (runsResponse?.runs ?? []).find((run) => run.status === "completed");
  if (!latestRun) {
    console.error("[fetch-genrank] 완료된 측정 주가 없습니다.");
    return 1;
  }
  log(`최신 완료 측정 주: ${latestRun.week_start}`);
  if (current?.meta?.weekStart === latestRun.week_start && !force) {
    log(`저장된 스냅샷이 이미 최신 주(${latestRun.week_start})입니다. 변경 없음.`);
    return 0;
  }
  if (checkOnly) {
    log(`새 측정 주가 있습니다: ${current?.meta?.weekStart ?? "없음"} → ${latestRun.week_start}`);
    return 0;
  }

  // 나머지 엔드포인트는 순차 호출한다(동시 호출 금지, 30/분 한도 여유).
  log("새 측정 주를 수집합니다 (순차 호출, 2초 간격).");
  const data = await fetchAll(key);
  const next = buildSnapshot(data);

  const validation = validateSnapshot(next);
  if (!validation.ok) {
    console.error("[fetch-genrank] 새 스냅샷이 스키마 검증을 통과하지 못해 기존 스냅샷을 유지합니다:");
    for (const message of validation.errors) console.error(" -", message);
    return 1;
  }

  await mkdir(ARCHIVE_DIR, { recursive: true });
  const archivePath = path.join(ARCHIVE_DIR, `insurance-${next.meta.week}.json`);
  await writeFile(archivePath, JSON.stringify(next, null, 2) + "\n", "utf8");
  await writeFile(SNAPSHOT_PATH, JSON.stringify(next, null, 2) + "\n", "utf8");
  log(`스냅샷 갱신 완료: ${next.meta.week} (${next.meta.weekStart}) → src/data/genrank_snapshot.json, 보관: src/data/genrank_archive/insurance-${next.meta.week}.json`);
  return 0;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code ?? 0;
    })
    .catch((error) => {
      // 키 값은 오류 메시지에 포함하지 않는다.
      console.error("[fetch-genrank] 실패:", error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
