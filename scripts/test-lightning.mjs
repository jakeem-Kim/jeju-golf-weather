#!/usr/bin/env node
/**
 * 낙뢰 위험 표시 테스트 — Node 20+ · 외부 패키지 0개
 *
 * 실행: node scripts/test-lightning.mjs
 *
 * 배경: 기상청 단기예보(kmaToWmo)는 뇌우(95+) 코드를 만들지 못한다.
 *       그래서 같은 날짜·시간대 MET 예보의 thunder 신호로 보완하고,
 *       MET 신호도 없으면 "낮음"이 아니라 "확인 불가(기상청 단기예보 미제공)"로 표시해야 한다.
 *
 * 검증 케이스
 *   (a) 기상청 구간 + 같은 날짜·시간대 MET thunder 있음 → 높음 (주의/높음) 표시
 *   (b) 기상청 구간 + MET thunder 없음/누락            → "낮음" 0건, 확인 불가(기상청 단기예보 미제공) 표시
 *   (c) MET 전용 구간(4~10일)                         → 기존대로 thunder 여부에 따라 높음/낮음
 *   + 상세 카드 · 10일 표 · 시간대별 표 · 출처 비교 · FAQ · fixture 전수 검사
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCourseFaq } from './build-static.mjs';
import { buildFixtureForecast, kstToday, addDays } from './lib/fixture.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const Lib = require(path.join(ROOT, 'assets', 'courses.js'));
const View = require(path.join(ROOT, 'assets', 'forecast-view.js'));
const { PLAY_HOURS, GOLF_COURSES } = Lib;

let total = 0, failed = 0;
const results = [];
function check(name, actual, expected) {
  total++;
  const ok = typeof expected === 'function' ? !!expected(actual) : actual === expected;
  results.push({ name, ok, actual, expected });
  if (!ok) failed++;
}
const has = (s, sub) => typeof s === 'string' && s.includes(sub);
const rowOf = (html, date) => {
  const m = html.match(new RegExp(`<tr[^>]*data-date="${date}"[^>]*>[\\s\\S]*?<\\/tr>`));
  return m ? m[0] : '';
};

/* ── fixture 제작 헬퍼 ─────────────────────────────────────── */
function kmaBlock({ code = 63, pop = 70, thunderHour = null } = {}) {
  const hours = {};
  for (const h of PLAY_HOURS) {
    hours[h] = {
      temp: 4 + (h === 13 ? 3 : 0), pop, pcp: code >= 61 ? 0.3 : 0,
      wind: 8, wdir: 270, rh: 70, code: thunderHour === h ? 95 : code
    };
  }
  return {
    daily: { tmax: 9, tmin: 1, pop, precip: 1.2, wind: 14, code, repTemp: 7 },
    hours
  };
}
function metBlock({ span = 1, thunderHours = [], symbolOnlyHours = [] } = {}) {
  const hs = span === 1 ? Array.from({ length: 24 }, (_, h) => h) : [0, 6, 12, 18];
  const slots = hs.map(h => {
    const th = thunderHours.includes(h);
    const symTh = symbolOnlyHours.includes(h);
    return {
      hour: h, span, temp: 5, rh: 70, wind: 9, wdir: 250,
      code: th ? 95 : (symTh ? 63 : 2),
      symbol: th ? 'rainandthunder_day' : (symTh ? 'heavyrainandthunder_night' : 'partlycloudy_day'),
      precip: 0
    };
  });
  const rep = slots.find(s => s.hour <= 13 && s.hour + s.span > 13) || slots[0];
  return {
    daily: { tmax: 8, tmin: 2, pop: null, precip: 0, wind: 12, code: rep.code },
    slots
  };
}
function mkDay(date, kma, met) {
  const d = { date };
  if (kma) d.kma = kma;
  if (met) d.met = met;
  return d;
}
function mkRec(days) {
  return {
    id: 'ariji', updatedAt: '2026-12-19T00:00:00.000Z',
    kmaIssued: { baseDate: '20261219', baseTime: '0800', label: '12-19 08:00', iso: '2026-12-18T23:00:00.000Z' },
    metUpdatedAt: '2026-12-18T23:00:00.000Z', metLabel: '12-19 08:00',
    days
  };
}
const course = GOLF_COURSES.find(c => c.id === 'ariji');
const TODAY = '2026-12-19';

/* ── 테스트 데이터 ─────────────────────────────────────────── */
const days = [
  /* (a1) 기상청 구간 + MET thunder(코드 95) 14시 → 높음 */
  mkDay('2026-12-19', kmaBlock({ code: 63 }), metBlock({ span: 1, thunderHours: [14] })),
  /* (a2) 기상청 구간 + MET symbol 에만 thunder(코드 63) 15시 → 높음 */
  mkDay('2026-12-20', kmaBlock({ code: 63 }), metBlock({ span: 1, symbolOnlyHours: [15] })),
  /* (b1) 기상청 구간 + MET thunder 없음 → 확인 불가 */
  mkDay('2026-12-21', kmaBlock({ code: 2 }), metBlock({ span: 1 })),
  /* (b2) 기상청 구간 + MET 누락 → 확인 불가 */
  mkDay('2026-12-22', kmaBlock({ code: 2 })),
  /* (c1) MET 전용 구간 + thunder → 높음 */
  mkDay('2026-12-23', null, metBlock({ span: 6, thunderHours: [12] })),
  /* (c2) MET 전용 구간 + thunder 없음 → 낮음 */
  mkDay('2026-12-24', null, metBlock({ span: 6 }))
];
const rec = mkRec(days);
const summary = d => View.daySummary(days.find(x => x.date === d));

/* ── (a) 기상청 구간 + MET thunder 있음 → 높음 ────────────── */
{
  const s = summary('2026-12-19');
  check('(a1) primary = 기상청', s.primary.source, 'kma');
  check('(a1) 낙뢰 위험 = 높음', s.lightning.tag, '높음');
  check('(a1) 낙뢰 cls = high', s.lightning.cls, 'high');
  check('(a1) 문구에 MET 뇌우 신호 포함', s.lightning.txt, t => has(t, 'MET 뇌우 신호 있음') && has(t, '14시'));
  check('(a1) 기상청 코드만으로는 thunder 없음(버그 재현 조건)', s.kma.hasKmaThunder, false);
  check('(a1) MET 신호 감지', s.kma.metThunder, true);

  const card = View.renderForecastCard(rec, '2026-12-19', { today: TODAY, course });
  check('(a1) 상세 카드: 낙뢰 위험 높음 태그', card.includes('<span>낙뢰 위험 <span class="tag">높음</span></span>'), true);
  check('(a1) 상세 카드: MET 뇌우 신호 문구', has(card, 'MET 뇌우 신호 있음'), true);
  check('(a1) 시간대별 표: 14시 ⚡ 표시', /<tr class="hour thunder"><th scope="row">14시<\/th><td>[^<]*<span class="ltag high"[^>]*>⚡<\/span>/.test(card), true);
  check('(a1) 시간대별 표: 낙뢰 안내에 높음', has(card, '낙뢰 높음'), true);
  check('(a1) 출처 비교: MET 낙뢰 있음 / 기상청 미제공', has(card, '<span class="ltag high">있음</span>') && has(card, '<span class="ltag unknown">미제공</span>'), true);

  const tbl = View.renderDailyTable(rec, TODAY, '2026-12-19');
  check('(a1) 10일 표: 해당 날짜 행 낙뢰 높음', has(rowOf(tbl, '2026-12-19'), '<span class="ltag high">높음</span>'), true);

  const faq = buildCourseFaq(course, rec, '2026-12-19');
  check('(a1) FAQ: 낙뢰 위험은 높음(…MET 뇌우 신호 있음…)', faq[0].a, t => has(t, '낙뢰 위험은 높음(') && has(t, 'MET 뇌우 신호 있음'));
  check('(a1) FAQ: "낙뢰 위험은 낮음" 없음', has(faq[0].a, '낙뢰 위험은 낮음'), false);

  /* (a2) symbol 에만 thunder */
  const s2 = summary('2026-12-20');
  check('(a2) symbol thunder → 높음', s2.lightning.tag, '높음');
  check('(a2) symbol thunder 시간(15시) 문구', s2.lightning.txt, t => has(t, '15시'));
  const card2 = View.renderForecastCard(rec, '2026-12-20', { today: TODAY, course });
  check('(a2) 시간대별 표: 15시 ⚡', /<tr class="hour thunder"><th scope="row">15시<\/th>/.test(card2), true);
}

/* ── (b) 기상청 구간 + MET 없음/누락 → 낮음 0건, 확인 불가 ── */
{
  const s = summary('2026-12-21');
  check('(b1) 낙뢰 위험 = 확인 불가', s.lightning.tag, '확인 불가');
  check('(b1) 낙뢰 cls = unknown', s.lightning.cls, 'unknown');
  check('(b1) 문구: 기상청 단기예보 미제공 + MET 뇌우 신호 없음', s.lightning.txt, t => has(t, '기상청 단기예보 미제공') && has(t, 'MET 뇌우 신호 없음'));
  check('(b1) 낮음 아님', s.lightning.tag === '낮음' || s.lightning.level === 'low', false);

  const card = View.renderForecastCard(rec, '2026-12-21', { today: TODAY, course });
  check('(b1) 상세 카드: 낙뢰 위험 확인 불가 태그', card.includes('<span>낙뢰 위험 <span class="tag">확인 불가</span></span>'), true);
  check('(b1) 상세 카드: 낙뢰 위험 태그에 "낮음" 0건', card.includes('<span>낙뢰 위험 <span class="tag">낮음</span>'), false);
  check('(b1) 시간대별 표: 낙뢰 확인 불가 안내', has(card, '낙뢰 확인 불가') && has(card, '기상청 단기예보 미제공 · MET 뇌우 신호 없음'), true);
  check('(b1) 출처 비교: 기상청 낙뢰 미제공', has(card, '<span class="ltag unknown">미제공</span>'), true);

  const tbl = View.renderDailyTable(rec, TODAY, '2026-12-21');
  const row = rowOf(tbl, '2026-12-21');
  check('(b1) 10일 표: 확인 불가 표시', has(row, '<span class="ltag unknown">확인 불가</span>'), true);
  check('(b1) 10일 표: 낮음 0건', has(row, '낮음'), false);

  const faq = buildCourseFaq(course, rec, '2026-12-21');
  check('(b1) FAQ: 낙뢰 위험은 확인 불가(…)', faq[0].a, t => has(t, '낙뢰 위험은 확인 불가(') && has(t, '기상청 단기예보 미제공'));
  check('(b1) FAQ: "낙뢰 위험은 낮음" 0건', has(faq[0].a, '낙뢰 위험은 낮음'), false);

  const s2 = summary('2026-12-22');
  check('(b2) MET 누락 → 확인 불가', s2.lightning.tag, '확인 불가');
  check('(b2) 문구: MET 자료 없음', s2.lightning.txt, t => has(t, '기상청 단기예보 미제공') && has(t, 'MET 자료 없음'));
  const faq2 = buildCourseFaq(course, rec, '2026-12-22');
  check('(b2) FAQ: 확인 불가 + MET 자료 없음', faq2[0].a, t => has(t, '낙뢰 위험은 확인 불가(') && has(t, 'MET 자료 없음'));
  const card2 = View.renderForecastCard(rec, '2026-12-22', { today: TODAY, course });
  check('(b2) 시간대별 표: "MET 자료 없음" 안내', has(card2, '기상청 단기예보 미제공 · MET 자료 없음'), true);
}

/* ── (c) MET 전용 구간 → 기존대로 thunder 여부에 따라 표시 ── */
{
  const s = summary('2026-12-23');
  check('(c1) primary = MET', s.primary.source, 'met');
  check('(c1) MET thunder → 높음', s.lightning.tag, '높음');
  const card = View.renderForecastCard(rec, '2026-12-23', { today: TODAY, course });
  check('(c1) 상세 카드: 낙뢰 높음', card.includes('<span>낙뢰 위험 <span class="tag">높음</span></span>'), true);
  check('(c1) 시간대별 표(MET): ⚡ 표시', /<tr class="hour thunder"><th scope="row">12–18시<\/th>/.test(card), true);
  const tbl = View.renderDailyTable(rec, TODAY, '2026-12-23');
  check('(c1) 10일 표: 높음', has(rowOf(tbl, '2026-12-23'), '<span class="ltag high">높음</span>'), true);
  const faq = buildCourseFaq(course, rec, '2026-12-23');
  check('(c1) FAQ: 낙뢰 위험은 높음', faq[0].a, t => has(t, '낙뢰 위험은 높음(') && has(t, '뇌우(낙뢰) 예보'));

  const s2 = summary('2026-12-24');
  check('(c2) MET thunder 없음 → 낮음', s2.lightning.tag, '낮음');
  check('(c2) cls = low', s2.lightning.cls, 'low');
  const card2 = View.renderForecastCard(rec, '2026-12-24', { today: TODAY, course });
  check('(c2) 상세 카드: 낙뢰 낮음', card2.includes('<span>낙뢰 위험 <span class="tag">낮음</span></span>'), true);
  const tbl2 = View.renderDailyTable(rec, TODAY, '2026-12-24');
  check('(c2) 10일 표: 낮음', has(rowOf(tbl2, '2026-12-24'), '<span class="ltag low">낮음</span>'), true);
  const faq2 = buildCourseFaq(course, rec, '2026-12-24');
  check('(c2) FAQ: 낙뢰 위험은 낮음(MET 기준)', faq2[0].a, t => has(t, '낙뢰 위험은 낮음(') && has(t, 'MET 기상코드 기준'));
}

/* ── 감지 함수 단위 확인 ───────────────────────────────────── */
check('isThunderSlot: symbol thunder(코드 63)', View.isThunderSlot({ symbol: 'heavyrainandthunder_night', code: 63 }), true);
check('isThunderSlot: 코드 95(symbol 없음)', View.isThunderSlot({ symbol: null, code: 95 }), true);
check('isThunderSlot: 일반 흐림', View.isThunderSlot({ symbol: 'partlycloudy_day', code: 2 }), false);

/* ── fixture 전수(157코스×10일) 검사 ───────────────────────── */
{
  const fx = buildFixtureForecast(new Date('2026-12-19T02:00:00Z'));
  let kmaDays = 0, kmaLow = 0, kmaHigh = 0, kmaUnknown = 0, metDays = 0, metLow = 0, metHigh = 0;
  for (const id of Object.keys(fx.courses)) {
    for (const d of fx.courses[id].days) {
      const s = View.daySummary(d);
      if (!s || !s.primary || !s.lightning) continue;
      if (s.primary.source === 'kma') {
        kmaDays++;
        if (s.lightning.tag === '낮음') kmaLow++;
        else if (s.lightning.tag === '높음') kmaHigh++;
        else kmaUnknown++;
      } else {
        metDays++;
        if (s.lightning.tag === '낮음') metLow++;
        else if (s.lightning.tag === '높음') metHigh++;
      }
    }
  }
  check(`fixture 전수: 기상청 구간 ${kmaDays}일 중 낙뢰 '낮음' 0건`, kmaLow, 0);
  check('fixture 전수: 기상청 구간에 높음(높음) 사례 존재', kmaHigh > 0, true);
  check('fixture 전수: 기상청 구간에 확인 불가 사례 존재', kmaUnknown > 0, true);
  check('fixture 전수: MET 전용 구간 검사함', metDays > 0, true);
  check('fixture 전수: MET 전용 구간 높음/낮음 모두 존재', metHigh > 0 && metLow > 0, true);
}

/* ── 결과 ──────────────────────────────────────────────────── */
for (const r of results) {
  if (!r.ok) console.error(`  ✗ ${r.name}\n      실제: ${JSON.stringify(r.actual)}\n      기대: ${JSON.stringify(r.expected)}`);
}
console.log(`[낙뢰 위험 테스트] ${total - failed}/${total} 통과 — (a) 기상청+MET thunder→높음 · (b) 기상청+MET 없음→확인 불가(낮음 0건) · (c) MET 전용 정상`);
if (failed) process.exitCode = 1;
