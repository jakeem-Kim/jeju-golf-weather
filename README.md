# 골프날씨 (golfnalssi)

전국 160개 골프장의 10일 라운딩 날씨를 정적 HTML로 제공하는 사이트입니다.
브라우저가 예보 API를 직접 부르지 않고, **GitHub Actions가 3시간마다 기상청·MET 예보를 서버에서 수집 → 정적 HTML 164장 + JSON 생성 → Cloudflare Pages 배포**하는 구조입니다.

- 기상청(KMA) 단기예보 — 공공데이터포털 「기상청_단기예보 조회서비스」, 공공누리 제1유형(출처표시)
- 노르웨이 기상청(MET Norway) Locationforecast 2.0 — CC BY 4.0, `User-Agent: golfnalssi.com https://golfnalssi.com/`
- 호스팅: Cloudflare Pages (무료) · 도메인: `https://golfnalssi.com`
- 외부 패키지 의존성 0개 (Node 20+ 내장 기능만 사용)

## 구조

```
index.html / detail.html / verthill-yeongjong.html / courses.js
                               기존 GitHub Pages 라이브 파일 — 1차 PR에서는 main 원본 그대로 보존(무중단). 2차 PR에서 리다이렉트로 교체
site.config.json               도메인·사이트명·분석(GoatCounter/Cloudflare)·검색엔진 소유확인 설정
assets/
  courses.js                   코스 160곳 데이터 + 순수 유틸 (키·외부 API 호출 없음, 브라우저/Node 공용)
  forecast-view.js             예보 카드·10일 표 렌더러 (빌드와 브라우저 날짜 전환 공용)
  style.css                    공통 스타일
  og-cover.png / favicon.svg   OG 이미지(1200×630) · 파비콘
scripts/
  fetch-weather.mjs            KMA 145격자 + MET 156좌표 수집 → data/forecast.json · data/courses/*.json
  build-static.mjs             dist/ 생성 (홈·권역 6·코스 157 = 164 HTML, sitemap.xml·sitemap-all.xml, robots, 404, _headers)
  test-legacy-redirect.mjs     legacy-redirect/ 매핑·폴백 자동 테스트
  test-lightning.mjs           낙뢰 위험 3케이스 자동 테스트 (기상청+MET thunder / 미제공 확인 불가 / MET 전용)
  test-search.mjs              홈 골프장 검색(정규화·순위·초성·여러 단어·전체 코스 자기 이름 1순위) 테스트
  test-dining.mjs              주변 식당 데이터 검증·광고 분리 표시·이동 페이지·샘플 빌드 테스트
  test-share.mjs               공유 미리보기(og 태그)·공유 요약 한 줄·공유 버튼 테스트(빌드 후 실행)
  test-cron-worker.mjs         크론 Worker 요청 형식·실패 처리 테스트(실제 호출 없음)
  lib/dining.mjs               주변 식당 검증·코스 페이지 섹션·/go/ 이동 페이지 생성
  lib/fixture.mjs              검증용 고정 샘플 예보 (네트워크·키 없이 빌드 시험)
cron-worker/                   Cloudflare 크론 Worker — 3시간마다 워크플로 수동 실행(예약 실행 대체), 설정 안내 README
content/dining.json            코스별 주변 식당(아침·점심·저녁) 데이터 — 비어 있으면 식당 섹션 없음
legacy-redirect/               옛 GitHub Pages URL → golfnalssi.com 리다이렉트 껍데기 + 적용 안내
                               (저장소 루트의 index.html·detail.html·verthill-yeongjong.html·legacy-redirect.js 에 적용됨,
                                test-legacy-redirect.mjs 가 루트 사본과 원본이 같은지 검사)
.github/workflows/update-and-deploy.yml   cron(3시간) 수집 → 빌드 → Cloudflare Pages 배포
```

### 낙뢰 위험 표시 규칙

- 기상청 단기예보는 뇌우·낙뢰 항목을 제공하지 않으므로(`kmaToWmo` 는 95+ 코드를 만들지 않음), 오늘~3일 기상청 구간을 "낮음"으로 단정하지 않습니다.
- 같은 날짜·시간대의 MET 예보에 `thunder` 기호(symbol) 또는 뇌우 코드(≥95)가 있으면 → **높음**.
- MET 뇌우 신호가 없으면 → **확인 불가** ("기상청 단기예보 미제공 · MET 뇌우 신호 없음"). MET 자료가 없으면 "MET 자료 없음".
- 4일 이후 MET 전용 구간은 MET 뇌우 코드 여부에 따라 **높음 / 낮음**.
- 상세 카드 · 10일 표 · 시간대별 표 · 출처 비교 · FAQ 가 모두 같은 `assets/forecast-view.js`의 `lightningRisk()` 판단을 사용합니다.

## 로컬 실행

```bash
# 1) 수집기 자체 점검 (네트워크 호출 없음)
node scripts/fetch-weather.mjs --dry-run

# 2) 실제 수집 (KMA_SERVICE_KEY 가 없으면 MET 전용 + 직전 캐시로 폴백)
KMA_SERVICE_KEY='...' node scripts/fetch-weather.mjs

# 2-대안) 검증용 샘플 예보 생성 (네트워크 없음, fixture=true)
node scripts/fetch-weather.mjs --fixture

# 3) 정적 빌드 → dist/  (data/forecast.json 이 없으면 자동으로 fixture 사용)
node scripts/build-static.mjs

# 4) 로컬 미리보기
python3 -m http.server 8080 -d dist
```

## 출력 `dist/`

| 경로 | 수 | 비고 |
|---|---|---|
| `/index.html` | 1 | 지도(Leaflet)·즐겨찾기·권역 허브 링크·전국 160곳 정적 링크 |
| `/sudogwon/` `/gangwon/` `/chungcheong/` `/yeongnam/` `/honam/` `/jeju/` | 6 | 권역 허브 (지역별 목록 + 오늘 날씨) |
| `/courses/{id}/index.html` | 160 | 코스 페이지: title·description·canonical·OG·`GolfCourse`+`BreadcrumbList`+`WebPage`+`FAQPage` JSON-LD, 10일 표, 시간대별(06–19시), 출처 비교, FAQ, 내부 링크 |
| `/sitemap.xml` | 27 | **초기 제출용**: 홈 1 + 권역 허브 6 + 우선 색인 코스 20(`site.config.json`의 `sitemapPriorityCourseSlugs`) |
| `/sitemap-all.xml` | 167 | **2단계 확장용**: 홈 1 + 권역 6 + 코스 전체 160 |
| `/robots.txt` | — | `Sitemap: https://golfnalssi.com/sitemap.xml` 유지 |
| `/data/summary.json` · `/data/courses/{id}.json` | — | 홈 즐겨찾기 카드·코스 페이지용 로컬 JSON |
| `/assets/*` · `/404.html` · `/_headers` | — | 공통 자산 · 404 · Cloudflare Pages 캐시 헤더 |

예보 표시는 모두 **서버에서 미리 렌더된 HTML**이며, 날짜 전환(`/courses/{id}/?date=YYYY-MM-DD`)과 ⭐즐겨찾기(localStorage `golfwx_favorites_v1`)만 브라우저 스크립트가 담당합니다. canonical은 `?date=` 유무와 무관하게 `/courses/{id}/` 입니다.

## 설정 — `site.config.json`

- `siteUrl` / `siteName` / `wranglerProjectName`: 도메인·브랜드·Cloudflare Pages 프로젝트명
- `goatCounterCode`: 새 중립 코드(예: `golfnalssi`)를 넣으면 GoatCounter 스크립트가 pages에 자동 삽입됩니다. **비어 있으면 분석 스크립트 없음** (기본값 비움 — 옛 개인 코드는 제거됨)
- `cloudflareWebAnalyticsToken`: Cloudflare Web Analytics 토큰을 넣으면 자동 삽입(선택)
- `naverSiteVerification` / `googleSiteVerification`: 값이 있으면 정적 `<head>`에 소유확인 메타 삽입
- `sitemapPriorityCourseSlugs`: 초기 `sitemap.xml` 에 먼저 넣을 인기 코스 id(슬러그) 20개. `assets/courses.js` 에 없는 id·중복이 있으면 빌드가 실패합니다. 현재 6개 권역에서 골고루 선정(수도권 5 · 강원 3 · 충청 3 · 영남 3 · 호남 2 · 제주 4):
  `bbcheongna`, `club72`, `verthill`, `blackstonei`, `riviera`, `phoenix`, `alpensia`, `highone`, `woojung`, `anantijoongang`, `rainbow`, `busan`, `dongrae`, `tongdo`, `mudeung`, `jeonju`, `ninebridge`, `pinx`, `skyhill`, `haevichi`
  (지점 안내: `assets/courses.js` 에 실제로 있는 구장만 선택했습니다 — 예시로 들었던 사이프러스·파인비치·용평은 목록에 없어 제외)

## GitHub Secrets (저장소 Settings → Secrets and variables → Actions)

| Secret | 용도 |
|---|---|
| `KMA_SERVICE_KEY` | data.go.kr에서 **재발급받은** 기상청 단기예보 일반 인증키(Decoding). 워크플로 env로만 주입 |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Pages 배포 권한 토큰 (없으면 빌드만 하고 배포는 경고 후 건너뜀) |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID |

> 기존 저장소 이력에 하드코딩돼 있던 KMA 키는 이미 공개된 것으로 보고 **반드시 data.go.kr에서 재발급(기존 키 무효화)** 후 새 키를 Secret에 등록하세요.

## Cloudflare Pages 최초 설정 (1회)

1. Cloudflare 계정 생성 → Pages 프로젝트 `golfnalssi` 생성 (Git 연동 없이 Direct Upload / `wrangler pages deploy` 사용).
2. 도메인 `golfnalssi.com` 등록 → 사이트 → Custom domains에 프로젝트 연결 (DNS 자동, HTTPS 자동).
3. GitHub Actions를 한 번 수동 실행(`workflow_dispatch`)해 `dist/` 배포 확인.

## 옛 GitHub Pages 리다이렉트

`legacy-redirect/` 폴더와 같은 폴더의 `README.md` 를 참고하세요. 옛 `detail.html` 은 `course`(코스 id)·`date`(YYYY-MM-DD)만 사용했으며,
157개 옛 id → 새 `/courses/{id}/` 1:1 매핑과 알 수 없는 코스·좌표 전용 주소의 홈 폴백을 `legacy-redirect/legacy-redirect.js` 에 두었습니다.
GitHub Pages 는 클라이언트 리다이렉트(canonical + meta refresh + JS replace), Cloudflare Pages 는 `_redirects` 로 서버 301(고정 경로만; 쿼리 파라미터별 매칭은 미지원)이 가능합니다.

## 검증 체크리스트

```bash
node scripts/build-static.mjs
# 빌드 스크립트가 자체 검증: HTML 164장(+404) · sitemap.xml 27 URL · sitemap-all.xml 164 URL · 164개 HTML noindex 없음 · dist 내 금지 문자열/키 없음 · 기상청 구간 낙뢰 '낮음' 0건
node scripts/test-legacy-redirect.mjs
# legacy-redirect 매핑 테스트: 홈·verthill·대표 detail 케이스·미매칭 폴백·157개 코스 1:1 매핑
node scripts/test-lightning.mjs
# 낙뢰 3케이스: (a) 기상청+MET thunder → 높음 (b) 기상청+MET 없음 → 확인 불가(낮음 0건) (c) MET 전용 → 정상
test -f dist/index.html && test -f dist/sudogwon/index.html && test -f dist/courses/ariji/index.html
```

## 주변 식당 데이터 (`content/dining.json`)

코스 페이지의 '주변 식당 — 아침·점심·저녁' 섹션 데이터입니다. `courses`가 비어 있으면 섹션이 나오지 않습니다.

```json
{
  "version": 1,
  "inquiryUrl": "",
  "courses": {
    "skyhill": [
      {
        "id": "haejang-a",
        "name": "해장국집 A",
        "meal": ["breakfast"],
        "driveMin": 8,
        "mapUrl": "https://map.naver.com/p/entry/place/...",
        "tel": "064-123-4567",
        "note": "새벽 5시 영업",
        "sources": ["https://map.naver.com/p/entry/place/..."],
        "verifiedAt": "2026-12-19",
        "sponsored": false
      }
    ]
  }
}
```

- `meal`: `breakfast` / `lunch` / `dinner` 중 하나 이상
- `driveMin`: 차로 걸리는 분(0~120)
- `hours`(선택): 영업시간 문자열(예: `06:00~15:00`, 40자 이내) / `closed`(선택): 휴무일(예: `수요일`, 20자 이내). 카드에 함께 표시돼 헛걸음을 줄입니다.
- `mapUrl`·`sources`: https 주소. `sources`에는 확인한 출처를 하나 이상 넣습니다.
- `verifiedAt`: 정보를 확인한 날입니다. 60일이 지나면 빌드 때 경고가 나옵니다.
- 광고: `"sponsored": true`와 `"sponsorUntil": "YYYY-MM-DD"`를 함께 넣습니다.
  - 광고 항목은 화면에서 별도 상자에 `광고` 표시로 나오고, 무료 큐레이션 목록에는 섞이지 않습니다.
  - 시간대별 광고는 1곳만 허용합니다(중복 시 빌드 실패).
  - 기간이 끝나면 자동으로 노출되지 않습니다.
- 금지: 사진·평점·리뷰 필드(`photo`, `image`, `rating`, `review` 등)가 있으면 빌드가 실패합니다. 남의 콘텐츠는 허락 없이 싣지 않습니다.
- 클릭 집계: 식당 링크는 `/go/{코스}/{식당}/map/`·`/tel/` 이동 페이지를 거쳐 나갑니다. 이 페이지 방문 수가 방문 통계에 지도·전화 클릭으로 잡힙니다. 이동 페이지는 `noindex`이고 `robots.txt`에서도 막혀 있습니다.
- `inquiryUrl`: 입점·제휴 문의 주소(https 또는 mailto)입니다. 비워 두면 문의 링크가 나오지 않습니다.
- 확인: `node scripts/test-dining.mjs`

