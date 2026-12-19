#!/usr/bin/env node
/**
 * legacy-redirect/ 매핑 테스트 — Node 20+ · 외부 패키지 0개
 *
 * 실행: node scripts/test-legacy-redirect.mjs
 * 검증: 옛 detail.html 의 course/date 해석, verthill 전용 페이지, 홈, 알 수 없는 값 폴백,
 *       courses.js 157개 id 1:1 매핑, HTML 껍데기(canonical·meta refresh·noindex 없음) 배선
 */
import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'legacy-redirect');
const Lib = require(path.join(ROOT, 'assets', 'courses.js'));
const R = require(path.join(DIR, 'legacy-redirect.js'));

const SITE = 'https://golfnalssi.com';
const cases = [];
let failed = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  cases.push({ name, ok, actual, expected });
  if (!ok) failed++;
}

/* 1) 매핑 테이블 검증 */
const courseIds = Lib.GOLF_COURSES.map(c => c.id);
// 옛 사이트의 코스 id 157개는 모두 새 사이트에 있어야 한다(새로 추가된 코스는 옛 주소가 없으므로 매핑 대상 아님)
const missingLegacy = R.COURSE_SLUGS.filter(id => !courseIds.includes(id));
check('옛 매핑 slug 가 모두 courses.js 에 존재(없는 id 수)', missingLegacy.length, 0);
check('매핑 slug 중복 없음', new Set(R.COURSE_SLUGS).size, R.COURSE_SLUGS.length);
check('옛 매핑 slug 157개(옛 사이트 기준, 고정)', R.COURSE_SLUGS.length, 157);

/* 2) 홈 */
check('홈 → 홈', R.resolve('home', ''), `${SITE}/`);
check('홈 + 알 수 없는 쿼리 → 홈(쿼리 폐기)', R.resolve('home', '?foo=bar&x=1'), `${SITE}/`);
check('알 수 없는 page → 홈', R.resolve('unknown-page', '?course=ariji'), `${SITE}/`);
check('resolve() 빈 입력 → 홈', R.resolve(), `${SITE}/`);

/* 3) verthill-yeongjong.html */
check('verthill 전용 페이지', R.resolve('verthill', ''), `${SITE}/courses/verthill/`);
check('verthill + 유효 date', R.resolve('verthill', '?date=2026-12-21'), `${SITE}/courses/verthill/?date=2026-12-21`);
check('verthill + 잘못된 date', R.resolve('verthill', '?date=2026-13-40'), `${SITE}/courses/verthill/`);

/* 4) detail.html?course=... 대표 케이스 */
check('detail ariji + date', R.resolve('detail', '?course=ariji&date=2026-12-20'), `${SITE}/courses/ariji/?date=2026-12-20`);
check('detail verthill(날짜 없음)', R.resolve('detail', '?course=verthill'), `${SITE}/courses/verthill/`);
check('detail skyhill + date', R.resolve('detail', '?course=skyhill&date=2027-01-09'), `${SITE}/courses/skyhill/?date=2027-01-09`);
check('detail ariji (파라미터 순서 무관)', R.resolve('detail', '?date=2026-12-20&course=ariji'), `${SITE}/courses/ariji/?date=2026-12-20`);
check('detail course URL 인코딩 값', R.resolve('detail', '?course=ariji%20&date=2026-12-20'), `${SITE}/courses/ariji/?date=2026-12-20`);

/* 5) 잘못된 날짜는 코스 URL 만 (날짜 폐기) */
check('detail 날짜 형식 오류', R.resolve('detail', '?course=ariji&date=2026-12-2'), `${SITE}/courses/ariji/`);
check('detail 존재하지 않는 날짜', R.resolve('detail', '?course=ariji&date=2026-02-31'), `${SITE}/courses/ariji/`);
check('detail 날짜에 스크립트 시도', R.resolve('detail', '?course=ariji&date=' + encodeURIComponent('"><script>')), `${SITE}/courses/ariji/`);

/* 6) 미매칭 폴백 */
check('detail 알 수 없는 course → 홈', R.resolve('detail', '?course=unknown&date=2026-12-20'), `${SITE}/`);
check('detail course 없음 → 홈', R.resolve('detail', '?date=2026-12-20'), `${SITE}/`);
check('detail 옛 lat/lon 좌표 주소 → 홈', R.resolve('detail', '?lat=37.21&lon=127.55&name=test&date=2026-12-20'), `${SITE}/`);
check('detail id/slug/name 파라미터(옛 소스 미사용) → 홈', R.resolve('detail', '?id=ariji&slug=ariji&name=ariji'), `${SITE}/`);
check('detail 경로 주입 시도 → 홈', R.resolve('detail', '?course=' + encodeURIComponent('../admin')), `${SITE}/`);
check('detail 대문자 id(옛 소스 미허용) → 홈', R.resolve('detail', '?course=ARIJI'), `${SITE}/`);
check('detail 빈 course → 홈', R.resolve('detail', '?course=&date=2026-12-20'), `${SITE}/`);

/* 7) 157개 전 코스 1:1 매핑 */
let mapped = 0;
for (const id of R.COURSE_SLUGS) {
  const expected = `${SITE}/courses/${id}/`;
  if (R.resolve('detail', `?course=${encodeURIComponent(id)}`) === expected) mapped++;
  if (R.resolve('detail', `?course=${encodeURIComponent(id)}&date=2026-12-20`) === `${expected}?date=2026-12-20`) mapped++;
}
check('옛 157개 코스 detail 매핑(날짜 유무 2회씩)', mapped, R.COURSE_SLUGS.length * 2);

/* 8) HTML 껍데기 배선 확인 */
async function readLegacy(name) { return fs.readFile(path.join(DIR, name), 'utf8'); }
const indexHtml = await readLegacy('index.html');
const detailHtml = await readLegacy('detail.html');
const verthillHtml = await readLegacy('verthill-yeongjong.html');

for (const [name, html] of [['index.html', indexHtml], ['detail.html', detailHtml], ['verthill-yeongjong.html', verthillHtml]]) {
  check(`${name}: noindex 없음(canonical 과 엇갈리지 않도록)`, /<meta name="robots"[^>]*noindex/i.test(html), false);
  check(`${name}: canonical`, /<link rel="canonical"[^>]*href="https:\/\/golfnalssi\.com\//.test(html), true);
  check(`${name}: meta refresh`, /<meta http-equiv="refresh" content="0;url=https:\/\/golfnalssi\.com\//.test(html), true);
  check(`${name}: location.replace`, /location\.replace\(/.test(html), true);
}
check('index.html: canonical = 홈', /<link rel="canonical" href="https:\/\/golfnalssi\.com\/">/.test(indexHtml), true);
check('detail.html: 공통 매핑 스크립트', /<script src="legacy-redirect\.js"><\/script>/.test(detailHtml), true);
check('detail.html: 정적 canonical 폴백 = 홈', /<link rel="canonical" id="canon" href="https:\/\/golfnalssi\.com\/">/.test(detailHtml), true);
check('detail.html: resolve("detail") 호출', /GolfLegacyRedirect\.resolve\("detail", location\.search\)/.test(detailHtml), true);
check('verthill-yeongjong.html: 공통 매핑 스크립트', /<script src="legacy-redirect\.js"><\/script>/.test(verthillHtml), true);
check('verthill-yeongjong.html: 정적 canonical = /courses/verthill/', /<link rel="canonical" id="canon" href="https:\/\/golfnalssi\.com\/courses\/verthill\/">/.test(verthillHtml), true);
check('verthill-yeongjong.html: resolve("verthill") 호출', /GolfLegacyRedirect\.resolve\("verthill", location\.search\)/.test(verthillHtml), true);

/* 9) 문서 확인 */
const readme = await readLegacy('README.md');
check('README: GitHub Pages 301 미지원 명시', /서버측 301 리다이렉트를 지원하지 않으므로/.test(readme), true);
check('README: Cloudflare _redirects 쿼리 미지원 명시', /쿼리 파라미터별 매칭을 지원하지 않음/.test(readme), true);
check('_redirects 예시 파일 존재', await fs.access(path.join(DIR, '_redirects.cloudflare.example')).then(() => true).catch(() => false), true);

/* 10) 저장소 루트(옛 GitHub Pages 배포 위치)에 적용된 껍데기가 legacy-redirect/ 원본과 같은지 */
for (const f of ['index.html', 'detail.html', 'verthill-yeongjong.html', 'legacy-redirect.js']) {
  const src = await fs.readFile(path.join(DIR, f), 'utf8');
  const applied = await fs.readFile(path.join(ROOT, f), 'utf8').catch(() => null);
  check(`루트 ${f} = legacy-redirect/${f}`, applied === src, true);
}
check('루트 courses.js 제거(옛 브라우저 호출·옛 키)', await fs.access(path.join(ROOT, 'courses.js')).then(() => false).catch(() => true), true);

/* 결과 */
for (const c of cases) {
  if (!c.ok) console.error(`  ✗ ${c.name}\n      실제: ${c.actual}\n      기대: ${c.expected}`);
}
console.log(`[legacy-redirect 테스트] ${cases.length - failed}/${cases.length} 통과 · 옛 코스 ${R.COURSE_SLUGS.length}개 매핑 · 폴백 케이스 포함`);
if (failed) process.exitCode = 1;
