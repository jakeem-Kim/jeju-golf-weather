# 옛 GitHub Pages URL 리다이렉트 안내

기존 `https://jakeem-kim.github.io/jeju-golf-weather/` 주소(북마크·검색 유입)를
새 사이트 `https://golfnalssi.com/` 로 넘기는 **껍데기 페이지 모음**입니다.
GitHub Pages는 서버측 301 리다이렉트를 지원하지 않으므로 `meta refresh + location.replace` 로 이동하고,
옛 URL이 중복 색인되지 않도록 모든 페이지에 `<meta name="robots" content="noindex">` 를 넣었습니다.

## 구성

| 파일 | 옛 주소 | 이동 대상 |
|---|---|---|
| `index.html` | `/jeju-golf-weather/` | `https://golfnalssi.com/` |
| `detail.html` | `/jeju-golf-weather/detail.html?course={id}&date=YYYY-MM-DD` | `https://golfnalssi.com/courses/{id}/?date=YYYY-MM-DD` (형식이 맞을 때만 `date` 전달, `lat/lon` 만 있으면 홈) |
| `verthill-yeongjong.html` | `/jeju-golf-weather/verthill-yeongjong.html` | `https://golfnalssi.com/courses/verthill/` |

## 적용 방법 (새 사이트 공개 후)

1. 새 사이트(`https://golfnalssi.com/`)가 Cloudflare Pages에서 정상 동작하는지 먼저 확인합니다.
2. 옛 저장소의 GitHub Pages 배포 브랜치(`main`) 루트에서 `index.html`·`detail.html`·`verthill-yeongjong.html` 을 이 폴더의 파일로 **교체**합니다.
3. 옛 `courses.js` 등 더 이상 쓰지 않는 정적 파일은 삭제합니다(옛 페이지 소스는 git 이력에 남습니다).
4. `https://jakeem-kim.github.io/jeju-golf-weather/detail.html?course=ariji&date=2026-12-20` 이
   `https://golfnalssi.com/courses/ariji/?date=2026-12-20` 으로 이동하는지 확인합니다.

> 참고: GitHub Pages 리다이렉트는 301이 아닌 클라이언트 리다이렉트입니다.
> Google Search Console의 "주소 변경 도구"는 301을 전제로 하므로 사용하지 말고,
> 새 도메인의 `sitemap.xml` 을 제출해 새 URL을 새로 색인시키는 방식을 권장합니다(트래픽이 적은 초기).
