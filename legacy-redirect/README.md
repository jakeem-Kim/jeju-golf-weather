# 옛 GitHub Pages URL 리다이렉트 안내

기존 GitHub Pages 주소(`https://<github-사용자명>.github.io/jeju-golf-weather/`, 북마크·검색 유입)를
새 사이트 `https://golfnalssi.com/` 로 넘기는 **껍데기 페이지 모음**입니다.

GitHub Pages는 서버측 301 리다이렉트를 지원하지 않으므로
`<link rel="canonical"> + <meta http-equiv="refresh"> + location.replace()` 로 이동합니다.
canonical 로 새 URL 을 가리키면서 `noindex` 를 함께 두면 신호가 엇갈리므로 `noindex` 메타 태그는 넣지 않습니다.

## 구성

| 파일 | 옛 주소 (경로) | 이동 대상 |
|---|---|---|
| `index.html` | `/jeju-golf-weather/` | `https://golfnalssi.com/` (쿼리·해시는 넘기지 않음) |
| `detail.html` | `/jeju-golf-weather/detail.html?course={id}&date=YYYY-MM-DD` | `https://golfnalssi.com/courses/{id}/?date=YYYY-MM-DD` |
| `verthill-yeongjong.html` | `/jeju-golf-weather/verthill-yeongjong.html` | `https://golfnalssi.com/courses/verthill/` (유효한 `date` 쿼리가 있으면 함께 전달) |
| `legacy-redirect.js` | (공통 매핑) | 옛 `course` id 157개 → 새 `/courses/{id}/` 1:1 매핑 + 폴백 로직 |
| `_redirects.cloudflare.example` | (Cloudflare Pages용) | 서버 301 예시 |

## 옛 URL 규칙 (실제 `main` 브랜치 소스 확인 결과)

- 옛 `detail.html` 이 실제로 읽던 쿼리 파라미터는 **`course`(코스 id)**, **`date`(YYYY-MM-DD)**,
  그리고 `course` 가 없을 때만 쓰던 **`lat`·`lon`(선택 `name`·`addr`) 커스텀 좌표**였습니다.
  `id`·`slug`·`name` 단독 파라미터는 옛 소스에서 사용되지 않았습니다.
- 옛 `courses.js` 의 코스 id **157개**는 새 `assets/courses.js` 의 id 157개와 **전부 동일**합니다(추가·삭제·개명 0건).
- `detail.html` 리다이렉트 동작:
  - `course` 가 157개 id 중 하나면 `/courses/{id}/` 로 이동(`date` 가 실제 달력 날짜인 `YYYY-MM-DD` 일 때만 `?date=` 전달).
  - `course` 가 없거나 알 수 없는 값이면(예: 옛 `lat`/`lon` 좌표 전용 주소, 오타, 임의 쿼리) **`https://golfnalssi.com/` 홈으로 안전하게 폴백**합니다.
  - 새 사이트에는 임의 좌표 페이지가 없으므로 `lat`/`lon` 주소는 홈으로 보냅니다.
  - 날짜가 형식·달력상 유효하지 않으면 날짜 없이 코스 페이지만 엽니다.

## 적용 방법 (새 사이트 공개 후)

1. 새 사이트(`https://golfnalssi.com/`)가 Cloudflare Pages에서 정상 동작하는지 먼저 확인합니다.
2. 옛 저장소의 GitHub Pages 배포 브랜치(`main`) 루트에서 `index.html`·`detail.html`·`verthill-yeongjong.html` 및
   `legacy-redirect.js` 를 이 폴더의 파일로 **교체**합니다.
3. 옛 `courses.js` 등 더 이상 쓰지 않는 정적 파일은 삭제합니다(옛 페이지 소스는 git 이력에 남습니다).
4. 아래 주소가 새 사이트의 각 페이지로 이동하는지 확인합니다.
   - `/jeju-golf-weather/` → `https://golfnalssi.com/`
   - `/jeju-golf-weather/detail.html?course=ariji&date=2026-12-20` → `https://golfnalssi.com/courses/ariji/?date=2026-12-20`
   - `/jeju-golf-weather/detail.html?course=verthill` → `https://golfnalssi.com/courses/verthill/`
   - `/jeju-golf-weather/detail.html?course=unknown&date=2026-12-20` → `https://golfnalssi.com/` (폴백)
   - `/jeju-golf-weather/verthill-yeongjong.html` → `https://golfnalssi.com/courses/verthill/`

## 리다이렉트 방식 차이 — GitHub Pages vs Cloudflare Pages

| | GitHub Pages (현재 옛 주소) | Cloudflare Pages (이전 시) |
|---|---|---|
| 서버 301 | **지원 안 함** | `_redirects` 로 고정 경로 301 가능 |
| 이 폴더의 방식 | `canonical` + `meta refresh` + `location.replace` (클라이언트 리다이렉트, JS 실행 시 정확히 이동) | `_redirects` 로 `/` → `https://golfnalssi.com/` 301, `/verthill-yeongjong.html` → `https://golfnalssi.com/courses/verthill/` 301 |
| `detail.html?course=…` | `legacy-redirect.js` 가 `course`·`date` 를 해석해 이동 | `_redirects` 는 **쿼리 파라미터별 매칭을 지원하지 않음** → Pages Function(`functions/detail.js`)으로 301 을 만들거나 이 폴더의 클라이언트 리다이렉트를 그대로 사용 |

- Cloudflare Pages의 `_redirects` 예시는 `_redirects.cloudflare.example` 에 있습니다(고정 경로 2건만 서버 301, 쿼리 기반 `detail.html` 은 위 설명 참고).
- Google Search Console의 "주소 변경 도구"는 301을 전제로 하므로 GitHub Pages 클라이언트 리다이렉트에는 쓰지 말고,
  새 도메인의 `sitemap.xml` 을 제출해 새 URL을 새로 색인시키는 방식을 권장합니다(트래픽이 적은 초기).
