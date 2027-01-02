# 청구전

**병원 가기 전엔 예상 수령액, 청구한 뒤엔 실제 지급액을 대조합니다.**

청구전은 가상 샘플 증권·영수증·지급내역서로 "청구 전 예상 수령액 → 청구 후 항목별 지급 대조 → 보장 빈틈"을 한 화면에서 확인하고, 그 옆에 [GenRank.com](https://www.genrank.com/ko-kr/c/services-financial-insurance) 보험 지수(2026-53주)와 그 추천이 인용한 출처 구성을 나란히 놓는 공개 웹앱입니다.

> 가상 샘플 데이터만 사용합니다. 실제 보험금 계산·보험사 추천·가입 권유가 아닙니다.
> GenRank.com 순위는 AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다.
> 출처: GenRank.com · 측정 주 2026-53주 (2026-12-27 측정, 방법론 v7.3)

---

## 1. 무엇을 하는 앱인가

| 단계 | 주소 | 하는 일 |
|---|---|---|
| 첫 화면 | `/` | 한 줄 가치 제안 + `가상 샘플로 30초 계산` 버튼, 4단계 안내, GenRank 보험 순위 요약(SSR), 샘플 예시(43,100원 → 36,700원, 차액 −6,400원) |
| ① 병원 가기 전 | `/calc` | 가상 증권 4종(S-01~S-04)·궁금한 질병 → 담보별 예상 수령액·공제액·가상 약관 조항. 내 증권·약관 PDF(스캔 증권은 페이지 이미지, 198쪽 약관은 쪽별 텍스트) 초안 판독 → 약관 프로필 저장 → 질병·진료 입력으로 예상 수령액 계산. S-04는 익명 영수증 R-04(총액 427,665원·공단부담 197,445원·환자부담 230,220원, 세부 6항목) 표시 |
| ② 병원 다녀온 뒤 | `/receipt` | 영수증·진료비 세부내역서·약국 영수증(이미지/PDF, 여러 개) 업로드 → AI 판독 → 방문(진료일 × 병원)별 예상 지급액. **암호 PDF 비밀번호 일괄 적용 체크박스**(같은 비밀번호로 남은 암호 PDF 모두 열기 · 메모리 전용 · 큐 종료/`pagehide` 시 초기화). 판독 키가 없을 때를 위한 **직접 금액 입력**과 가상 샘플 값 채우기 포함 |
| ③ 청구한 뒤 | `/verify` | (a) 카톡·문자 지급 안내 텍스트를 붙여넣어 예상 vs 실지급 vs 차액 대조(일치·누락·과소·확인 필요) — 결정론 엔진, AI 0회. (b) 지급내역서 PDF 일괄 업로드 → `(접수번호, 지급회차)` 1차 키 병합·SHA-256 내용 중복 차단·요약행(합계/누계) 제거·총합+세부 영수증 줄 1건 병합(2배 합산 차단)·입원일당 한도 게이지 분리 → 누적 지급 합계와 **누적 한도 게이지 3분기**(약관 원문 명시=게이지+근거 / 규정 없음=「누적 한도 규정 없음(약관 기준)」+합계만 / 미확인=「누적 한도 미확인 — 약관·증권 원문 확인 필요」+합계만·1억 하드코딩 없음) |
| ④ 보장분석 | `/coverage` | 담보별 한도·올해 사용·남은 한도, 없는 담보(빈틈), 누적 한도 3분기 상태(명시/규정 없음/미확인), 3일 입원 시나리오 |
| GenRank 비교 뷰 | `/ranking/insurance` | 왼쪽: 가상 샘플 대조 결과 / 오른쪽: GenRank.com 보험 지수 + 인용 출처 구성 |
| 질문 상세 | `/ranking/insurance/[question]` | 보험 카테고리 질문 7개별 상위 브랜드·AI별 순위·인용 출처(집중 질문), 나머지는 상위 3개 |
| 브랜드 프로필 | `/insurer/[brand]` | 브랜드별 보험 종합 순위·질문별 순위·AI별 순위·인용 출처 |
| 가상 샘플 안내 | `/guide` | 가상 증권 4종·카톡 지급 안내 형식·GenRank 이용 조건·개인정보 처리(암호 PDF 메모리 원칙)·면책 |
| API (서버) | `/api/genrank` | GenRank 스냅샷 어댑터(출처·면책·순위·질문·집중 질문 반환, `출처: GenRank.com`) |
| API (판독) | `/api/payments`·`/api/analyze`·`/api/policy` | 지급내역서·영수증·증권/약관 판독(+규칙 기반 병합·분류). 서버 노출 키가 있을 때만 판독하고, 없으면 `{ok:false, error:"no_server_key"}` 를 돌려주고 앱은 수동 입력·텍스트 대조로 동작 |
| 상태 | `/api/health` | 스냅샷 주·생성 시각만 반환(키 없음) |

### 계산 규칙 (가상 약관)

- 통원: 급여 본인부담 → 질병통원(외래), 비급여 → 질병통원(비급여), 처방조제 약제비 → 처방조제
- 입원: 1일 급여 본인부담 × 일수 → 질병입원(1일 한도 × 일수), 비급여·처방조제는 일수와 무관하게 1회(3일 합계) 반영 → 통원과 동일
- `/coverage` 3일 입원 시나리오 입력: **1일 급여 본인부담 60,000원 × 3일 = 180,000원** · **비급여 3일 합계 50,000원** · **처방조제 3일 합계 15,000원** (급여 본인부담만 1일 금액 × 일수, 비급여·처방조제는 3일 합계 입력). 증권에 질병입원·처방조제 담보가 없으면(예: S-04) 그 입력은 계산에서 제외(0원)되고 화면에 사유를 표시한다 — S-04 실손(급여 본인부담)·정액(통원 1회당) 담보는 통원(외래) 전용이라 입원에는 반영되지 않으며, 실손(비급여)만 50,000원 − 공제 30% = **35,000원**이다.
- 담보별 `예상 = min(금액 − 공제율, 1회/1일 한도, 연간 잔여 한도)`
- 기본 샘플 S-01 · 급성 기관지염(17,000 / 33,000 / 8,000원) → **예상 43,100원** (공제 14,900원)
- 지급내역서 샘플 P-01(36,700원)과 대조 → **차액 −6,400원, 처방조제 누락, 재청구 문구 생성**
- **차액 부호 규칙: `차액 = 실지급 − 예상`** — 누락·과소 지급(실지급 < 예상)은 `−`(유니코드 마이너스, 예: `−6,400원`), 과다 지급(실지급 > 예상)은 `+`, 일치(실지급 = 예상)는 `0원`. 홈 예시(`engine.ts`)와 `/verify` 텍스트 대조(`claims/reconcile.ts`)가 같은 기준을 쓴다. 다만 재청구 문구의 금액처럼 **받을 돈 자체(양수)**를 뜻하는 표기는 부호 없이 양수 금액으로 둔다.

모든 증권·약관·영수증·지급내역서는 가상 데이터입니다(`src/data/samples/`, `isFictional: true`, 증권번호 `SAMPLE-`).

---

## 2. 로컬 실행

```bash
# Node.js 20 이상 (22 권장)
npm install
npm run dev          # http://localhost:3000

npm run build        # 프로덕션 빌드 (SSG/SSR)
npm run start        # 빌드 결과 로컬 서버
npm run typecheck    # tsc --noEmit
npm test             # 계산 엔진·파서·GenRank 스냅샷·청구 병합/대조/프로필 엔진 단위 테스트 64건 (node:test + tsx)
npm run validate:snapshot   # GenRank 스냅샷 스키마 검증
npm run check:secrets       # 키 형태·환경파일 노출 검사 (grk_ 키 · GENRANK_API_KEY · AIza 키 · .env)
```

OG 이미지(1200×630 PNG)는 `python3 scripts/make_og.py` 로 다시 만들 수 있습니다(Noto Sans KR 폰트 필요, `FONT_DIR` 환경변수로 경로 지정).

### 환경변수

| 변수 | 쓰는 곳 | 비고 |
|---|---|---|
| `GENRANK_API_KEY` | `scripts/fetch-genrank.mjs` (주간 배치)만 | `grk_…` 키. **페이지 렌더링에는 필요 없음.** `.env.local`(gitignore) 또는 GitHub Actions Secret `GENRANK_API_KEY`. `NEXT_PUBLIC_` 접두사 금지 |
| `GEMINI_API_KEY` (선택) | `/api/payments`·`/api/analyze`·`/api/policy` 서버 판독 전용 | 서버 환경변수로만 읽습니다(브라우저 번들·커밋·평문 저장 금지). **없으면 판독 API 는 `no_server_key` 를 반환**하고 앱은 직접 금액 입력·카톡 텍스트 대조·가상 샘플로 그대로 동작합니다. 스냅샷·순위 렌더에는 필요 없음 |
| `NEXT_PUBLIC_SITE_URL` | `src/lib/site.ts` | 메타데이터·sitemap·OG 절대 URL 기준. 기본값 `https://cheonggujeon.vercel.app` |

`.env.example` 에 빈 값과 설명만 있습니다. `.env*` 파일은 커밋하지 않습니다(`.gitignore`).

**Secret 등록 방법 — 이름만 등록하고 실제 값은 저장소 파일·커밋·코드에 절대 적지 않습니다.**

- `GENRANK_API_KEY`: GitHub 저장소 → **Settings → Secrets and variables → Actions → New repository secret** → Name 에 `GENRANK_API_KEY`, Secret 에 본인 키 값을 입력합니다. 주간 워크플로(`.github/workflows/refresh-genrank.yml`)가 `secrets.GENRANK_API_KEY` 로 읽습니다.
- `GEMINI_API_KEY` (선택): Actions Secret 이 아니라 **판독 서버의 환경변수**로만 등록합니다. 예) 배포 서버(Vercel 등)의 Project Settings → Environment Variables → Name `GEMINI_API_KEY` · 로컬 개발은 `.env.local`(gitignore)에 빈 값으로 둔 자리에만 입력.
- `NEXT_PUBLIC_SITE_URL`: 비밀이 아닌 공개 주소입니다. 배포 서버 환경변수 또는 기본값 그대로 사용합니다. `GENRANK_API_KEY`·`GEMINI_API_KEY` 에 `NEXT_PUBLIC_` 접두사를 붙이지 마세요.

---

## 3. 아키텍처

```
[방문자 브라우저 390px / 데스크톱]
   │ HTTPS
   ▼
Next.js 15 App Router (TypeScript, SSR/SSG)
 ├─ / , /guide                         정적 생성
 ├─ /calc(①) , /receipt(②) , /verify(③) , /coverage(④)   서버 셸 + 클라이언트 계산기
 │     · 계산·텍스트 대조·병합·게이지는 브라우저에서 실행(대조 원문은 저장하지 않음)
 │     · 판독이 필요한 문서만 페이지 JPEG / 쪽별 텍스트로 /api/* 에 요청(선택 GEMINI_API_KEY)
 │     · 판독 결과·약관 프로필은 브라우저 localStorage 에만 저장
 │     · 암호 PDF 비밀번호는 브라우저 메모리(모듈 변수)에서만 쓰고 pagehide·큐 종료 시 null
 ├─ /ranking/insurance                 요청 시 서버 렌더 (searchParams: sample)
 ├─ /ranking/insurance/[question]      빌드 시 정적 생성 (질문 7개)
 ├─ /insurer/[brand]                   빌드 시 정적 생성 (브랜드 14개)
 ├─ /api/genrank                       GenRank 스냅샷 어댑터(출처·면책·랭킹 JSON)
 ├─ /api/payments · /api/analyze · /api/policy   문서 판독 + 규칙 기반 병합·분류
 ├─ /api/health , /robots.txt , /sitemap.xml
 └─ src/data/genrank_snapshot.json     ← 서버 컴포넌트가 읽는 GenRank 스냅샷
        │
scripts/fetch-genrank.mjs ──(주 1회, 월 06:00 KST)──► https://www.genrank.com/api/v2
.github/workflows/refresh-genrank.yml   (Secret: GENRANK_API_KEY)
```

- **페이지 방문 시 GenRank API 호출 0.** 모든 화면은 저장된 주간 스냅샷 JSON을 서버에서 렌더합니다.
- **키 노출 0.** 앱 런타임(Vercel 등)에는 키가 필요 없습니다. 키는 주간 배치 스크립트의 `process.env.GENRANK_API_KEY` 에서만 읽습니다.
- **계산은 브라우저에서.** 예상 수령액·예상 지급액·텍스트 대조·지급내역 병합·누적 게이지는 모두 브라우저에서 계산합니다. 문서 판독만 선택적 서버 라우트(`/api/analyze` 등)를 거치며, 키가 없으면 앱은 수동 입력·텍스트 대조·가상 샘플로 동작합니다.
- 의존성: `next`, `react`, `react-dom` 뿐입니다(개발: `typescript`, `tsx`, 타입 패키지). 판독은 외부 SDK 없이 `fetch` 로 호출하며, DB·Upstash 없음. PDF 열기·렌더·텍스트 추출은 `public/vendor/pdfjs`(PDF.js, Apache-2.0)를 브라우저에서 동적 로드합니다.

### 폴더 구조

```
src/
  app/                       라우트·메타데이터·globals.css
  components/                헤더·푸터·GenRankCredit·CalcClient·ProfilePanel·ReceiptClient·PdfPasswordModal·ReconcilePanel·PastClaimsPanel·CoverageClient 등
  lib/
    insurance/engine.ts      가상 약관 계산·지급 대조·보장분석 엔진
    insurance/parser.ts      가상 지급내역서(sample-v1) 파서
    insurance/format.ts      원 단위 서식(tabular-nums)
    claims/paymentClaims.ts  지급내역 병합 엔진((접수번호, 지급회차) 키·SHA-256 내용 해시·요약행 제거·총합/세부 병합·게이지 분리·한도 3분기)
    claims/reconcile.ts      카톡·지급내역 텍스트 대조 엔진(결정론)
    claims/visitEngine.ts    영수증 → 방문(진료일×병원) 묶음·약국 귀속·세부/영수증 중복 정리
    claims/profileCalc.ts    약관 프로필 계산·규칙 칩·누적 한도 게이지(명시/규정 없음/미확인)
    claims/pdfTools.ts       PDF.js 로더·암호 판정·페이지 렌더·텍스트 추출·메모리 일괄 비밀번호
    claims/filePayload.ts    업로드 파일 → 판독 payload(JPEG/텍스트) 준비
    claims/apiClient.ts      판독 API 호출·오류 문구
    genrank.ts               스냅샷 타입·귀속 문구·원본 URL 헬퍼
    genrank-adapter.ts       GenRank.com API 어댑터(응답 → 화면용 스냅샷, 서버 전용 키)
    server/gemini.ts         판독 서버 라우트 공용(GEMINI_API_KEY 환경변수만 사용)
    samples.ts               가상 샘플 로더
    meta.ts / site.ts        메타데이터·OG 경로·사이트 URL
  data/
    genrank_snapshot.json    GenRank 보험 카테고리 스냅샷(현재 2026-53주 목업)
    samples/                 가상 증권 s01~s04 / 영수증 r01·r04 / 지급내역서 p01~p04 / diseases.json
  fonts/                     Pretendard (Medium/SemiBold/Bold, 로컬 로드)
public/
  vendor/pdfjs/              PDF.js 빌드(pdf.mjs·pdf.worker.min.mjs·LICENSE)
  og/                        OG 이미지
scripts/
  fetch-genrank.mjs          주간 스냅샷 수집·검증·보관
  check-secrets.mjs          키 형태·.env 노출 검사
  make_og.py                 OG 이미지 생성
.github/workflows/refresh-genrank.yml
```

### 디자인 원칙

잉크 블랙 `#111211` · 종이 오프화이트 `#F6F5F1` · 괘선 `#D9D6CE` · 확인 딥그린 `#1F5B3A` · 경고 레드 `#B3261E` 5색. 그라데이션·유리카드·이모지 아이콘·균일 카드 격자·빈말 카피 없이 괘선 표와 고대비 타이포, 금액 `tabular-nums` 중심으로 구성했습니다. 모바일 390px 우선, 데스크톱 1280/1440px 2단 레이아웃.

---

## 4. GenRank.com API 사용

### 쓰는 엔드포인트 (문서 `https://www.genrank.com/api/v2/docs.md` 기준)

| 목적 | 경로 |
|---|---|
| 최신 측정 주 확인 | `GET /runs?language=ko&weeks=2` |
| 보험 카테고리 상세 | `GET /categories/services-financial-insurance?language=ko` |
| 보험 카테고리 종합 순위 | `GET /categories/services-financial-insurance/rankings?language=ko&limit=100` |
| 보험 카테고리 질문 7개 | `GET /categories/services-financial-insurance/questions?language=ko` |
| 집중 질문 결과(상위 10·AI별) | `GET /questions/financial-insurance-best-general-3/results?language=ko` |
| 질문 답변의 인용 출처 | `GET /categories/services-financial-insurance/citations?language=ko` |
| 패널·방법론 | `GET /models?language=ko`, `GET /methodology?language=ko` |
| 샘플 브랜드 프로필 | `GET /entities/search?q=<KB손보|현대해상|삼성화재>&language=ko` → `GET /entities/{id}/overview?language=ko` |

인증은 `Authorization: Bearer ${GENRANK_API_KEY}`, 모든 데이터 라우트에 `language=ko` 를 붙입니다. CORS 헤더가 없으므로 브라우저에서 직접 부르지 않고 스냅샷 배치에서만 호출합니다.

### 스냅샷 갱신

```bash
# 주간 배치가 하는 일 (월요일 06:00 KST)
node scripts/fetch-genrank.mjs            # KST 월요일이 아니면 그냥 종료(일요일은 항상 차단)
node scripts/fetch-genrank.mjs --check    # /runs 만 확인
node scripts/fetch-genrank.mjs --force    # 수동 갱신(요일 확인 건너뜀)
node scripts/fetch-genrank.mjs --validate # 스키마 검증
```

1. `/runs?language=ko&weeks=2` 로 마지막 `completed` 주를 확인합니다.
2. `src/data/genrank_snapshot.json` 의 `meta.weekStart` 와 같으면 1호출로 종료합니다(커밋 없음).
3. 새 주면 나머지 엔드포인트를 **순차 호출(2초 간격)** 로 수집합니다(429/503 → `Retry-After` 만큼 대기 후 1회 재시도, 401/403 → 즉시 중단).
4. `validateSnapshot()` 스키마 검증을 통과하면 `src/data/genrank_snapshot.json` 교체 + `src/data/genrank_archive/insurance-<week>.json` 보관.
5. Action 이 변경분을 커밋·푸시하면 배포가 새 스냅샷으로 다시 빌드됩니다.

- GitHub Actions: `.github/workflows/refresh-genrank.yml` — `cron: "0 21 * * 0"` (일요일 21:00 UTC = **월요일 06:00 KST**). KST 일요일(=GenRank 주간 측정일, 키 분·일 한도 10/100)에는 실행하지 않습니다.
- 키는 저장소 Settings → Secrets and variables → Actions → `GENRANK_API_KEY` 에 직접 입력합니다.
- 호출 예산: 갱신 1회 약 14~20호출, 월 4~5주 기준 100호출 미만(월 한도 10,000의 1% 수준).
- **실호출 전 확인:** 스크립트의 응답→스냅샷 매핑(`buildSnapshot`)은 `docs.md` 기준으로 작성했으며, 실제 키 첫 호출 때 필드명(`meta` 구조, `citations[].type`, `by_model` 형태 등)을 확인해 맞춰야 합니다. 검증에 실패하면 기존 스냅샷을 유지하고 배치가 실패합니다.

### 실제 API 스냅샷으로 1줄 교체

화면은 `src/lib/genrank.ts` 의 **import 한 줄**에서 스냅샷을 읽습니다.

```ts
// src/lib/genrank.ts
import snapshotJson from "@/data/genrank_snapshot.json";   // ← 이 한 줄만 실제 스냅샷 파일로 바꾸면 된다
```

교체할 JSON 은 현재 `src/data/genrank_snapshot.json` 과 같은 스키마(`meta` / `category` / `questions` / `focusQuestion` / `rankings` / `brands` / `models` / `sourceUrls`)이면 됩니다. `meta.isMock` 을 `false` 로 두면 푸터 문구도 실제 API 스냅샷용으로 바뀝니다. 2026-12-30 GenRank 개발 트랙 등록·키 발급 후 `node scripts/fetch-genrank.mjs --force` 로 첫 실 스냅샷을 만들면 됩니다.

### 귀속·라이선스 문구

- 모든 페이지 푸터와 데이터 블록에 **`출처: GenRank.com · 측정 주 2026-53주 (2026-12-27 측정, 방법론 v7.3)`** 텍스트와 원본 링크(카테고리·질문·브랜드·이 주 기준 페이지)를 표시합니다.
- `GenRank.com 순위는 AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다.`
- GenRank 수치(오른쪽 열·원본 라벨)와 청구전 계산(왼쪽 열·`청구전 계산` 태그: 출처 유형 구성, 가상 샘플 대조)을 분리합니다. 수치를 재가중·변형하지 않습니다.
- 보험 카테고리 1개 부분만 스냅샷에 담고, 지수 전체를 재배포하지 않습니다.

---

## 5. 기존 비공개 보험 앱과의 완전 분리 선언

이 저장소는 재이 님이 운영하는 기존 비공개 보험 앱·저장소·도메인·DB·샘플 데이터·환경변수·브랜드·에셋·문서와 **완전히 분리된 별도 프로젝트**입니다. 기존 비공개 앱의 실제 고객 데이터·증권·약관 PDF·실명·병원명·증권번호·실제 금액·브랜드명은 이 저장소에 **0바이트**도 들어가지 않았습니다.

- 샘플 데이터: 전부 새로 만든 가상 샘플(`S-01~S-04`, `R-01`·`R-04`, `P-01~P-04`, `isFictional: true`, `SAMPLE-` 증권번호). S-04/R-04/P-04는 개인 식별 정보가 없는 100% 익명 가상 샘플
- 계산 로직: 가상 약관 선형 공제·한도 엔진(`src/lib/insurance/engine.ts`) + 4단계 계산·대조·병합 엔진(`src/lib/claims/*`). 단위 테스트 금액도 전부 가상 더미
- 외부 서비스: 정적/SSR Next.js + GitHub Actions(+선택적 판독 서버 키). DB·Upstash 없음
- 의존성: `next`, `react`, `react-dom` 뿐(+ 브라우저에서 로드하는 PDF.js 벤더 파일)
- 환경변수: `GENRANK_API_KEY`(배치 전용), `GEMINI_API_KEY`(선택·판독 전용), `NEXT_PUBLIC_SITE_URL`
- 브랜드·에셋: 「청구전」, 선 SVG 아이콘 1개(`src/app/icon.svg`), Pretendard 폰트(로컬). BGM·마스코트 없음
- 라이선스·귀속: `LICENSE`(MIT), `NOTICE.md`
- 저장소 분리: 새 공개 GitHub 저장소 `jjaryjune-collab/cheonggujeon` (2026-12-30 재이 님 승인 후 공개 전환). 기존 비공개 저장소는 건드리지 않습니다.

(이 문단은 분리 사실을 밝히기 위한 선언이며, 코드·데이터·화면에는 기존 앱 관련 문자열이 없습니다.)

---

## 6. SEO

- App Router 서버 컴포넌트. `/`, `/guide`, 질문 7개, 브랜드 14개는 빌드 시 정적 생성(첫 HTML에 순위·점수·측정 주·`출처: GenRank.com` 포함). `/calc`·`/receipt`·`/verify`·`/coverage`·`/ranking/insurance` 는 서버 렌더.
- 페이지별 `title`·`description`·canonical·`og:title/description/image`·`twitter:card`. OG 이미지는 `public/og/*.png`(1200×630, 제목·수치·`출처: GenRank.com` 텍스트를 이미지로 구움).
- JSON-LD: 전 페이지 `WebApplication`, 카테고리·질문 `Dataset`/`FAQPage`, 브랜드 `Organization`, 하위 페이지 `BreadcrumbList`.
- `robots.txt` 는 전체 허용(`noindex` 없음), `sitemap.xml` 은 정적 7(홈·①·②·③·④·순위·안내) + 질문 7 + 브랜드 14 = 28개 URL.
- 브랜드·카테고리·질문마다 따로 열리는 주소: `/ranking/insurance`, `/ranking/insurance/<question-slug>`, `/insurer/<brand-slug>`.

---

## 7. AI 도구 사용 범위 기재 초안 — **제출 전 재이 님 승인 필요**

> 아래 문구는 초안이며 공모전 제출 화면에 임의로 입력하지 않았습니다. 재이 님 확인·승인 후에만 사용합니다.

> 설계·방향: 재이 님. 기획·코드 작성 보조·문서 초안: AI 코딩 도구(Claude) 사용. 디자인·카피·QA·수정: 재이 님 검수 및 지시 반영.

---

## 8. 라이선스·출처

- 코드: MIT (`LICENSE`)
- GenRank.com 데이터: `NOTICE.md` 의 이용 조건 요약 참조 (출처 표기, 변형 수치 미제시, 보증 암시 금지, 지수 전체 재배포 금지)
- 폰트: Pretendard (SIL Open Font License 1.1)
- 외부 코드·데이터: 위 항목 외 없음. 가상 샘플과 계산 규칙은 이 프로젝트에서 새로 작성.
