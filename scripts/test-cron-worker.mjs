#!/usr/bin/env node
/** cron-worker/worker.js 테스트 — 실제 GitHub 호출 없이 fetch 를 흉내 내 요청 형식을 확인한다. */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = await import(pathToFileURL(path.join(ROOT, 'cron-worker', 'worker.js')).href);
const cases = []; let failed = 0;
const check = (n, a, e) => { const ok = JSON.stringify(a) === JSON.stringify(e); if (!ok) failed++; cases.push({ n, ok, a, e }); };

let seen = null;
const ok204 = async (url, init) => { seen = { url, init }; return new Response(null, { status: 204 }); };
const r1 = await W.dispatch({ GITHUB_TOKEN: 'test-token' }, 'test', ok204);
check('성공(204) 처리', r1, { ok: true, status: 204 });
check('요청 주소', seen.url, 'https://api.github.com/repos/jakeem-Kim/jeju-golf-weather/actions/workflows/update-and-deploy.yml/dispatches');
check('POST', seen.init.method, 'POST');
check('Bearer 토큰 헤더', seen.init.headers.Authorization, 'Bearer test-token');
check('User-Agent 있음(GitHub API 필수)', !!seen.init.headers['User-Agent'], true);
check('본문 ref=main', JSON.parse(seen.init.body), { ref: 'main' });

const r2 = await W.dispatch({}, 'test', ok204);
check('토큰 없으면 호출하지 않음', r2.reason, 'no-token');
const r3 = await W.dispatch({ GITHUB_TOKEN: 'x' }, 'test', async () => new Response('{"message":"Bad credentials"}', { status: 401 }));
check('실패 응답 상태 전달', [r3.ok, r3.status], [false, 401]);

let waited = null;
await W.default.scheduled({ cron: '17 2,5,8,11,14,17,20,23 * * *' }, {}, { waitUntil: p => { waited = p; } });
check('scheduled → waitUntil 로 실행 요청', (await waited).reason, 'no-token');
const res = await W.default.fetch(new Request('https://example.workers.dev/?run=1'));
check('공개 주소 요청(fetch)으로는 실행 안 함', [res.status, /예약 실행 전용/.test(await res.text())], [200, true]);

for (const c of cases) if (!c.ok) console.error(`  ✗ ${c.n}\n      실제: ${JSON.stringify(c.a)}\n      기대: ${JSON.stringify(c.e)}`);
console.log(`[크론 Worker 테스트] ${cases.length - failed}/${cases.length} 통과 — 요청 형식 · 토큰 없음 · 실패 응답 · scheduled · 공개 요청 무시`);
if (failed) process.exitCode = 1;
