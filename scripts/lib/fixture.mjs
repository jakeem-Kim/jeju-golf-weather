/**
 * 검증용 고정 샘플 예보 생성기 (네트워크·API 키 없이 빌드 파이프라인을 시험하기 위한 것)
 * - 실제 발표값이 아니며 forecast.fixture = true 로 표시됩니다.
 * - 같은 날짜(now)와 코스 id에 대해 항상 같은 값을 만듭니다(결정적).
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Lib = require('../../assets/courses.js');
const { GOLF_COURSES, PLAY_HOURS, kmaToWmo, metSymbolToWmo, kmaBaseDateTime, metKST } = Lib;

const pad2 = n => String(n).padStart(2, '0');

/** KST 기준 오늘 날짜 (YYYY-MM-DD) */
export function kstToday(now = new Date()) {
  const t = new Date(now.getTime() + 9 * 3600 * 1000);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}
export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
export function kstLabel(dateStr) {
  // '2026-12-19' → '12-19'
  return dateStr ? dateStr.slice(5).replace('-', '-') : '';
}

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r1 = v => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function skyFamily(code, rng) {
  if (code >= 95) return code;
  if (code >= 61) return rng() < 0.25 ? 80 : code;
  if (code === 45) return rng() < 0.5 ? 45 : 3;
  return rng() < 0.25 ? 3 : code; // 구름이 조금씩 섞이도록
}

function dayPlan(rng, lat) {
  const tmaxBase = 4 + (36.5 - lat) * 0.9;
  const tmax = Math.round(tmaxBase + (rng() - 0.5) * 3.5);
  const tmin = tmax - Math.round(6 + Math.max(0, lat - 33) * 0.12 + rng() * 2.5);
  const r = rng();
  let code;
  if (r < 0.34) code = 0;
  else if (r < 0.58) code = 1;
  else if (r < 0.86) code = 2;
  else code = 3;
  if (rng() < 0.16) code = tmax > 2 ? 61 : 71;
  if (rng() < 0.03) code = 95;
  let pop;
  if (code >= 95) pop = 70;
  else if (code >= 61) pop = 50 + Math.round(rng() * 40);
  else if (code === 3) pop = 15 + Math.round(rng() * 25);
  else if (code === 2) pop = 5 + Math.round(rng() * 25);
  else pop = Math.round(rng() * 12);
  const wind = 6 + Math.round(rng() * 14);
  const wdir = Math.round(rng() * 360);
  return { tmax, tmin, code, pop, wind, wdir, rhBase: 45 + Math.round(rng() * 30) };
}

function tempAt(plan, hour) {
  // 06시 최저 부근 → 14시 최고 부근 → 19시 완만한 하강
  const curve = Math.sin(Math.PI * clamp((hour - 5) / 16, 0, 1));
  return r1(plan.tmin + (plan.tmax - plan.tmin) * curve);
}

function hourlyCode(plan, hour, rng) {
  let code = plan.code;
  if (plan.code >= 61 && (hour < 9 || hour >= 17) && rng() < 0.45) code = plan.code === 71 ? 3 : 3;
  return skyFamily(code, rng);
}

export function buildFixtureForecast(now = new Date()) {
  const today = kstToday(now);
  const dates = Array.from({ length: 10 }, (_, i) => addDays(today, i));
  const base = kmaBaseDateTime(now);
  const kmaIso = (() => {
    const y = +base.base_date.slice(0, 4), m = +base.base_date.slice(4, 6), d = +base.base_date.slice(6, 8);
    const h = +base.base_time.slice(0, 2);
    return new Date(Date.UTC(y, m - 1, d, h, 0, 0) - 9 * 3600 * 1000).toISOString();
  })();
  const metUpdated = new Date(Math.floor((now.getTime() - 2 * 3600 * 1000) / 3600000) * 3600000);
  const metK = metKST(metUpdated.toISOString());

  const courses = {};
  for (const c of GOLF_COURSES) {
    const rng = mulberry32(hashStr(c.id) ^ 0x9e3779b9);
    const plans = dates.map(() => dayPlan(rng, c.lat));
    const days = dates.map((date, di) => {
      const plan = plans[di];
      const day = { date };
      if (di <= 2) {
        const hours = {};
        let precipSum = 0, popMax = 0, windMax = 0;
        for (const h of PLAY_HOURS) {
          // 기상청 단기예보(kmaToWmo)는 뇌우(95+) 코드를 만들지 못하므로, fixture 의 KMA 시간대에는 뇌우 코드를 넣지 않는다.
          const rawCode = hourlyCode(plan, h, rng);
          const code = rawCode >= 95 ? 80 : rawCode;
          const temp = tempAt(plan, h);
          const pop = clamp(plan.pop + Math.round((rng() - 0.5) * 16), 0, 100);
          const pcp = code >= 61 ? r1(Math.max(0, (rng() * 2.2) * (plan.pop / 70))) : 0;
          const wind = r1(clamp(plan.wind * (0.65 + 0.5 * Math.abs(Math.sin(h / 3))), 2, 40));
          precipSum += pcp; popMax = Math.max(popMax, pop); windMax = Math.max(windMax, wind);
          hours[h] = { temp, pop, pcp, wind, wdir: plan.wdir + Math.round((rng() - 0.5) * 40), rh: clamp(plan.rhBase + Math.round((rng() - 0.5) * 16), 20, 100), code };
        }
        const rep = hours[13] || hours[PLAY_HOURS[0]];
        day.kma = {
          daily: { tmax: plan.tmax, tmin: plan.tmin, pop: popMax, precip: r1(precipSum), wind: windMax, code: rep.code, repTemp: rep.temp },
          hours
        };
      }
      // MET: 오늘·내일은 1시간 간격, 2일 이후는 6시간 간격
      const metPlan = { ...plan, tmax: plan.tmax + Math.round((rng() - 0.5) * 2), tmin: plan.tmin + Math.round((rng() - 0.5) * 2) };
      const metHours = di <= 1 ? Array.from({ length: 24 }, (_, h) => h) : [0, 6, 12, 18];
      const span = di <= 1 ? 1 : 6;
      const slots = [];
      let precip = 0, windMax = 0, tmaxM = -99, tminM = 99;
      for (const h of metHours) {
        const metCode = skyFamily(metPlan.code, rng);
        const temp = tempAt(metPlan, h);
        const precipAmount = metCode >= 61 ? r1((span / 1) * Math.max(0, rng() * 0.9) * (metPlan.pop / 70)) : 0;
        const wind = r1(clamp(metPlan.wind * (0.7 + 0.45 * Math.abs(Math.sin(h / 3))), 2, 40));
        precip += precipAmount; windMax = Math.max(windMax, wind); tmaxM = Math.max(tmaxM, temp); tminM = Math.min(tminM, temp);
        slots.push({ hour: h, span, temp, rh: clamp(metPlan.rhBase + Math.round((rng() - 0.5) * 16), 20, 100), wind, wdir: metPlan.wdir + Math.round((rng() - 0.5) * 40), code: metCode, symbol: metCode >= 95 ? 'rainandthunder' : null, precip: precipAmount });
      }
      const repSlot = slots.find(s => s.hour <= 13 && s.hour + s.span > 13) || slots[0];
      day.met = {
        daily: { tmax: tmaxM, tmin: tminM, pop: null, precip: r1(precip), wind: windMax, code: repSlot.code },
        slots
      };
      return day;
    });
    courses[c.id] = {
      id: c.id,
      updatedAt: now.toISOString(),
      kmaIssued: {
        baseDate: base.base_date, baseTime: base.base_time,
        label: `${base.base_date.slice(4, 6)}-${base.base_date.slice(6, 8)} ${base.base_time.slice(0, 2)}:${base.base_time.slice(2)}`,
        iso: kmaIso
      },
      metUpdatedAt: metUpdated.toISOString(),
      metLabel: metK ? `${pad2(metK.date.slice(5, 7))}-${pad2(metK.date.slice(8, 10))} ${pad2(metK.hour)}:${pad2(metK.minute)}` : null,
      days
    };
  }

  return {
    generatedAt: now.toISOString(),
    fixture: true,
    site: 'https://golfnalssi.com',
    sources: {
      kma: { ok: true, issued: { baseDate: base.base_date, baseTime: base.base_time } },
      met: { ok: true, updatedAt: metUpdated.toISOString() }
    },
    courses
  };
}
