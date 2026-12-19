#!/usr/bin/env node
/**
 * 공유 미리보기(og:title/description)·공유 요약 한 줄 테스트 — Node 20+ · 외부 패키지 0개
 * 실행: node scripts/test-share.mjs   (먼저 node scripts/fetch-weather.mjs --fixture && node scripts/build-static.mjs)
 */
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V = require(path.join(ROOT, 'assets', 'forecast-view.js'));
const cases = [];
let failed = 0;
const check = (name, actual, expected) => { const ok = JSON.stringify(actual) === JSON.stringify(expected); if (!ok) failed++; cases.push({ name, ok, actual, expected }); };

/* 1) shareLine 형식 */
const kmaDay = { date: '2026-12-20', kma: { daily: { tmax: 7.4, tmin: -1.2, code: 2, pop: 18 }, hours: {} } };
const line = V.shareLine(kmaDay);
check('shareLine: 날짜(요일) 시작', /^12\/20\(일\)/.test(line), true);
check('shareLine: 빈 날 → 빈 문자열', V.shareLine({ date: '2026-12-20' }), '');
check("shareLine: '주의'·'특보'·'경보' 같은 특보성 표현 없음", /주의|특보|경보/.test(line), false);

/* 2) 빌드 산출물의 미리보기 태그 */
const dist = path.join(ROOT, 'dist');
const sky = await fs.readFile(path.join(dist, 'courses', 'skyhill', 'index.html'), 'utf8');
const meta = (html, prop) => (html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`)) || [])[1] || '';
const ogT = meta(sky, 'og:title'), ogD = meta(sky, 'og:description');
check('코스 og:title: 코스명 + 날씨', ogT.startsWith('제주 롯데스카이힐 CC 날씨'), true);
check('코스 og:title: 오늘 요약(날짜) 포함', /오늘 \d{1,2}\/\d{1,2}\(.\)/.test(ogT), true);
check('코스 og:description: 출처(기상청·MET) 표기', /자료: 기상청 단기예보·노르웨이 MET/.test(ogD), true);
check('코스 twitter:title = og:title', meta(sky, 'twitter:title'), ogT);
check('검색용 <title> 은 날씨 수치 없이 고정', /<title>제주 롯데스카이힐 CC 날씨 · 10일 예보 — 서귀포 \| 골프날씨<\/title>/.test(sky), true);
check("미리보기 문구에 특보성 표현 없음", /주의|특보|경보/.test(ogT + ogD), false);
check('공유 버튼 존재', /id="shareBtn"/.test(sky), true);
const home = await fs.readFile(path.join(dist, 'index.html'), 'utf8');
check('홈 og:title 은 기존 그대로', meta(home, 'og:title').startsWith('골프장 날씨 예보 — 전국'), true);

for (const c of cases) if (!c.ok) console.error(`  ✗ ${c.name}\n      실제: ${JSON.stringify(c.actual)}\n      기대: ${JSON.stringify(c.expected)}`);
console.log(`[공유 미리보기 테스트] ${cases.length - failed}/${cases.length} 통과 — shareLine 형식 · 코스 og 태그 · 출처 표기 · 특보성 표현 없음 · 공유 버튼`);
if (failed) process.exitCode = 1;
