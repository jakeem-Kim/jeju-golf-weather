#!/usr/bin/env node
/**
 * 골프날씨 예보 수집기 — Node 20+ · 외부 패키지 0개
 *
 * 수집 원천
 *   1) 기상청(KMA) 단기예보 — data.go.kr 「기상청_단기예보 조회서비스」 (공공누리 제1유형)
 *      · 고유 격자(nx,ny)마다 1회 호출 → 157곳 / 고유 격자 약 145개
 *      · 인증키는 환경변수 KMA_SERVICE_KEY 로만 주입하며 로그·산출물에 남기지 않음
 *   2) 노르웨이 기상청(MET Norway) Locationforecast 2.0 compact (CC BY 4.0)
 *      · 고유 좌표(소수 4자리)마다 1회 호출 → 약 156개
 *      · User-Agent: golfnalssi.com https://golfnalssi.com/
 *      · Expires / Last-Modified 존중 (만료 전·3시간 이내 재요청 금지, 304 재사용)
 *
 * 출력
 *   data/forecast.json            — 통합 예보 (코스별 10일)
 *   data/courses/{id}.json        — 코스별 예보 (같은 레코드)
 *   data/cache/kma/{nx}_{ny}.json — KMA 격자 캐시 (같은 발표 회차면 재사용)
 *   data/cache/met/{lat}_{lon}.json — MET 좌표 캐시 (Expires·Last-Modified 포함)
 *
 * 실행
 *   node scripts/fetch-weather.mjs            # 실제 수집 (키 없으면 MET 전용 / 직전 캐시 유지)
 *   node scripts/fetch-weather.mjs --dry-run  # 네트워크 호출 없이 설정·파서 자체 점검
 *   node scripts/fetch-weather.mjs --fixture  # 검증용 고정 샘플 예보 생성 (네트워크 없음)
 *   옵션: --force (캐시 무시)  --kma-only  --met-only  --limit=N (앞 N개만 시험 수집)
 */
import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixtureForecast, kstToday, addDays } from './lib/fixture.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const Lib = require(path.join(ROOT, 'assets', 'courses.js'));
const { GOLF_COURSES, dfsXY, kmaToWmo, metSymbolToWmo, metKST, kmaBaseDateTime } = Lib;

const DATA_DIR = path.join(ROOT, 'data');
const CACHE_DIR = path.join(DATA_DIR, 'cache');
const KMA_CACHE_DIR = path.join(CACHE_DIR, 'kma');
const MET_CACHE_DIR = path.join(CACHE_DIR, 'met');
const FORECAST_FILE = path.join(DATA_DIR, 'forecast.json');
const COURSE_OUT_DIR = path.join(DATA_DIR, 'courses');

const KMA_ENDPOINT = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst';
const MET_ENDPOINT = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const MET_USER_AGENT = 'golfnalssi.com https://golfnalssi.com/';
const FETCH_TIMEOUT_MS = 15000;
const KMA_MIN_INTERVAL_MS = 120;          // 145회 × 0.12s ≈ 20초 + 응답 시간
const MET_MIN_INTERVAL_MS = 1000;         // ToS 20 req/s 이하 · 아주 완만하게 순차 호출
const MET_MIN_REFRESH_MS = 3 * 3600 * 1000; // 동일 좌표 3시간 이내 재요청 금지
const MET_DEFAULT_TTL_MS = 6 * 3600 * 1000;  // Expires 헤더가 없을 때 보수적 기본값(한국 6h 갱신)
const MAX_FORECAST_DAYS = 10;

const ARGS = new Set(process.argv.slice(2));
const FLAG_FORCE = ARGS.has('--force');
const FLAG_KMA_ONLY = ARGS.has('--kma-only');
const FLAG_MET_ONLY = ARGS.has('--met-only');
const FLAG_DRY = ARGS.has('--dry-run');
const FLAG_FIXTURE = ARGS.has('--fixture');
const LIMIT = (() => {
  const a = process.argv.find(x => x.startsWith('--limit='));
  if (!a) return 0;
  const n = parseInt(a.split('=')[1], 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
})();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad2 = n => String(n).padStart(2, '0');
const isNum = v => v != null && v !== '' && !isNaN(Number(v));

/* ── 파일 유틸 ─────────────────────────────────────────── */
async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch { return null; }
}
async function writeJson(file, obj) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(obj, null, 1) + '\n', 'utf8');
}

/** 오류 메시지에서 인증키가 노출될 수 있는 부분을 지운다 */
function cleanErr(e) {
  const name = e && e.name ? e.name : 'Error';
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
  return String((e && e.message) || e || 'unknown')
    .replace(/serviceKey=[^&\s'"<>]+/gi, 'serviceKey=***')
    .replace(/serviceKey%3D[^&\s'"<>]+/gi, 'serviceKey=***')
    .slice(0, 200);
}

async function fetchWithRetry(url, options = {}, tries = 2) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if ((res.status === 429 || res.status === 503) && i < tries - 1) { await sleep(2500); continue; }
      return res;
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await sleep(1500);
    }
  }
  throw lastErr;
}

/* ── 요청 계획: 고유 KMA 격자 · 고유 MET 좌표 ─────────────── */
function buildPlans() {
  const grids = new Map();   // "nx_ny" → { nx, ny, courseIds: [] }
  const coords = new Map();  // "lat4_lon4" → { lat4, lon4, courseIds: [] }
  for (const c of GOLF_COURSES) {
    const { nx, ny } = dfsXY(c.lat, c.lon);
    const gk = `${nx}_${ny}`;
    if (!grids.has(gk)) grids.set(gk, { nx, ny, key: gk, courseIds: [] });
    grids.get(gk).courseIds.push(c.id);

    const lat4 = Number(c.lat).toFixed(4);
    const lon4 = Number(c.lon).toFixed(4);
    const ck = `${lat4}_${lon4}`;
    if (!coords.has(ck)) coords.set(ck, { lat4, lon4, key: ck, courseIds: [] });
    coords.get(ck).courseIds.push(c.id);
  }
  const gridByCourse = {}, coordByCourse = {};
  for (const [gk, g] of grids) for (const id of g.courseIds) gridByCourse[id] = gk;
  for (const [ck, c] of coords) for (const id of c.courseIds) coordByCourse[id] = ck;
  return { grids, coords, gridByCourse, coordByCourse };
}

/* ── KMA 파싱 ──────────────────────────────────────────── */
function parsePcp(v) {
  if (v == null) return 0;
  const s = String(v).trim();
  if (!s || s.includes('없음')) return 0;
  if (s.includes('미만')) { const m = s.match(/[\d.]+/); return m ? Math.min(parseFloat(m[0]) || 0.1, 0.1) : 0.1; }
  const m = s.match(/[\d.]+/);
  return m ? parseFloat(m[0]) : 0;
}

function parseKmaPayload(json) {
  const header = json && json.response && json.response.header;
  if (header && header.resultCode && String(header.resultCode) !== '00') {
    return { ok: false, error: `KMA resultCode ${header.resultCode} ${header.resultMsg || ''}`.trim() };
  }
  const items = json && json.response && json.response.body && json.response.body.items && json.response.body.items.item;
  if (!Array.isArray(items) || !items.length) return { ok: false, error: 'no items' };

  const days = {};
  for (const it of items) {
    const dateStr = String(it.fcstDate || '');
    const timeStr = String(it.fcstTime || '');
    if (dateStr.length !== 8 || timeStr.length < 4) continue;
    const date = `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}`;
    const day = (days[date] ||= { hours: {}, tmx: null, tmn: null });
    const cat = it.category, val = it.fcstValue;
    if (cat === 'TMX') { const n = Number(val); if (!isNaN(n)) day.tmx = n; continue; }
    if (cat === 'TMN') { const n = Number(val); if (!isNaN(n)) day.tmn = n; continue; }
    const hour = Number(timeStr.slice(0, 2));
    const h = (day.hours[hour] ||= {});
    if (cat === 'TMP' || cat === 'POP' || cat === 'WSD' || cat === 'VEC' || cat === 'SKY' || cat === 'PTY' || cat === 'REH') {
      const n = Number(val);
      if (!isNaN(n)) h[cat] = n;
    } else if (cat === 'PCP') {
      h.PCP = parsePcp(val);
    }
  }

  // 정규화: { temp, pop, pcp, wind(km/h), wdir, rh, code }
  let usable = 0;
  for (const date of Object.keys(days)) {
    const day = days[date];
    const hours = {};
    for (const [hh, raw] of Object.entries(day.hours)) {
      if (raw.TMP == null) continue;
      const hour = Number(hh);
      hours[hour] = {
        temp: raw.TMP,
        pop: raw.POP != null ? raw.POP : null,
        pcp: raw.PCP != null ? raw.PCP : 0,
        wind: raw.WSD != null ? Math.round(raw.WSD * 3.6 * 10) / 10 : null,
        wdir: raw.VEC != null ? raw.VEC : null,
        rh: raw.REH != null ? raw.REH : null,
        code: kmaToWmo(raw.PTY != null ? raw.PTY : 0, raw.SKY != null ? raw.SKY : 1)
      };
    }
    day.hours = hours;
    if (Object.keys(hours).length) usable++; else delete days[date];
  }
  if (!usable) return { ok: false, error: 'no usable hours' };
  return { ok: true, days };
}

function kmaDailyFromDay(day) {
  const hours = Object.values(day.hours || {});
  if (!hours.length) return null;
  const temps = hours.map(h => h.temp).filter(isNum);
  const pops = hours.map(h => h.pop).filter(isNum);
  const winds = hours.map(h => h.wind).filter(isNum);
  const precip = hours.reduce((s, h) => s + (isNum(h.pcp) ? Number(h.pcp) : 0), 0);
  const rep = day.hours[13] || day.hours[14] || day.hours[12] || hours[0];
  return {
    tmax: day.tmx != null ? day.tmx : (temps.length ? Math.max(...temps) : null),
    tmin: day.tmn != null ? day.tmn : (temps.length ? Math.min(...temps) : null),
    pop: pops.length ? Math.max(...pops) : null,
    precip: Math.round(precip * 10) / 10,
    wind: winds.length ? Math.max(...winds) : null,
    code: rep ? rep.code : null,
    repTemp: rep ? rep.temp : null
  };
}

function kmaRequestUrl(key, base, g) {
  return `${KMA_ENDPOINT}?serviceKey=${encodeURIComponent(key)}`
    + `&pageNo=1&numOfRows=1000&dataType=JSON&base_date=${base.base_date}&base_time=${base.base_time}`
    + `&nx=${g.nx}&ny=${g.ny}`;
}

async function collectKma(plans, key) {
  const base = kmaBaseDateTime();
  const results = new Map();
  const stats = { fetched: 0, cached: 0, failed: 0, total: plans.grids.size, baseDate: base.base_date, baseTime: base.base_time };
  let first = true;
  let done = 0;
  for (const [gk, g] of plans.grids) {
    if (LIMIT && done >= LIMIT) break;
    const file = path.join(KMA_CACHE_DIR, `${gk}.json`);
    const cached = await readJson(file);
    if (!FLAG_FORCE && cached && cached.baseDate === base.base_date && cached.baseTime === base.base_time) {
      results.set(gk, cached); stats.cached++; done++;
      continue;
    }
    if (!first) await sleep(KMA_MIN_INTERVAL_MS);
    first = false;
    try {
      const res = await fetchWithRetry(kmaRequestUrl(key, base, g));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const parsed = parseKmaPayload(json);
      if (!parsed.ok) throw new Error(parsed.error);
      const rec = { gridKey: gk, nx: g.nx, ny: g.ny, baseDate: base.base_date, baseTime: base.base_time, fetchedAt: new Date().toISOString(), days: parsed.days };
      await writeJson(file, rec);
      results.set(gk, rec); stats.fetched++;
    } catch (e) {
      stats.failed++;
      if (cached) { results.set(gk, cached); console.warn(`[KMA] ${gk} 실패(${cleanErr(e)}) → 직전 캐시 사용`); }
      else console.warn(`[KMA] ${gk} 실패(${cleanErr(e)}) → 데이터 없음`);
    }
    done++;
    if (done % 25 === 0 || done === plans.grids.size) console.log(`[KMA] ${done}/${plans.grids.size} (신규 ${stats.fetched} · 캐시 ${stats.cached} · 실패 ${stats.failed})`);
  }
  return { base, results, stats };
}

/* ── MET 파싱 ──────────────────────────────────────────── */
function parseMetPayload(json) {
  const ts = json && json.properties && json.properties.timeseries;
  if (!Array.isArray(ts) || !ts.length) return { ok: false, error: 'no timeseries' };
  const entries = [];
  for (const e of ts) {
    const t = metKST(e.time);
    const d = (e.data && e.data.instant && e.data.instant.details) || {};
    if (!t || d.air_temperature == null) continue;
    const n1 = e.data.next_1_hours;
    const n6 = e.data.next_6_hours;
    const per = n1 || n6 || null;
    const det = (per && per.details) || {};
    const symbol = (per && per.summary && per.summary.symbol_code) || null;
    entries.push({
      timeMs: Date.parse(e.time),
      date: t.date, hour: t.hour, minute: t.minute,
      temp: Number(d.air_temperature),
      rh: d.relative_humidity != null ? Number(d.relative_humidity) : null,
      wind: d.wind_speed != null ? Math.round(Number(d.wind_speed) * 3.6 * 10) / 10 : null,
      wdir: d.wind_from_direction != null ? Number(d.wind_from_direction) : null,
      symbol,
      code: metSymbolToWmo(symbol),
      precip: det.precipitation_amount != null ? Number(det.precipitation_amount) : null,
      rawSpan: n1 ? 1 : (n6 ? 6 : 0)
    });
  }
  if (!entries.length) return { ok: false, error: 'no usable slots' };
  const slots = entries.map((e, i) => {
    let span = e.rawSpan;
    if (i + 1 < entries.length) {
      const diffH = Math.round((entries[i + 1].timeMs - e.timeMs) / 3600000);
      if (diffH > 0) span = diffH;
    } else if (!span) span = 6;
    if (!span) span = 6;
    return {
      date: e.date, hour: e.hour, minute: e.minute, span: Math.min(span, 12),
      temp: e.temp, rh: e.rh, wind: e.wind, wdir: e.wdir, symbol: e.symbol, code: e.code, precip: e.precip
    };
  });
  return {
    ok: true,
    updatedAt: (json.properties.meta && json.properties.meta.updated_at) || null,
    elevation: (json.geometry && Array.isArray(json.geometry.coordinates)) ? json.geometry.coordinates[2] : null,
    slots
  };
}

function metDailyFromSlots(slots) {
  const sorted = slots.slice().sort((a, b) => a.hour - b.hour);
  if (!sorted.length) return null;
  const temps = sorted.map(s => s.temp).filter(isNum);
  const winds = sorted.map(s => s.wind).filter(isNum);
  const precs = sorted.map(s => s.precip).filter(isNum);
  const covering = sorted.find(s => s.hour <= 13 && s.hour + s.span > 13)
    || sorted.slice().sort((a, b) => Math.abs(a.hour - 13) - Math.abs(b.hour - 13))[0];
  return {
    tmax: temps.length ? Math.max(...temps) : null,
    tmin: temps.length ? Math.min(...temps) : null,
    pop: null, // MET compact 미제공
    precip: precs.length ? Math.round(precs.reduce((a, b) => a + b, 0) * 10) / 10 : null,
    wind: winds.length ? Math.max(...winds) : null,
    code: covering ? covering.code : null
  };
}

function metRequestUrl(c) {
  return `${MET_ENDPOINT}?lat=${c.lat4}&lon=${c.lon4}`;
}

async function collectMet(plans) {
  const results = new Map();
  const stats = { fetched: 0, cached: 0, notModified: 0, failed: 0, total: plans.coords.size };
  let first = true;
  let done = 0;
  for (const [ck, c] of plans.coords) {
    if (LIMIT && done >= LIMIT) break;
    const file = path.join(MET_CACHE_DIR, `${ck}.json`);
    const rec = await readJson(file);
    const now = Date.now();
    const expiresMs = rec && rec.expires ? Date.parse(rec.expires) : 0;
    const fetchedMs = rec && rec.fetchedAt ? Date.parse(rec.fetchedAt) : 0;
    const fresh = rec && expiresMs > now + 60_000;
    const tooSoon = rec && (now - fetchedMs) < MET_MIN_REFRESH_MS;
    if (!FLAG_FORCE && rec && (fresh || tooSoon)) {
      results.set(ck, rec); stats.cached++; done++;
      continue;
    }
    if (!first) await sleep(MET_MIN_INTERVAL_MS + Math.floor(Math.random() * 150));
    first = false;
    try {
      const headers = { 'User-Agent': MET_USER_AGENT, 'Accept': 'application/json' };
      if (rec && rec.lastModified) headers['If-Modified-Since'] = rec.lastModified;
      const res = await fetchWithRetry(metRequestUrl(c), { headers });
      const hdrExpires = res.headers.get('expires');
      const hdrLastMod = res.headers.get('last-modified');
      if (res.status === 304 && rec) {
        const out = {
          ...rec,
          fetchedAt: new Date(now).toISOString(),
          expires: hdrExpires || new Date(now + MET_DEFAULT_TTL_MS).toISOString(),
          lastModified: hdrLastMod || rec.lastModified || null
        };
        await writeJson(file, out);
        results.set(ck, out); stats.notModified++;
      } else if (res.ok) {
        const json = await res.json();
        const parsed = parseMetPayload(json);
        if (!parsed.ok) throw new Error(parsed.error);
        const out = {
          coordKey: ck, lat4: c.lat4, lon4: c.lon4,
          fetchedAt: new Date(now).toISOString(),
          expires: hdrExpires || new Date(now + MET_DEFAULT_TTL_MS).toISOString(),
          lastModified: hdrLastMod || null,
          updatedAt: parsed.updatedAt,
          elevation: parsed.elevation,
          slots: parsed.slots
        };
        await writeJson(file, out);
        results.set(ck, out); stats.fetched++;
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (e) {
      stats.failed++;
      if (rec) { results.set(ck, rec); console.warn(`[MET] ${ck} 실패(${cleanErr(e)}) → 직전 캐시 사용`); }
      else console.warn(`[MET] ${ck} 실패(${cleanErr(e)}) → 데이터 없음`);
    }
    done++;
    if (done % 25 === 0 || done === plans.coords.size) console.log(`[MET] ${done}/${plans.coords.size} (신규 ${stats.fetched} · 304 ${stats.notModified} · 캐시 ${stats.cached} · 실패 ${stats.failed})`);
  }
  return { results, stats };
}

/* ── 병합: 코스별 10일 레코드 ───────────────────────────── */
function buildCourseRecord(course, now, todayStr, gridRec, metRec) {
  const gridDays = (gridRec && gridRec.days) || {};
  const metByDate = {};
  for (const s of (metRec && metRec.slots) || []) {
    if (!s || !s.date) continue;
    (metByDate[s.date] ||= []).push(s);
  }
  const kmaDates = Object.keys(gridDays).filter(d => d >= todayStr).sort();
  const metDates = Object.keys(metByDate).filter(d => d >= todayStr).sort();
  const dates = [...new Set([...kmaDates, ...metDates])].sort()
    .filter(d => d <= addDays(todayStr, MAX_FORECAST_DAYS - 1 + 1))
    .slice(0, MAX_FORECAST_DAYS);

  const days = [];
  for (const date of dates) {
    const day = { date };
    const kd = gridDays[date];
    if (kd && kd.hours && Object.keys(kd.hours).length) {
      const hours = {};
      for (const [hh, h] of Object.entries(kd.hours)) {
        const n = Number(hh);
        if (n >= 0 && n <= 23) hours[n] = h;
      }
      const daily = kmaDailyFromDay({ ...kd, hours });
      if (daily) day.kma = { daily, hours };
    }
    const ms = metByDate[date];
    if (ms && ms.length) {
      const sorted = ms.slice().sort((a, b) => a.hour - b.hour);
      day.met = {
        daily: metDailyFromSlots(sorted),
        slots: sorted.map(s => ({
          hour: s.hour, span: s.span, temp: s.temp, rh: s.rh, wind: s.wind,
          wdir: s.wdir, symbol: s.symbol || null, code: s.code, precip: s.precip
        }))
      };
    }
    if (day.kma || day.met) days.push(day);
  }

  const baseLabel = gridRec
    ? `${gridRec.baseDate.slice(4, 6)}-${gridRec.baseDate.slice(6, 8)} ${gridRec.baseTime.slice(0, 2)}:${gridRec.baseTime.slice(2)}`
    : null;
  const kmaIso = gridRec
    ? new Date(Date.UTC(+gridRec.baseDate.slice(0, 4), +gridRec.baseDate.slice(4, 6) - 1, +gridRec.baseDate.slice(6, 8),
        +gridRec.baseTime.slice(0, 2), +gridRec.baseTime.slice(2), 0) - 9 * 3600 * 1000).toISOString()
    : null;
  const metK = metRec && metRec.updatedAt ? metKST(metRec.updatedAt) : null;

  return {
    id: course.id,
    updatedAt: now.toISOString(),
    kmaIssued: gridRec ? { baseDate: gridRec.baseDate, baseTime: gridRec.baseTime, label: baseLabel, iso: kmaIso } : null,
    metUpdatedAt: (metRec && metRec.updatedAt) || null,
    metLabel: metK ? `${pad2(metK.date.slice(5, 7))}-${pad2(metK.date.slice(8, 10))} ${pad2(metK.hour)}:${pad2(metK.minute)}` : null,
    days
  };
}

/* ── 출력 ──────────────────────────────────────────────── */
async function writeForecast(forecast) {
  await writeJson(FORECAST_FILE, forecast);
  for (const [id, rec] of Object.entries(forecast.courses)) {
    await writeJson(path.join(COURSE_OUT_DIR, `${id}.json`), rec);
  }
  const ids = Object.keys(forecast.courses);
  console.log(`[출력] ${path.relative(ROOT, FORECAST_FILE)} — 코스 ${ids.length}곳 · ${(JSON.stringify(forecast).length / 1024).toFixed(0)}KB · fixture=${!!forecast.fixture}`);
}

/* ── --dry-run 자체 점검 ───────────────────────────────── */
function sampleKmaPayload() {
  const date = '20261219';
  const items = [];
  const add = (hour, cat, val) => items.push({ category: cat, fcstDate: date, fcstTime: `${pad2(hour)}00`, fcstValue: String(val) });
  for (const h of [6, 12, 13, 18]) {
    add(h, 'TMP', 2.5 + (h === 13 ? 3 : 0));
    add(h, 'POP', h === 13 ? 30 : 10);
    add(h, 'PCP', h === 13 ? '1.0mm' : '강수없음');
    add(h, 'WSD', 2.5);
    add(h, 'VEC', 315);
    add(h, 'SKY', 3);
    add(h, 'PTY', 0);
    add(h, 'REH', 60);
  }
  add(6, 'TMN', -1.2); add(15, 'TMX', 8.4);
  return { response: { header: { resultCode: '00', resultMsg: 'NORMAL_SERVICE' }, body: { items: { item: items } } } };
}
function sampleMetPayload() {
  const mk = (iso, temp) => ({
    time: iso,
    data: {
      instant: { details: { air_temperature: temp, relative_humidity: 65, wind_speed: 3.2, wind_from_direction: 300 } },
      next_1_hours: { summary: { symbol_code: 'partlycloudy_day' }, details: { precipitation_amount: 0.2 } }
    }
  });
  return {
    geometry: { coordinates: [126.9, 37.5, 50] },
    properties: {
      meta: { updated_at: '2026-12-19T00:00:00Z' },
      timeseries: [mk('2026-12-19T00:00:00Z', 1.0), mk('2026-12-19T01:00:00Z', 1.4)]
    }
  };
}

function dryRun(plans) {
  const key = (process.env.KMA_SERVICE_KEY || '').trim();
  console.log('=== fetch-weather.mjs --dry-run (네트워크 호출 없음) ===');
  console.log(`코스 ${GOLF_COURSES.length}곳 · KMA 고유 격자 ${plans.grids.size} · MET 고유 좌표 ${plans.coords.size}`);
  console.log(`KMA_SERVICE_KEY: ${key ? `설정됨 (길이 ${key.length}, 값은 출력하지 않음)` : '미설정 → 실수집 시 MET 전용 + 직전 캐시 폴백'}`);
  console.log(`KMA 기준시각: ${JSON.stringify(kmaBaseDateTime())}`);
  console.log(`MET User-Agent: ${MET_USER_AGENT}`);
  const g0 = plans.grids.values().next().value;
  const c0 = plans.coords.values().next().value;
  console.log(`KMA 요청 예시(키 마스킹): ${kmaRequestUrl('***', kmaBaseDateTime(), g0).replace('serviceKey=***', 'serviceKey=***')}`);
  console.log(`MET 요청 예시: ${metRequestUrl(c0)}`);

  // 자체 점검: 파서
  const kma = parseKmaPayload(sampleKmaPayload());
  if (!kma.ok) throw new Error('KMA parser self-test failed: ' + kma.error);
  const kd = kma.days['2026-12-19'];
  const kdDaily = kmaDailyFromDay(kd);
  if (!kd || !kdDaily || kdDaily.tmax !== 8.4 || kdDaily.tmin !== -1.2 || kd.hours[13].wind !== 9 || kd.hours[13].code !== 2) {
    throw new Error('KMA parser self-test: unexpected result ' + JSON.stringify(kdDaily));
  }
  const met = parseMetPayload(sampleMetPayload());
  if (!met.ok || met.slots.length !== 2 || met.slots[0].span !== 1 || met.slots[0].wind !== 11.5 || met.slots[0].code !== 2) {
    throw new Error('MET parser self-test: unexpected result ' + JSON.stringify(met));
  }
  const md = metDailyFromSlots(met.slots);
  if (!md || md.tmax !== 1.4 || md.tmin !== 1 || md.pop !== null) throw new Error('MET daily self-test failed ' + JSON.stringify(md));
  const c0Rec = buildCourseRecord(GOLF_COURSES[0], new Date(), '2026-12-19',
    { baseDate: '20261219', baseTime: '1100', days: { '2026-12-19': kd } },
    { updatedAt: met.updatedAt, slots: met.slots.map(s => ({ ...s, date: '2026-12-19' })) });
  if (!c0Rec.days.length || !c0Rec.days[0].kma || !c0Rec.days[0].met) throw new Error('merge self-test failed');
  console.log('자체 점검: KMA 파서 · MET 파서 · 병합 OK');
  console.log('=== dry-run OK ===');
}

/* ── main ──────────────────────────────────────────────── */
async function main() {
  const plans = buildPlans();
  console.log(`코스 ${GOLF_COURSES.length}곳 · KMA 고유 격자 ${plans.grids.size} · MET 고유 좌표 ${plans.coords.size}`);

  if (FLAG_DRY) { dryRun(plans); return; }

  const now = new Date();
  const todayStr = kstToday(now);

  if (FLAG_FIXTURE) {
    const forecast = buildFixtureForecast(now);
    await writeForecast(forecast);
    console.log('[fixture] 검증용 고정 샘플 예보를 생성했습니다 (실제 발표값 아님).');
    return;
  }

  await fs.mkdir(CACHE_DIR, { recursive: true });
  const key = (process.env.KMA_SERVICE_KEY || '').trim();
  const wantKma = !FLAG_MET_ONLY;
  const wantMet = !FLAG_KMA_ONLY;

  let kma = { base: kmaBaseDateTime(), results: new Map(), stats: { fetched: 0, cached: 0, failed: 0, total: 0, skipped: true } };
  if (wantKma) {
    if (key) kma = await collectKma(plans, key);
    else console.warn('[KMA] KMA_SERVICE_KEY 미설정 — KMA 수집을 건너뛰고 MET 전용/직전 캐시로 진행합니다.');
  }
  let met = { results: new Map(), stats: { fetched: 0, cached: 0, notModified: 0, failed: 0, total: 0, skipped: true } };
  if (wantMet) met = await collectMet(plans);

  const courses = {};
  let withKma = 0, withMet = 0, noData = 0;
  for (const c of GOLF_COURSES) {
    const gridRec = kma.results.get(plans.gridByCourse[c.id]) || null;
    const metRec = met.results.get(plans.coordByCourse[c.id]) || null;
    const rec = buildCourseRecord(c, now, todayStr, gridRec, metRec);
    if (rec.days.some(d => d.kma)) withKma++;
    if (rec.days.some(d => d.met)) withMet++;
    if (!rec.days.length) noData++;
    courses[c.id] = rec;
  }

  const forecast = {
    generatedAt: now.toISOString(),
    fixture: false,
    site: 'https://golfnalssi.com',
    sources: {
      kma: { ok: wantKma && !!key, skipped: !wantKma || !key, issued: { baseDate: kma.base.base_date, baseTime: kma.base.base_time }, ...kma.stats },
      met: { ok: wantMet, ...met.stats }
    },
    courses
  };
  await writeForecast(forecast);
  console.log(`[요약] KMA 있는 코스 ${withKma} · MET 있는 코스 ${withMet} · 데이터 없음 ${noData}`);
}

main().catch(err => {
  console.error('[오류]', cleanErr(err));
  process.exitCode = 1;
});
