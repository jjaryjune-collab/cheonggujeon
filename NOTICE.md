# NOTICE

## 1. GenRank.com 데이터

이 앱은 GenRank.com 공개 API(v2)가 제공하는 보험 카테고리 지수의 일부를 저장한 주간 스냅샷을 표시합니다.

- 원본: https://www.genrank.com · 보험 카테고리 https://www.genrank.com/ko-kr/c/services-financial-insurance
- 이용 조건: https://www.genrank.com/terms#data-license · 방법론 https://www.genrank.com/methodology
- 화면 표기: `출처: GenRank.com · 측정 주 2026-53주 (2026-12-27 측정, 방법론 v7.3)` + 원본 링크
- 준수 사항
  - GenRank.com을 출처로 명시합니다.
  - 변형·재가중·부분·구버전 데이터를 GenRank.com의 결과물처럼 제시하지 않습니다. 청구전이 계산한 값(출처 유형 분류·유형별 개수)은 "청구전 계산"으로 따로 라벨링합니다.
  - GenRank.com이 청구전을 보증한다는 암시를 하지 않습니다.
  - 지수 전체 또는 상당 부분을 재배포하지 않습니다. 보험 카테고리 1개 부분만 앱 표시용 스냅샷으로 저장합니다.
  - GenRank.com 순위는 AI 6곳이 브랜드를 언급한 빈도를 집계한 AI 언급 지수이며 품질·판매·지급률 순위가 아닙니다.
- 현재 `src/data/genrank_snapshot.json` 은 2026-12-29 GenRank.com 공개 페이지에서 확인한 2026-53주 수치로 만든 목업 스냅샷입니다(`meta.isMock: true`).

## 2. 오픈소스·폰트

| 이름 | 라이선스 | 용도 |
|---|---|---|
| Next.js | MIT | 웹 프레임워크 |
| React / React DOM | MIT | UI 런타임 |
| Pretendard | SIL Open Font License 1.1 | 본문 서체 (`src/fonts/`) |

## 3. 가상 데이터

가상 샘플 증권(S-01~S-04)·약관 문구·영수증(R-01·R-04)·지급내역서(P-01~P-04)는 청구전 데모를 위해 새로 만든 가상 데이터입니다. S-04·R-04·P-04는 개인 식별 정보가 없는 100% 익명 가상 샘플이며, 일반화된 가상 실손 2개(급여·비급여)와 정액 1개 담보 구조만 사용합니다. 실제 보험사 상품·약관·고객 데이터·지급 결과가 아니며, 외부 코드·데이터를 복제하지 않았습니다. 보험사 이름은 GenRank.com 공개 지수의 브랜드 표기와 맞춰 보기 위한 표시로만 사용합니다.
