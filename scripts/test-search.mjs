#!/usr/bin/env node
/**
 * 홈 골프장 검색(assets/search.js) 테스트 — Node 20+ · 외부 패키지 0개
 * 실행: node scripts/test-search.mjs
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Lib = require(path.join(ROOT, 'assets', 'courses.js'));
const S = require(path.join(ROOT, 'assets', 'search.js'));

const INDEX = S.buildIndex(Lib.GOLF_COURSES);
const cases = [];
let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  cases.push({ name, ok, actual, expected });
}
const top = (q) => (S.search(INDEX, q, 1)[0] || {}).course?.id || null;
const ids = (q, n) => S.search(INDEX, q, n).map(r => r.course.id);

/* 1) 정규화 */
check('normalize: 공백·대소문자', S.normalize(' 한양 CC '), '한양cc');
check('normalize: 컨트리클럽 → cc', S.normalize('한양 컨트리클럽'), '한양cc');
check('normalize: 씨씨 → cc', S.normalize('한양씨씨'), '한양cc');
check('normalize: 골프클럽 → gc', S.normalize('블루헤런 골프클럽'), '블루헤런gc');
check('normalize: 골프장 제거', S.normalize('한양골프장'), '한양');
check('choseong: 한글·영숫자', S.choseong('클럽72'), 'ㅋㄹ72');

/* 2) 이름 검색·표기 차이 */
check('나인브릿지 → ninebridge', top('나인브릿지'), 'ninebridge');
check('한양 컨트리클럽 → hanyang', top('한양 컨트리클럽'), 'hanyang');
check('한양씨씨 → hanyang', top('한양씨씨'), 'hanyang');
check('블루헤런 골프클럽 → blueheron', top('블루헤런 골프클럽'), 'blueheron');
check('괄호 별칭 스카이72 → club72', top('스카이72'), 'club72');
check('영문 id ninebridge', top('ninebridge'), 'ninebridge');
check('대문자 NINEBRIDGE', top('NINEBRIDGE'), 'ninebridge');

/* 3) 순위: 정확 > 앞부분 > 포함 */
check('88 → 88CC 가 1순위(정확 일치)', top('88'), 'cc88');
check('베르힐 → verthill(앞부분 일치)', top('베르힐'), 'verthill');

/* 4) 초성: 이름에만 적용 */
check('ㄴㅇㅂㄹㅈ → ninebridge', top('ㄴㅇㅂㄹㅈ'), 'ninebridge');
check('ㅅㅋㅇㅎ → skyhill', top('ㅅㅋㅇㅎ'), 'skyhill');
const jejuByCho = S.search(INDEX, 'ㅈㅈ').map(r => r.course);
check('ㅈㅈ 초성은 지역(제주)으로 매칭하지 않음', jejuByCho.every(c => S.choseong(c.name).includes('ㅈㅈ')), true);

/* 5) 지역 검색·여러 단어 */
const yongin = S.search(INDEX, '용인');
check('용인 → 결과 있음', yongin.length > 0, true);
check('용인 → 모두 지역/주소에 용인 포함', yongin.every(r => /용인/.test(`${r.course.region} ${r.course.addr}`) || /용인/.test(r.course.name)), true);
check('골프존 화랑 → gzhwarang(단어별 일치)', top('골프존 화랑'), 'gzhwarang');
check('용인 골드 → gold(이름+지역)', top('용인 골드'), 'gold');

/* 6) 빈 입력·결과 없음·개수 제한 */
check('빈 문자열 → []', S.search(INDEX, '   '), []);
check('결과 없음 → []', S.search(INDEX, 'zzzzqq'), []);
check('limit 8', ids('cc', 8).length, 8);

/* 7) 모든 코스가 자기 이름으로 1순위 검색됨 */
const misses = Lib.GOLF_COURSES.filter(c => top(c.name) !== c.id).map(c => c.name);
check(`전체 ${Lib.GOLF_COURSES.length}곳: 정확한 이름 → 해당 코스 1순위`, misses, []);

for (const c of cases) {
  if (!c.ok) console.error(`  ✗ ${c.name}\n      실제: ${JSON.stringify(c.actual)}\n      기대: ${JSON.stringify(c.expected)}`);
}
console.log(`[검색 테스트] ${cases.length - failed}/${cases.length} 통과 — 정규화 · 표기 차이 · 순위 · 초성(이름 전용) · 지역/여러 단어 · 전체 코스 자기 이름 1순위`);
if (failed) process.exitCode = 1;
