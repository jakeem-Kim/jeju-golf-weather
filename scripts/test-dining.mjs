#!/usr/bin/env node
/**
 * 주변 식당 데이터(scripts/lib/dining.mjs · content/dining.json) 테스트 — Node 20+ · 외부 패키지 0개
 * 실행: node scripts/test-dining.mjs
 *  - 검증 규칙(필수 항목·금지 필드·광고 슬롯 중복·기간 종료·확인일)
 *  - 렌더링(광고 분리·'광고' 표시·rel 속성·확인일·이동 링크) · 이동 페이지
 *  - 샘플 데이터로 실제 빌드(DINING_FILE) → 코스 페이지 섹션·/go/ 페이지·robots 확인
 *  - 저장소의 content/dining.json 자체도 검증 통과해야 함
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateDining, renderDiningSection, buildGoPages, goPath } from './lib/dining.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TODAY = '2026-12-19';
const COURSES = ['skyhill', 'volcano'];
const cases = [];
let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  cases.push({ name, ok, actual, expected });
}
const base = (o = {}) => ({
  id: 'haejang-a', name: '해장국집 A', meal: ['breakfast'], driveMin: 8,
  mapUrl: 'https://map.naver.com/p/entry/place/000', tel: '064-123-4567', note: '새벽 5시 영업',
  sources: ['https://map.naver.com/p/entry/place/000'], verifiedAt: '2026-12-10', ...o
});
const v = (courses, extra = {}) => validateDining({ version: 1, courses, ...extra }, COURSES, TODAY);

/* 1) 정상 데이터 */
const ok = v({ skyhill: [base(), base({ id: 'lunch-b', name: '점심 B', meal: ['lunch', 'dinner'], driveMin: 12, tel: '' })] });
check('정상: problems 없음', ok.problems, []);
check('정상: 식당 2곳', ok.total, 2);
check('정상: 무료 큐레이션 2 · 광고 0', [ok.byCourse.skyhill.curated.length, ok.byCourse.skyhill.sponsored.length], [2, 0]);

/* 2) 검증 실패 케이스 */
const has = (r, re) => r.problems.some(p => re.test(p));
check('없는 코스 id → 실패', has(v({ nowhere: [base()] }), /없는 코스 id/), true);
check('version 누락 → 실패', has(validateDining({ courses: {} }, COURSES, TODAY), /version/), true);
check('사진 필드 → 실패', has(v({ skyhill: [base({ photo: 'https://x/y.jpg' })] }), /싣지 않는 필드\(photo\)/), true);
check('평점 필드 → 실패', has(v({ skyhill: [base({ rating: 4.5 })] }), /rating/), true);
check('id 중복 → 실패', has(v({ skyhill: [base(), base()] }), /id 중복/), true);
check('meal 오타 → 실패', has(v({ skyhill: [base({ meal: ['brunch'] })] }), /meal/), true);
check('mapUrl http → 실패', has(v({ skyhill: [base({ mapUrl: 'http://map.naver.com/x' })] }), /mapUrl/), true);
check('tel 형식 오류 → 실패', has(v({ skyhill: [base({ tel: '12345' })] }), /tel/), true);
check('출처 없음 → 실패', has(v({ skyhill: [base({ sources: [] })] }), /sources/), true);
check('확인일 미래 → 실패', has(v({ skyhill: [base({ verifiedAt: '2027-01-01' })] }), /미래/), true);
check('확인일 형식 오류 → 실패', has(v({ skyhill: [base({ verifiedAt: '2026-13-01' })] }), /verifiedAt/), true);
check('광고인데 sponsorUntil 없음 → 실패', has(v({ skyhill: [base({ sponsored: true })] }), /sponsorUntil/), true);
check('같은 시간대 광고 2곳 → 실패(슬롯 1곳)', has(v({ skyhill: [
  base({ id: 'ad1', sponsored: true, sponsorUntil: '2027-01-31' }),
  base({ id: 'ad2', sponsored: true, sponsorUntil: '2027-01-31' })] }), /광고 슬롯 중복/), true);
check('inquiryUrl 형식 오류 → 실패', has(v({}, { inquiryUrl: 'http://x' }), /inquiryUrl/), true);

/* 3) 경고(노출은 유지 또는 제외) */
const stale = v({ skyhill: [base({ verifiedAt: '2026-09-01' })] });
check('확인일 60일 초과 → 경고만, 노출 유지', [stale.problems.length, stale.warnings.length > 0, stale.total], [0, true, 1]);
const expired = v({ skyhill: [base({ id: 'ad', sponsored: true, sponsorUntil: '2026-12-01' })] });
check('광고 기간 종료 → 경고 + 노출 안 함', [expired.problems.length, expired.warnings.length > 0, expired.total], [0, true, 0]);

/* 4) 렌더링 */
const mixed = v({ skyhill: [base(), base({ id: 'ad-dinner', name: '저녁 광고집', meal: ['dinner'], sponsored: true, sponsorUntil: '2027-02-28' })] });
const html = renderDiningSection({ id: 'skyhill', name: '롯데스카이힐' }, mixed.byCourse.skyhill, 'mailto:hello@example.com');
check('데이터 없으면 섹션 없음', renderDiningSection({ id: 'x', name: 'x' }, undefined, ''), '');
check('광고는 별도 박스(dining-ad)', /class="dining-ad"/.test(html), true);
check('광고 박스 안에만 광고 항목', (() => {
  const adBox = html.split('class="dining-ad"')[1].split('</div>')[0];
  const curated = html.split('class="dining-curated"')[1] || '';
  return adBox.includes('저녁 광고집') && !curated.includes('저녁 광고집');
})(), true);
check("광고 항목에 '광고' 배지", /is-ad[\s\S]*?ad-badge">광고/.test(html), true);
check('광고 링크 rel=sponsored', /href="\/go\/skyhill\/ad-dinner\/map\/" rel="sponsored nofollow"/.test(html), true);
check('무료 큐레이션 링크 rel=nofollow', /href="\/go\/skyhill\/haejang-a\/map\/" rel="nofollow"/.test(html), true);
check('확인일 표시', /정보 확인일 2026-12-10/.test(html), true);
check('방문 전 확인 문구', /방문 전에 확인하세요/.test(html), true);
check('광고 고지 문구', /광고비를 받고 노출/.test(html), true);
check('문의 링크(설정 시)', /입점·제휴 문의/.test(html), true);
check('문의 링크(미설정 시 없음)', /입점·제휴 문의/.test(renderDiningSection({ id: 'skyhill', name: 'x' }, ok.byCourse.skyhill, '')), false);
const hz = v({ skyhill: [base({ hours: '06:00~15:00', closed: '수요일' })] });
check('hours·closed: 검증 통과', hz.problems, []);
const hzHtml = renderDiningSection({ id: 'skyhill', name: 'x' }, hz.byCourse.skyhill, '');
check('hours 표시', /06:00~15:00/.test(hzHtml), true);
check('휴무일 표시', /수요일 휴무/.test(hzHtml), true);
check('hours 41자 → 실패', has(v({ skyhill: [base({ hours: 'x'.repeat(41) })] }), /hours/), true);
check('HTML 이스케이프', /&lt;b&gt;/.test(renderDiningSection({ id: 'skyhill', name: 'x' }, v({ skyhill: [base({ name: '<b>집' })] }).byCourse.skyhill, '')), true);

/* 5) 이동 페이지 */
const pages = buildGoPages(ok.byCourse);
const rels = pages.map(p => p.rel).sort();
check('이동 페이지: 지도 2 + 전화 1(전화 없는 곳 제외)', rels, ['go/skyhill/haejang-a/map/index.html', 'go/skyhill/haejang-a/tel/index.html', 'go/skyhill/lunch-b/map/index.html']);
const tel = pages.find(p => p.rel.includes('/tel/')).html;
check('전화 이동: tel: 하이픈 제거', /tel:0641234567/.test(tel), true);
check('이동 페이지 noindex', pages.every(p => /noindex,nofollow/.test(p.html)), true);
check('goPath 형식', goPath('skyhill', 'a', 'map'), '/go/skyhill/a/map/');

/* 6) 저장소 content/dining.json 자체 검증 */
const repoRaw = JSON.parse(await fs.readFile(path.join(ROOT, 'content', 'dining.json'), 'utf8'));
const courseIds = (await import(path.join(ROOT, 'assets', 'courses.js'))).default.GOLF_COURSES.map(c => c.id);
check('content/dining.json 검증 통과', validateDining(repoRaw, courseIds, TODAY).problems, []);

/* 7) 샘플 데이터로 실제 빌드 */
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dining-'));
const sample = { version: 1, inquiryUrl: 'mailto:hello@example.com', courses: mixed.byCourse ? { skyhill: [base(), base({ id: 'ad-dinner', name: '저녁 광고집', meal: ['dinner'], sponsored: true, sponsorUntil: '2027-02-28' })] } : {} };
const sampleFile = path.join(tmp, 'dining.json');
await fs.writeFile(sampleFile, JSON.stringify(sample));
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch-weather.mjs'), '--fixture'], { cwd: ROOT, stdio: 'ignore' });
let out = '';
try {
  out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-static.mjs')], { cwd: ROOT, env: { ...process.env, DINING_FILE: sampleFile }, encoding: 'utf8' });
} catch (e) { out = String(e.stdout || '') + String(e.stderr || ''); }
const dist = path.join(ROOT, 'dist');
const sky = await fs.readFile(path.join(dist, 'courses', 'skyhill', 'index.html'), 'utf8');
const vol = await fs.readFile(path.join(dist, 'courses', 'volcano', 'index.html'), 'utf8');
check('빌드: 검증 OK', /\[검증\][^\n]*OK/.test(out), true);
check('빌드: [식당] 요약 줄', /\[식당\] 코스 1곳 · 식당 2곳 · 이동 페이지 4장/.test(out), true);
check('빌드: skyhill 에 식당 섹션', /class="panel-block dining"/.test(sky), true);
check('빌드: 데이터 없는 volcano 엔 섹션 없음', /class="panel-block dining"/.test(vol), false);
check('빌드: /go/ 이동 페이지 생성', await fs.access(path.join(dist, 'go', 'skyhill', 'ad-dinner', 'map', 'index.html')).then(() => true).catch(() => false), true);
check('빌드: robots.txt 에 Disallow: /go/', /Disallow: \/go\//.test(await fs.readFile(path.join(dist, 'robots.txt'), 'utf8')), true);
const sm = await fs.readFile(path.join(dist, 'sitemap-all.xml'), 'utf8');
check('빌드: sitemap 에 /go/ 없음', /\/go\//.test(sm), false);
await fs.rm(tmp, { recursive: true, force: true });

for (const c of cases) {
  if (!c.ok) console.error(`  ✗ ${c.name}\n      실제: ${JSON.stringify(c.actual)}\n      기대: ${JSON.stringify(c.expected)}`);
}
console.log(`[식당 데이터 테스트] ${cases.length - failed}/${cases.length} 통과 — 검증 규칙 · 광고 분리/표시 · 이동 페이지 · 샘플 빌드 · 저장소 데이터`);
if (failed) process.exitCode = 1;
