#!/usr/bin/env node
/**
 * 골프날씨 정적 사이트 생성기 — Node 20+ · 외부 패키지 0개
 *
 * 입력: assets/courses.js(코스 157곳) · site.config.json · data/forecast.json
 *       (data/forecast.json 이 없으면 검증용 fixture 로 빌드 — fixture=true 로 표시)
 * 출력: dist/  (홈 1 + 권역 허브 6 + 코스 157 = 164 HTML, sitemap.xml(우선 색인),
 *              sitemap-all.xml(전체 164 URL), robots.txt, 404, _headers, data/*.json)
 *
 * 실행: node scripts/build-static.mjs
 */
import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { buildFixtureForecast, kstToday } from './lib/fixture.mjs';
import { validateDining, renderDiningSection, buildGoPages } from './lib/dining.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const Lib = require(path.join(ROOT, 'assets', 'courses.js'));          // globalThis.GolfWeatherLib 도 설정됨
const View = require(path.join(ROOT, 'assets', 'forecast-view.js'));
const { GOLF_COURSES, ZONE_ORDER, ZONE_SLUGS, ZONE_COLOR, fmt, wmo, weekday, PLAY_HOURS } = Lib;

const CONFIG = JSON.parse(await fs.readFile(path.join(ROOT, 'site.config.json'), 'utf8'));
const SITE = String(CONFIG.siteUrl || 'https://golfnalssi.com').replace(/\/+$/, '');
const SITE_NAME = CONFIG.siteName || '골프날씨';
// 코스별 주변 식당(content/dining.json). 파일이 없으면 빈 데이터로 본다.
const DINING_FILE = process.env.DINING_FILE ? path.resolve(process.env.DINING_FILE) : path.join(ROOT, 'content', 'dining.json');   // 테스트용 경로 덮어쓰기
const DINING_RAW = await fs.readFile(DINING_FILE, 'utf8')
  .then(t => JSON.parse(t))
  .catch(e => (e && e.code === 'ENOENT' ? { version: 1, courses: {} } : { __parseError: String(e && e.message || e) }));
let DINING = { byCourse: {}, inquiryUrl: '', problems: [], warnings: [], total: 0 };
// 공유 미리보기 이미지 주소에 파일 내용 해시를 붙여, 이미지가 바뀌면 주소도 바뀌게 한다.
// (CDN·카카오톡·슬랙이 예전 이미지를 캐시해 두는 문제 방지. 파일이 같으면 주소도 그대로)
const OG_IMAGE_VERSION = createHash('sha256').update(await fs.readFile(path.join(ROOT, 'assets', 'og-cover.png'))).digest('hex').slice(0, 8);
const OG_IMAGE = `${SITE}/assets/og-cover.png?v=${OG_IMAGE_VERSION}`;

const pad2 = n => String(n).padStart(2, '0');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeJson = obj => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ZONES = ZONE_ORDER.map(name => ({
  name, slug: ZONE_SLUGS[name],
  courses: GOLF_COURSES.filter(c => c.zone === name)
}));
const ZONE_BY_NAME = Object.fromEntries(ZONES.map(z => [z.name, z]));
const zoneSlug = name => ZONE_SLUGS[name] || 'sudogwon';

/* 초기 색인 우선 코스(사이트맵 분리용) — site.config.json 의 슬러그 = 코스 id */
const COURSE_BY_ID = new Map(GOLF_COURSES.map(c => [c.id, c]));
const PRIORITY_SLUGS_RAW = Array.isArray(CONFIG.sitemapPriorityCourseSlugs)
  ? CONFIG.sitemapPriorityCourseSlugs.map(s => String(s == null ? '' : s).trim()).filter(Boolean)
  : [];
const PRIORITY_SLUGS = [...new Set(PRIORITY_SLUGS_RAW)];
const PRIORITY_DUPES = PRIORITY_SLUGS_RAW.filter((s, i) => PRIORITY_SLUGS_RAW.indexOf(s) !== i);
const PRIORITY_UNKNOWN = PRIORITY_SLUGS.filter(s => !COURSE_BY_ID.has(s));
const PRIORITY_COURSES = PRIORITY_SLUGS.filter(s => COURSE_BY_ID.has(s)).map(s => COURSE_BY_ID.get(s));

/* ── 데이터 로드 ───────────────────────────────────────── */
async function loadForecast() {
  const file = path.join(ROOT, 'data', 'forecast.json');
  try {
    const j = JSON.parse(await fs.readFile(file, 'utf8'));
    console.log(`[데이터] data/forecast.json — generatedAt ${j.generatedAt} · fixture=${!!j.fixture}`);
    return j;
  } catch {
    console.warn('[데이터] data/forecast.json 없음 → 검증용 샘플(fixture)로 빌드합니다. (실제 발표값 아님)');
    return buildFixtureForecast(new Date());
  }
}

function kstDateTimeLabel(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  return `${k.getUTCFullYear()}-${pad2(k.getUTCMonth() + 1)}-${pad2(k.getUTCDate())} ${pad2(k.getUTCHours())}:${pad2(k.getUTCMinutes())} KST`;
}

function normalizeRecord(course, rec, forecast) {
  if (rec && Array.isArray(rec.days)) return rec;
  return {
    id: course.id, updatedAt: forecast.generatedAt || null,
    kmaIssued: null, metUpdatedAt: null, metLabel: null, days: []
  };
}

/** 오늘 기준 요약 한 줄 (홈·권역 목록용) */
function todayLine(rec, todayStr) {
  const days = rec.days || [];
  const day = days.find(d => d.date === todayStr) || days.find(d => d.date >= todayStr) || days[0];
  const s = day ? View.daySummary(day) : null;
  const p = s && s.primary;
  if (!p) return { html: '<span class="muted">예보 준비 중</span>', text: '예보 준비 중', day: null };
  const [desc, emo] = wmo(p.code);
  const pop = p.pop != null ? `${fmt(p.pop, 0)}%` : '—';
  const html = `<span class="wx-emo" aria-hidden="true">${emo}</span> <span class="wx-desc">${esc(desc)}</span> <b class="wx-t">${fmt(p.temp, 0)}°</b> <span class="wx-meta">최고 ${fmt(p.tmax, 0)}° / 최저 ${fmt(p.tmin, 0)}° · 강수 ${pop}</span>`;
  const text = `${desc} ${fmt(p.temp, 0)}°C(최고 ${fmt(p.tmax, 0)}°·최저 ${fmt(p.tmin, 0)}°·강수 ${pop})`;
  return { html, text, day: day.date, summary: p };
}

/* ── 공통 HTML 조각 ────────────────────────────────────── */
function analyticsSnippet() {
  const parts = [];
  const gc = String(CONFIG.goatCounterCode || '').trim();
  if (gc) parts.push(`<script data-goatcounter="https://${esc(gc)}.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>`);
  const cf = String(CONFIG.cloudflareWebAnalyticsToken || '').trim();
  if (cf) parts.push(`<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${esc(cf)}"}'></script>`);
  return parts.join('\n');
}

function headHtml({ title, description, canonical, jsonLd = null, extraHead = '', noindex = false, ogTitle = '', ogDescription = '' }) {
  // 공유 미리보기(카톡·SNS) 문구는 코스 페이지에서 그날 예보 요약으로 바꿔 쓴다. 검색용 <title>·description 은 그대로 둔다.
  const shareTitle = ogTitle || title;
  const shareDesc = ogDescription || description;
  const verif = [];
  if (CONFIG.naverSiteVerification) verif.push(`<meta name="naver-site-verification" content="${esc(CONFIG.naverSiteVerification)}">`);
  if (CONFIG.googleSiteVerification) verif.push(`<meta name="google-site-verification" content="${esc(CONFIG.googleSiteVerification)}">`);
  const ld = jsonLd ? `<script type="application/ld+json">${safeJson(jsonLd)}</script>` : '';
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="${noindex ? 'noindex,follow' : 'index,follow,max-image-preview:large'}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(SITE_NAME)}">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${esc(shareTitle)}">
<meta property="og:description" content="${esc(shareDesc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(OG_IMAGE)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(shareTitle)}">
<meta name="twitter:description" content="${esc(shareDesc)}">
<meta name="twitter:image" content="${esc(OG_IMAGE)}">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/style.css">
${verif.join('\n')}
${ld}
${analyticsSnippet()}
${extraHead}
</head>`;
}

function siteHeader(activeZoneSlug) {
  return `<header class="site-head"><div class="wrap head-inner">
  <a class="brand" href="/"><span class="brand-ico" aria-hidden="true">⛳</span>${esc(SITE_NAME)}</a>
  <nav class="zone-nav" aria-label="권역별 골프장 날씨">${ZONES.map(z => `<a href="/${z.slug}/"${z.slug === activeZoneSlug ? ' aria-current="page"' : ''}>${esc(z.name)}</a>`).join('')}</nav>
</div></header>`;
}

function fixtureBanner(forecast) {
  return forecast.fixture ? `<div class="fixture-banner" role="note">검증용 샘플 데이터로 생성된 페이지입니다. 실제 발표값이 아닙니다.</div>` : '';
}

/** 빌드 시점에 KMA(기상청) 데이터가 하나라도 있는 코스 수 — 0건일 때만 홈에 임시 고지를 띄운다 */
function countKmaCourses(records) {
  let n = 0;
  for (const c of GOLF_COURSES) if ((records[c.id].days || []).some(d => d.kma)) n++;
  return n;
}
const KMA_NOTICE_TEXT = '기상청 수집 일시 중단, MET 대체 중 · 강수확률 미제공';

function attributionFooter(forecast) {
  const genTxt = kstDateTimeLabel(forecast.generatedAt || new Date().toISOString());
  return `<footer class="site-foot" id="sources"><div class="wrap">
  <h2 class="foot-h">데이터 출처 · 라이선스</h2>
  <p>이 서비스의 단기예보 정보는 기상청(KMA)이 「<a href="https://www.kogl.or.kr/" target="_blank" rel="noopener">공공누리 제1유형: 출처표시</a>」 조건으로 개방한 「기상청_단기예보 조회서비스」 자료를 이용하여 제공합니다. 출처: <a href="https://www.data.go.kr/" target="_blank" rel="noopener">기상청(data.go.kr)</a>. 변형: 격자 예보를 라운딩 시간대(06–19시) 중심으로 가공.</p>
  <p>숫자 예보 일부(최대 10일)는 노르웨이 기상청(MET Norway, <a href="https://api.met.no/" target="_blank" rel="noopener">api.met.no</a>)의 Locationforecast(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>)를 이용했으며, 변경 없이 표시합니다.</p>
  <p>지도: © OpenStreetMap 기여자 (ODbL) · Leaflet (BSD-2-Clause).</p>
  <p class="upd">자료 기준시각: <time datetime="${esc(forecast.generatedAt || '')}">${esc(genTxt)}</time> 생성 · 예보는 3시간마다 자동 갱신됩니다.</p>
</div></footer>`;
}

/* ── 홈 `/` ────────────────────────────────────────────── */
function renderHome(forecast, records, todayStr) {
  const canonical = `${SITE}/`;
  const count = GOLF_COURSES.length;
  const title = `골프장 날씨 예보 — 전국 ${count}곳 10일 라운딩 날씨 | ${SITE_NAME}`;
  const description = `전국 ${count}개 골프장의 10일 라운딩 날씨 예보. 기상청 단기예보와 노르웨이 MET 예보로 시간대별 기온·강수확률·바람·낙뢰 위험을 확인하세요. 3시간마다 자동 갱신.`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite', '@id': `${SITE}/#website`, name: SITE_NAME, url: canonical,
        description, inLanguage: 'ko-KR'
      },
      {
        '@type': 'ItemList', '@id': `${SITE}/#zones`, name: '권역별 골프장 날씨',
        numberOfItems: ZONES.length,
        itemListElement: ZONES.map((z, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/${z.slug}/`, name: `${z.name} 골프장 날씨` }))
      }
    ]
  };

  // 권역 카드
  const zoneCards = ZONES.map(z => {
    let maxT = null, minT = null, wet = 0, n = 0;
    for (const c of z.courses) {
      const t = todayLine(records[c.id], todayStr).summary;
      if (!t) continue; n++;
      if (t.tmax != null) maxT = maxT == null ? t.tmax : Math.max(maxT, t.tmax);
      if (t.tmin != null) minT = minT == null ? t.tmin : Math.min(minT, t.tmin);
      if (t.pop != null && t.pop >= 60) wet++;
    }
    const stat = n
      ? `오늘 최고 ${fmt(maxT, 0)}° / 최저 ${fmt(minT, 0)}°${wet ? ` · 비 가능 ${wet}곳` : ''}`
      : '오늘 날씨 준비 중';
    return `<a class="zone-card" href="/${z.slug}/" style="--zc:${ZONE_COLOR[z.name]}">
      <span class="zc-top"><span class="zc-dot" aria-hidden="true"></span><span class="zc-name">${esc(z.name)}</span><span class="zc-count">${z.courses.length}곳</span></span>
      <span class="zc-stat">${esc(stat)}</span></a>`;
  }).join('\n');

  // 정적 링크 목록 (권역 → 지역 → 코스)
  const allList = ZONES.map(z => {
    const groups = new Map();
    for (const c of z.courses) { if (!groups.has(c.region)) groups.set(c.region, []); groups.get(c.region).push(c); }
    const body = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ko')).map(([region, list]) => {
      const items = list.sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(c => {
        const t = todayLine(records[c.id], todayStr);
        return `<li><a href="/courses/${c.id}/"><span class="c-name">${esc(c.name)}</span><span class="c-region">${esc(c.region)}</span><span class="c-wx">${t.html}</span></a></li>`;
      }).join('');
      return `<div class="region-group"><h4>${esc(region)} <span>${list.length}곳</span></h4><ul class="course-list">${items}</ul></div>`;
    }).join('\n');
    return `<section class="zone-block" id="zone-${z.slug}">
      <h3><a href="/${z.slug}/">${esc(z.name)} 골프장 날씨 <span>${z.courses.length}곳</span></a></h3>
      ${body}
    </section>`;
  }).join('\n');

  // 드롭다운
  const options = ZONES.map(z => {
    const list = z.courses.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return `<optgroup label="${esc(z.name)} (${list.length})">${list.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.region)}</option>`).join('')}</optgroup>`;
  }).join('');
  const legend = ZONES.map(z => `<span><i style="background:${ZONE_COLOR[z.name]}"></i>${esc(z.name)} ${z.courses.length}</span>`).join('');

  const mapData = GOLF_COURSES.map(c => ({ id: c.id, name: c.name, zone: c.zone, region: c.region, addr: c.addr, lat: c.lat, lon: c.lon }));
  const tomorrow = (() => { const d = new Date(todayStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();

  const extraHead = `<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">`;
  const kmaCourseCount = countKmaCourses(records);
  const kmaNotice = kmaCourseCount === 0
    ? `<p class="kma-notice" role="note">${esc(KMA_NOTICE_TEXT)}</p>`
    : '';

  const body = `${fixtureBanner(forecast)}
${siteHeader(null)}
<main class="wrap" id="main">
  <section class="hero">
    <div class="eyebrow">⛳ GOLF NALSSI</div>
    <h1>골프장 날씨 · 전국 ${count}곳 10일 예보</h1>
    <p>골프장을 검색하거나 지도·목록에서 고르면, 기상청 단기예보와 노르웨이 MET 10일 예보로 만든 라운딩 날씨 페이지(시간대별 기온·강수확률·바람·낙뢰 위험)로 이동합니다. 3시간마다 자동 갱신됩니다.</p>
    ${kmaNotice}
    <div class="course-search" role="search">
      <label class="sr-only" for="courseSearch">골프장 검색</label>
      <div class="cs-box">
        <span class="cs-icon" aria-hidden="true">🔍</span>
        <input id="courseSearch" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" spellcheck="false"
          placeholder="골프장 이름·지역 검색 (예: 나인브릿지, ㄴㅇㅂ, 용인)"
          role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="courseSearchResults">
        <button type="button" class="cs-clear" id="courseSearchClear" aria-label="검색어 지우기" hidden>×</button>
      </div>
      <ul class="cs-results" id="courseSearchResults" role="listbox" aria-label="골프장 검색 결과" hidden></ul>
      <p class="cs-empty" id="courseSearchEmpty" role="status" aria-live="polite" hidden></p>
    </div>
  </section>

  <section class="panel map-panel" aria-label="지도에서 골프장 선택">
    <div id="map"></div>
    <div class="map-fallback" id="mapFallback">지도를 불러오지 못했습니다. 아래 목록에서 골프장을 선택하세요.</div>
    <div class="map-legend">${legend}</div>
    <div class="picker" id="picker">
      <div class="row">
        <div class="field"><label for="selCourse">골프장</label><select id="selCourse">${options}</select></div>
        <div class="field field-date"><label for="selDate">라운딩 날짜</label><input type="date" id="selDate" value="${tomorrow}" min="${todayStr}" max="${addDaysStr(todayStr, 9)}"></div>
        <button class="go" id="goBtn" type="button">예보 보기 →</button>
      </div>
      <div class="sel-note" id="selNote">지도 마커를 누르거나 목록에서 골프장을 선택하세요.</div>
      <div class="hint">날짜는 오늘부터 9일 뒤(10일 예보)까지 선택할 수 있습니다. 날짜를 바꾸면 <code>/courses/{id}/?date=YYYY-MM-DD</code>로 같은 페이지에서 바로 열립니다.</div>
    </div>
  </section>

  <section class="section" aria-labelledby="fav-h">
    <h2 class="section-h" id="fav-h">⭐ 내 즐겨찾기 <span class="count" id="favCount"></span></h2>
    <div id="favWrap"><div class="empty-fav">아직 즐겨찾기가 없습니다. 골프장 예보 페이지에서 <b>⭐ 즐겨찾기</b>를 누르면 여기에 카드로 모입니다.</div></div>
  </section>

  <section class="section" aria-labelledby="zones-h">
    <h2 class="section-h" id="zones-h">권역별 골프장 날씨</h2>
    <div class="zone-cards">${zoneCards}</div>
  </section>

  <section class="section" id="all-courses" aria-labelledby="all-h">
    <h2 class="section-h" id="all-h">전국 골프장 ${count}곳 오늘 날씨·10일 예보</h2>
    ${allList}
  </section>
</main>
${attributionFooter(forecast)}
<script type="application/json" id="home-courses">${safeJson(mapData)}</script>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""></script>
<script src="/assets/courses.js"></script>
<script src="/assets/search.js"></script>
<script>${homeInlineScript()}</script>
</body>
</html>`;

  return headHtml({ title, description, canonical, jsonLd, extraHead }) + `<body class="page-home">\n${body}`;
}

function addDaysStr(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function homeInlineScript() {
  return `(function(){
  var GW = window.GolfWeatherLib;
  if(!GW) return;
  var COURSES = JSON.parse(document.getElementById('home-courses').textContent);
  var byId = {}; COURSES.forEach(function(c){ byId[c.id]=c; });
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  var nowK = new Date(Date.now()+9*3600*1000);
  var today = nowK.getUTCFullYear()+'-'+String(nowK.getUTCMonth()+1).padStart(2,'0')+'-'+String(nowK.getUTCDate()).padStart(2,'0');
  function addDays(s,n){ var d=new Date(s+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
  var dateInput=document.getElementById('selDate');
  if(dateInput){ dateInput.min=today; dateInput.max=addDays(today,9); if(!dateInput.value) dateInput.value=addDays(today,1); }
  var sel=document.getElementById('selCourse');
  var noteEl=document.getElementById('selNote');
  function updateSelNote(){ var c=byId[sel.value]; if(noteEl) noteEl.innerHTML=c?('선택됨: <b>'+esc(c.name)+'</b> · '+esc(c.region)):'골프장을 선택하세요.'; }
  var goBtn=document.getElementById('goBtn');
  if(goBtn) goBtn.addEventListener('click',function(){ if(!sel.value){sel.focus();return;} var d=dateInput&&dateInput.value; location.href='/courses/'+sel.value+'/'+(d?('?date='+d):''); });

  var markers={};
  function initMap(){
    var mapEl=document.getElementById('map');
    if(typeof window.L==='undefined'||!mapEl){ if(mapEl) mapEl.style.display='none'; var fb=document.getElementById('mapFallback'); if(fb) fb.style.display='block'; return; }
    var map=window.L.map('map',{scrollWheelZoom:false,minZoom:6}).setView([36.4,127.9],7);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:16,attribution:'© OpenStreetMap'}).addTo(map);
    COURSES.forEach(function(c){
      var m=window.L.circleMarker([c.lat,c.lon],{radius:6,color:'#ffffff',weight:1.5,fillColor:GW.ZONE_COLOR[c.zone]||'#1668c4',fillOpacity:.9}).addTo(map);
      m.bindTooltip(c.name,{direction:'top',offset:[0,-4]});
      m.on('click',function(){
        sel.value=c.id; updateSelNote();
        var el=document.createElement('div');
        el.innerHTML='<div class="popup-name">'+esc(c.name)+'</div><div class="popup-region">'+esc(c.region)+' · '+esc(c.addr)+'</div>';
        var a=document.createElement('a'); a.className='popup-btn'; a.textContent='이 골프장 예보 보기 →';
        a.href='/courses/'+c.id+'/'+(dateInput&&dateInput.value?('?date='+dateInput.value):'');
        el.appendChild(a); m.bindPopup(el).openPopup();
      });
      markers[c.id]=m;
    });
    sel.addEventListener('change',function(){ var c=byId[sel.value]; if(c&&markers[c.id]){ map.panTo([c.lat,c.lon]); markers[c.id].openTooltip(); } updateSelNote(); });
  }

  var summary=null, summaryPromise=null;
  function loadSummary(){ if(!summaryPromise){ summaryPromise=fetch('/data/summary.json',{cache:'no-cache'}).then(function(r){return r.ok?r.json():null;}).catch(function(){return null;}).then(function(j){ summary=j; return j; }); } return summaryPromise; }
  function peekData(id,date){ if(!summary||!summary.courses||!summary.courses[id]) return null; var days=summary.courses[id].days||[]; for(var i=0;i<days.length;i++){ if(days[i].date===date) return days[i]; } return null; }
  function renderCard(f){
    var c=byId[f.course]; if(!c) return null;
    var a=document.createElement('a'); a.className='round'; a.href='/courses/'+c.id+'/?date='+f.date;
    var d=peekData(c.id,f.date);
    var peekHtml='<span class="d">예보 준비 중…</span>';
    if(d&&d.code!=null){ var w=GW.wmo(d.code); peekHtml='<span class="emo">'+w[1]+'</span><span class="t">'+GW.fmt(d.t,0)+'°</span><span class="d">'+esc(w[0])+'<br>'+(d.tempHour!=null?d.tempHour+'시':'대표값')+' 기준'+(d.pop!=null?' · 강수 '+GW.fmt(d.pop,0)+'%':'')+'</span>'; }
    else if(d){ peekHtml='<span class="d">예보 데이터 없음</span>'; }
    a.innerHTML='<div class="region">'+esc(c.region)+'</div><div class="cname">'+esc(c.name)+'</div><div class="rdate">📅 '+f.date.replace(/-/g,'.')+' ('+GW.weekday(f.date)+')</div><div class="peek">'+peekHtml+'</div><div class="go">상세 예보 보기 →</div>';
    var x=document.createElement('button'); x.type='button'; x.className='fav-x'; x.textContent='✕'; x.title='즐겨찾기 삭제'; x.setAttribute('aria-label','즐겨찾기 삭제');
    x.onclick=function(e){ e.preventDefault(); e.stopPropagation(); GW.removeFavorite(f.course,f.date); renderFavorites(); };
    a.appendChild(x);
    return a;
  }
  function renderFavorites(){
    var wrap=document.getElementById('favWrap'); if(!wrap) return;
    var favs=GW.getFavorites().filter(function(f){ return byId[f.course]; }).sort(function(a,b){ return a.date.localeCompare(b.date); });
    var count=document.getElementById('favCount'); if(count) count.textContent=favs.length?(favs.length+'개'):'';
    wrap.innerHTML='';
    if(!favs.length){ wrap.innerHTML='<div class="empty-fav">아직 즐겨찾기가 없습니다. 골프장 예보 페이지에서 <b>⭐ 즐겨찾기</b>를 누르면 여기에 카드로 모입니다.</div>'; return; }
    var grid=document.createElement('div'); grid.className='rounds';
    favs.forEach(function(f){ var card=renderCard(f); if(card) grid.appendChild(card); });
    wrap.appendChild(grid);
    if(!summary){ loadSummary().then(function(j){ if(!j) return; grid.innerHTML=''; favs.forEach(function(f){ var card=renderCard(f); if(card) grid.appendChild(card); }); }); }
  }

  initMap(); updateSelNote(); renderFavorites();
})();`;
}

/* ── 권역 허브 `/{zone}/` ──────────────────────────────── */
function renderZone(zone, forecast, records, todayStr) {
  const canonical = `${SITE}/${zone.slug}/`;
  const n = zone.courses.length;
  const title = `${zone.name} 골프장 날씨 — ${n}곳 10일 예보 | ${SITE_NAME}`;
  const description = `${zone.name} 지역 골프장 ${n}곳의 오늘과 10일 라운딩 날씨를 한눈에. 기상청 단기예보와 노르웨이 MET 예보로 기온·강수확률·바람·낙뢰 위험을 확인하세요.`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList', '@id': `${canonical}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '홈', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: `${zone.name} 골프장 날씨`, item: canonical }
        ]
      },
      {
        '@type': 'CollectionPage', '@id': `${canonical}#page`, url: canonical, name: title, description,
        inLanguage: 'ko-KR', isPartOf: { '@id': `${SITE}/#website` },
        dateModified: forecast.generatedAt || null,
        breadcrumb: { '@id': `${canonical}#breadcrumb` },
        mainEntity: {
          '@type': 'ItemList', numberOfItems: n,
          itemListElement: zone.courses.map((c, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/courses/${c.id}/`, name: c.name }))
        }
      }
    ]
  };

  const groups = new Map();
  for (const c of zone.courses) { if (!groups.has(c.region)) groups.set(c.region, []); groups.get(c.region).push(c); }
  const sections = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ko')).map(([region, list]) => {
    const items = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(c => {
      const t = todayLine(records[c.id], todayStr);
      return `<li><a href="/courses/${c.id}/"><span class="c-name">${esc(c.name)}</span><span class="c-region">${esc(c.region)}</span><span class="c-wx">${t.html}</span></a></li>`;
    }).join('');
    return `<section class="region-group"><h2>${esc(region)} <span>${list.length}곳</span></h2><ul class="course-list">${items}</ul></section>`;
  }).join('\n');

  const otherZones = ZONES.filter(z => z.slug !== zone.slug).map(z => `<a class="chip" href="/${z.slug}/">${esc(z.name)} 골프장 날씨</a>`).join('');

  const body = `${fixtureBanner(forecast)}
${siteHeader(zone.slug)}
<main class="wrap" id="main">
  <nav class="crumbs" aria-label="breadcrumb"><a href="/">홈</a><span aria-hidden="true">›</span><span aria-current="page">${esc(zone.name)} 골프장 날씨</span></nav>
  <header class="zone-head">
    <h1>${esc(zone.name)} 골프장 날씨</h1>
    <p class="sub">${esc(zone.name)} 지역 골프장 <b>${n}곳</b> · 오늘 라운딩 날씨와 10일 예보 · 3시간마다 자동 갱신</p>
    <p class="intro">골프장 이름을 누르면 시간대별 예보(06–19시), 강수확률·바람·낙뢰 위험, 같은 권역 다른 골프장이 표시됩니다. 오늘~3일은 기상청 단기예보, 이후는 노르웨이 MET 예보입니다.</p>
  </header>
  ${sections}
  <nav class="other-zones" aria-label="다른 권역"><h2>다른 권역 골프장 날씨</h2><div class="chips">${otherZones}</div></nav>
</main>
${attributionFooter(forecast)}
</body>
</html>`;

  return headHtml({ title, description, canonical, jsonLd }) + `<body class="page-zone">\n${body}`;
}

/* ── 코스 페이지 `/courses/{id}/` ──────────────────────── */
function weekdayIdx(dateStr) { return new Date(dateStr + 'T00:00:00Z').getUTCDay(); }

/** 받침 유무에 따라 주격 보조사 '은/는'을 붙인다 (예: 페럼클럽은, 아리지CC는) */
function withTopic(str) {
  const s = String(str).trim();
  const last = s.slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xAC00 && code <= 0xD7A3) return s + ((code - 0xAC00) % 28 !== 0 ? '은' : '는');
  if (/[0-9]/.test(last)) return s + '은';
  if (/[A-Za-z]/.test(last)) return s + '는';
  return s + '은';
}

export function buildCourseFaq(course, rec, todayStr) {
  const days = rec.days || [];
  const todayDay = days.find(d => d.date === todayStr) || days.find(d => d.date >= todayStr) || days[0] || null;
  const s0 = todayDay ? View.daySummary(todayDay) : null;
  const p0 = s0 && s0.primary;
  const qa = [];

  if (p0) {
    const [dsc] = wmo(p0.code);
    const risk = (s0 && s0.lightning) || Lib.capeRisk(null, p0.hasThunder);
    const when = p0.tempHour != null ? `${pad2(p0.tempHour)}시 무렵` : '대표 시각';
    const popTxt = p0.pop != null ? `${fmt(p0.pop, 0)}%` : '정보 없음';
    qa.push({
      q: `${course.name} 오늘 날씨는?`,
      a: `${todayDay.date.replace(/-/g, '.')}(${weekday(todayDay.date)}) ${withTopic(course.name)} ${dsc}이며 낙뢰 위험은 ${risk.tag}(${risk.txt})입니다. 낮 최고 ${fmt(p0.tmax, 0)}°C·최저 ${fmt(p0.tmin, 0)}°C, ${when} ${fmt(p0.temp, 0)}°C, 최대 강수확률 ${popTxt}(예상 강수량 ${fmt(p0.precip, 1)}mm), 최대 풍속 ${fmt(p0.wind, 0)}km/h로 예보됩니다. (${p0.sourceLabel} 기준)`
    });
  } else {
    qa.push({
      q: `${course.name} 오늘 날씨는?`,
      a: `${course.name}의 오늘 예보 데이터가 아직 준비되지 않았습니다. 예보는 3시간마다 자동으로 갱신됩니다.`
    });
  }

  const sat = days.find(d => weekdayIdx(d.date) === 6 && d.date >= todayStr);
  const sun = days.find(d => weekdayIdx(d.date) === 0 && d.date >= todayStr);
  const descDay = d => {
    const s = View.daySummary(d), p = s && s.primary;
    if (!p) return null;
    const [dsc] = wmo(p.code);
    const lr = s.lightning;
    return `${d.date.slice(5).replace('-', '.')}(${weekday(d.date)})은 ${dsc}, 최고 ${fmt(p.tmax, 0)}°C·최저 ${fmt(p.tmin, 0)}°C, ${p.pop != null ? `강수확률 ${fmt(p.pop, 0)}%` : '강수확률 정보 없음'}${lr ? `, 낙뢰 위험은 ${lr.tag}` : ''}`;
  };
  const wparts = [sat, sun].filter(Boolean).map(descDay).filter(Boolean);
  qa.push({
    q: `${course.name} 주말(토·일) 날씨는?`,
    a: wparts.length
      ? `앞으로 10일 예보에서 ${wparts.join(' / ')}입니다. 주말 라운딩 전날 저녁과 당일 아침에 최신 예보를 다시 확인하세요.`
      : '주말 날짜가 아직 10일 예보 범위 밖이라 준비 중입니다. 예보가 범위에 들어오면 자동으로 표시됩니다.'
  });

  if (p0) {
    const popTxt = p0.pop != null ? `${fmt(p0.pop, 0)}%` : '제공되지 않음(노르웨이 MET 예보는 강수확률 미제공)';
    let adv;
    if (p0.pop == null) adv = '3일 이후 예보는 강수확률 대신 예상 강수량(mm)을 확인하세요.';
    else if (p0.pop >= 60) adv = '비 소식이 있어 우비·방수 복장과 골프장 우천 규정을 확인하는 것이 좋습니다.';
    else if (p0.pop >= 30) adv = '국지성 소나기 가능성이 있어 출발 전 다시 확인하는 것이 좋습니다.';
    else adv = '현재 예보상 비 가능성은 낮은 편입니다.';
    qa.push({
      q: `${course.name} 라운딩에 비 올 확률은?`,
      a: `${todayDay.date.replace(/-/g, '.')} 06–19시 라운딩 시간대 최대 강수확률은 ${popTxt}이고 예상 강수량은 ${fmt(p0.precip, 1)}mm입니다. ${adv} 기상청 단기예보 기준이며, 3일 이후는 노르웨이 MET 예보를 참고합니다.`
    });
  } else {
    qa.push({ q: `${course.name} 라운딩에 비 올 확률은?`, a: '예보 데이터가 준비되면 06–19시 라운딩 시간대 기준 강수확률을 안내합니다.' });
  }
  return qa;
}

function courseJsonLd(course, canonical, title, description, faq, forecast) {
  const zone = ZONE_BY_NAME[course.zone];
  const graph = [
    {
      '@type': 'GolfCourse', '@id': `${canonical}#course`, name: course.name, ...(course.alias ? { alternateName: course.alias } : {}), url: canonical,
      address: { '@type': 'PostalAddress', streetAddress: course.addr, addressRegion: course.region, addressCountry: 'KR' },
      geo: { '@type': 'GeoCoordinates', latitude: course.lat, longitude: course.lon }
    },
    {
      '@type': 'BreadcrumbList', '@id': `${canonical}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '홈', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: course.zone, item: `${SITE}/${zone.slug}/` },
        { '@type': 'ListItem', position: 3, name: `${course.name} 날씨`, item: canonical }
      ]
    },
    {
      '@type': 'WebPage', '@id': `${canonical}#webpage`, url: canonical, name: title, description,
      inLanguage: 'ko-KR', isPartOf: { '@id': `${SITE}/#website` },
      dateModified: forecast.generatedAt || null,
      breadcrumb: { '@id': `${canonical}#breadcrumb` }, about: { '@id': `${canonical}#course` }
    }
  ];
  if (faq && faq.length) {
    graph.push({
      '@type': 'FAQPage', '@id': `${canonical}#faq`,
      mainEntity: faq.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } }))
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

function courseInlineScript() {
  return `(function(){
  var GW = window.GolfWeatherLib, V = window.GolfForecastView;
  if(!GW || !V) return;
  var rec = JSON.parse(document.getElementById('course-data').textContent);
  var meta = JSON.parse(document.getElementById('course-meta').textContent);
  var cardEl = document.getElementById('today-card');
  var dailyWrap = document.getElementById('daily-wrap');
  var dateSel = document.getElementById('dateSel');
  var favBtn = document.getElementById('favBtn');
  var curDate = meta.defaultDate;

  function hasDate(d){ return (rec.days||[]).some(function(x){ return x.date===d; }); }
  function paintFav(){
    if(!favBtn) return;
    var on = GW.isFavorite(meta.id, curDate);
    favBtn.classList.toggle('on', on);
    favBtn.textContent = on ? '★ 즐겨찾기됨' : '☆ 즐겨찾기';
    favBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function render(d, updateUrl){
    if(!hasDate(d)) return;
    curDate = d;
    cardEl.innerHTML = V.renderForecastCard(rec, d, { today: meta.today, course: meta });
    dailyWrap.innerHTML = V.renderDailyTable(rec, meta.today, d);
    if(dateSel && dateSel.value !== d) dateSel.value = d;
    paintFav();
    if(updateUrl){
      var u = new URL(location.href);
      if(d === meta.today) u.searchParams.delete('date'); else u.searchParams.set('date', d);
      history.replaceState(null, '', u.pathname + (u.search || ''));
    }
  }
  if(favBtn) favBtn.addEventListener('click', function(){
    if(GW.isFavorite(meta.id, curDate)) GW.removeFavorite(meta.id, curDate); else GW.addFavorite(meta.id, curDate);
    paintFav();
  });
  // 동반자에게 공유: 모바일은 공유 창(navigator.share), 미지원 브라우저는 링크+요약 복사
  var shareBtn = document.getElementById('shareBtn');
  function shareLabel(t){ if(!shareBtn) return; var o = shareBtn.getAttribute('data-label') || shareBtn.textContent; shareBtn.setAttribute('data-label', o); shareBtn.textContent = t; setTimeout(function(){ shareBtn.textContent = o; }, 2200); }
  function copyText(t){
    if(navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    return new Promise(function(ok, no){ try{ var ta=document.createElement('textarea'); ta.value=t; ta.setAttribute('readonly',''); ta.style.position='fixed'; ta.style.opacity='0'; document.body.appendChild(ta); ta.select(); var r=document.execCommand('copy'); document.body.removeChild(ta); r?ok():no(); }catch(e){ no(e); } });
  }
  if(shareBtn) shareBtn.addEventListener('click', function(){
    var url = location.origin + location.pathname + (curDate !== meta.today ? '?date=' + curDate : '');
    var day = (rec.days||[]).filter(function(x){ return x.date===curDate; })[0];
    var line = (day && V.shareLine) ? V.shareLine(day) : curDate;
    var title = meta.name + ' 라운딩 날씨';
    var text = meta.name + ' ' + line + ' (골프날씨 · 자료: 기상청·MET)';
    if(navigator.share){
      navigator.share({ title: title, text: text, url: url }).catch(function(){});
      return;
    }
    copyText(text + '\\n' + url).then(function(){ shareLabel('✓ 링크를 복사했습니다'); }, function(){ shareLabel('복사하지 못했습니다 — 주소창을 복사해 주세요'); });
  });
  if(dateSel) dateSel.addEventListener('change', function(){ if(dateSel.value) render(dateSel.value, true); });
  if(dailyWrap) dailyWrap.addEventListener('click', function(e){ var tr = e.target.closest ? e.target.closest('tr[data-date]') : null; if(tr) render(tr.getAttribute('data-date'), true); });
  var qd = new URLSearchParams(location.search).get('date');
  if(qd && /^\\d{4}-\\d{2}-\\d{2}$/.test(qd) && hasDate(qd)) render(qd, false);
  else paintFav();
})();`;
}

// 검색 별칭(alias): 정식명과 통칭이 다른 구장은 제목·설명에 '정식명(별칭)'으로 1회 노출한다.
function nameWithAlias(course) {
  return course.alias ? `${course.name}(${course.alias})` : course.name;
}

function renderCourse(course, rec, forecast, todayStr) {
  const zone = ZONE_BY_NAME[course.zone];
  const canonical = `${SITE}/courses/${course.id}/`;
  const title = `${nameWithAlias(course)} 날씨 · 10일 예보 — ${course.region} | ${SITE_NAME}`;
  const description = `${course.alias ? `${course.name}(${course.alias} · ${course.region})` : `${course.name}(${course.region})`} 라운딩 날씨. 기상청 단기예보와 노르웨이 MET 10일 예보로 시간대별 기온·강수확률·바람·낙뢰 위험을 확인하세요. 3시간마다 자동 갱신.`;

  const days = rec.days || [];
  const defaultDate = days.find(d => d.date === todayStr) ? todayStr
    : (days.find(d => d.date >= todayStr) || days[0] || { date: todayStr }).date;
  const faq = buildCourseFaq(course, rec, todayStr);
  const jsonLd = courseJsonLd(course, canonical, title, description, faq, forecast);

  const cardHtml = View.renderForecastCard(rec, defaultDate, { today: todayStr, course });
  const dailyHtml = View.renderDailyTable(rec, todayStr, defaultDate);

  const related = GOLF_COURSES.filter(x => x.zone === course.zone && x.id !== course.id)
    .sort((a, b) => ((a.region === course.region ? 0 : 1) - (b.region === course.region ? 0 : 1)) || a.name.localeCompare(b.name, 'ko'))
    .slice(0, 12);
  const sameRegionCount = GOLF_COURSES.filter(x => x.zone === course.zone && x.region === course.region && x.id !== course.id).length;
  const relatedTitle = sameRegionCount ? `${course.region}·${course.zone} 다른 골프장 날씨` : `${course.zone} 다른 골프장 날씨`;

  const embeddedRec = {
    id: rec.id, updatedAt: rec.updatedAt || null, kmaIssued: rec.kmaIssued || null,
    metUpdatedAt: rec.metUpdatedAt || null, metLabel: rec.metLabel || null, days: rec.days || []
  };
  const embeddedMeta = {
    id: course.id, name: course.name, zone: course.zone, region: course.region, addr: course.addr,
    lat: course.lat, lon: course.lon, today: todayStr, defaultDate
  };

  // 공유 미리보기 문구: 오늘·내일 예보 한 줄(출처 예보 수치 그대로) + 출처·발표 시각
  const shareDays = days.filter(d => d.date >= todayStr);
  const lineToday = shareDays[0] && shareDays[0].date === todayStr ? View.shareLine(shareDays[0]) : '';
  const lineNext = shareDays.find(d => d.date === addDaysStr(todayStr, 1));
  const stampTxt = [rec.kmaIssued && rec.kmaIssued.label ? `기상청 ${rec.kmaIssued.label} 발표` : '', rec.metLabel ? `MET ${rec.metLabel} 발표` : ''].filter(Boolean).join(' · ');
  const ogTitle = lineToday ? `${course.name} 날씨 · 오늘 ${lineToday}` : `${course.name} 날씨 · 10일 예보`;
  const ogDescription = [lineNext ? `내일 ${View.shareLine(lineNext)}` : '', '시간대별 기온·바람·강수 10일 예보', `자료: 기상청 단기예보·노르웨이 MET${stampTxt ? ` (${stampTxt})` : ''}`].filter(Boolean).join(' · ');
  const diningSection = renderDiningSection(course, DINING.byCourse[course.id], DINING.inquiryUrl, esc);
  const diningHtml = diningSection ? `  ${diningSection}\n` : '';   // 데이터가 없으면 페이지 HTML 을 바꾸지 않는다
  const minD = days.length ? days[0].date : defaultDate;
  const maxD = days.length ? days[days.length - 1].date : defaultDate;

  const body = `${fixtureBanner(forecast)}
${siteHeader(zone.slug)}
<main class="wrap" id="main">
  <nav class="crumbs" aria-label="breadcrumb"><a href="/">홈</a><span aria-hidden="true">›</span><a href="/${zone.slug}/">${esc(course.zone)}</a><span aria-hidden="true">›</span><span aria-current="page">${esc(course.name)} 날씨</span></nav>
  <header class="course-head">
    <h1>${esc(course.name)} 날씨</h1>
    <p class="sub">${esc(course.zone)} · ${esc(course.region)} · ${esc(course.addr)}</p>
    <div class="stamp">자료 기준시각: ${View.sourceStamp(rec)} <span class="sep">·</span> 3시간마다 자동 갱신</div>
    <div class="head-actions">
      <button type="button" class="favbtn" id="favBtn" aria-pressed="false">☆ 즐겨찾기</button>
      <button type="button" class="favbtn sharebtn" id="shareBtn">📤 동반자에게 공유</button>
      <label class="date-pick">날짜 <input type="date" id="dateSel" value="${defaultDate}" min="${minD}" max="${maxD}"></label>
    </div>
  </header>
  <section id="today-card" aria-label="선택 날짜 라운딩 날씨">${cardHtml}</section>
  <section class="panel-block" aria-labelledby="daily-h">
    <h2 id="daily-h" class="section-h">10일 예보 — ${esc(course.name)}</h2>
    <div class="tbl-scroll" id="daily-wrap">${dailyHtml}</div>
    <p class="hint">오늘~3일은 기상청 단기예보(강수확률 포함), 4일 이후는 노르웨이 MET 예보(6시간 구간)입니다. 표의 날짜 행을 누르면 그 날짜 예보로 바뀝니다. 기상청 단기예보는 뇌우·낙뢰 정보를 제공하지 않아, 낙뢰 위험은 같은 날짜·시간대의 MET 뇌우 신호가 있으면 ‘높음’, 없으면 ‘확인 불가’로 표시합니다.</p>
  </section>
${diningHtml}  <section class="panel-block faq" aria-labelledby="faq-h">
    <h2 id="faq-h" class="section-h">자주 묻는 질문</h2>
    ${faq.map((x, i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(x.q)}</summary><p>${esc(x.a)}</p></details>`).join('\n    ')}
  </section>
  <section class="panel-block" aria-labelledby="rel-h">
    <h2 id="rel-h" class="section-h">${esc(relatedTitle)}</h2>
    <ul class="chip-links">${related.map(x => `<li><a href="/courses/${x.id}/">${esc(x.name)} <span>${esc(x.region)}</span></a></li>`).join('')}</ul>
    <p class="more"><a href="/${zone.slug}/">${esc(course.zone)} 골프장 날씨 ${zone.courses.length}곳 전체 보기 →</a></p>
  </section>
</main>
${attributionFooter(forecast)}
<script type="application/json" id="course-data">${safeJson(embeddedRec)}</script>
<script type="application/json" id="course-meta">${safeJson(embeddedMeta)}</script>
<script src="/assets/courses.js"></script>
<script src="/assets/forecast-view.js"></script>
<script>${courseInlineScript()}</script>
</body>
</html>`;

  return headHtml({ title, description, canonical, jsonLd, ogTitle, ogDescription }) + `<body class="page-course">\n${body}`;
}

/* ── 404 · robots · sitemap · _headers ─────────────────── */
function render404(forecast) {
  const canonical = `${SITE}/`;
  const body = `<body class="page-404"><main class="wrap"><h1>페이지를 찾을 수 없습니다</h1><p>주소가 바뀌었거나 없는 골프장입니다. <a href="/">골프날씨 홈</a>에서 권역별 골프장 날씨를 확인하세요.</p><div class="chips">${ZONES.map(z => `<a class="chip" href="/${z.slug}/">${esc(z.name)} 골프장 날씨</a>`).join('')}</div></main></body></html>`;
  return headHtml({ title: `페이지를 찾을 수 없습니다 | ${SITE_NAME}`, description: '요청한 페이지를 찾을 수 없습니다.', canonical, noindex: true }) + '\n' + body;
}

function sitemapXml(lastmod, urls) {
  const items = urls.map(u => `  <url><loc>${xmlEsc(u.loc)}</loc><lastmod>${xmlEsc(lastmod)}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</urlset>\n`;
}

/* 초기 제출용 sitemap.xml — 홈 1 + 권역 허브 6 + 우선 색인 코스(설정 슬러그)만 */
function buildSitemap(lastmod) {
  const urls = [];
  urls.push({ loc: `${SITE}/`, priority: '1.0', changefreq: 'hourly' });
  for (const z of ZONES) urls.push({ loc: `${SITE}/${z.slug}/`, priority: '0.8', changefreq: 'daily' });
  for (const c of PRIORITY_COURSES) urls.push({ loc: `${SITE}/courses/${c.id}/`, priority: '0.8', changefreq: 'daily' });
  return sitemapXml(lastmod, urls);
}

/* 2단계 확장용 sitemap-all.xml — 홈 1 + 권역 6 + 코스 전체 = 1 + 6 + 코스 수 URL */
function buildAllSitemap(lastmod, courses) {
  const urls = [];
  urls.push({ loc: `${SITE}/`, priority: '1.0', changefreq: 'hourly' });
  for (const z of ZONES) urls.push({ loc: `${SITE}/${z.slug}/`, priority: '0.8', changefreq: 'daily' });
  for (const c of courses) urls.push({ loc: `${SITE}/courses/${c.id}/`, priority: '0.7', changefreq: 'daily' });
  return sitemapXml(lastmod, urls);
}

/* ── 빌드 ──────────────────────────────────────────────── */
async function writeDist(rel, content) {
  const file = path.join(DIST, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}
async function copyAsset(relSrc, relDst = relSrc) {
  const src = path.join(ROOT, relSrc);
  const dst = path.join(DIST, relDst);
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.copyFile(src, dst);
}

async function walkFiles(dir) {
  const out = [];
  for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...await walkFiles(p)); else out.push(p);
  }
  return out;
}

async function main() {
  const forecast = await loadForecast();
  const now = new Date();
  const todayStr = kstToday(now);
  const buildIso = now.toISOString();

  DINING = DINING_RAW && DINING_RAW.__parseError
    ? { byCourse: {}, inquiryUrl: '', problems: [`content/dining.json 읽기 실패: ${DINING_RAW.__parseError}`], warnings: [], total: 0 }
    : validateDining(DINING_RAW, GOLF_COURSES.map(c => c.id), todayStr);

  const records = {};
  for (const c of GOLF_COURSES) records[c.id] = normalizeRecord(c, forecast.courses ? forecast.courses[c.id] : null, forecast);

  await fs.rm(DIST, { recursive: true, force: true });
  await fs.mkdir(DIST, { recursive: true });

  // 정적 자산
  await copyAsset('assets/style.css');
  await copyAsset('assets/favicon.svg');
  await copyAsset('assets/og-cover.png');
  await copyAsset('assets/courses.js');
  await copyAsset('assets/forecast-view.js');
  await copyAsset('assets/search.js');

  // HTML 164장
  let htmlCount = 0;
  await writeDist('index.html', renderHome(forecast, records, todayStr)); htmlCount++;
  for (const z of ZONES) {
    await writeDist(`${z.slug}/index.html`, renderZone(z, forecast, records, todayStr)); htmlCount++;
  }
  for (const c of GOLF_COURSES) {
    await writeDist(`courses/${c.id}/index.html`, renderCourse(c, records[c.id], forecast, todayStr)); htmlCount++;
    const rec = records[c.id];
    await writeDist(`data/courses/${c.id}.json`, JSON.stringify({
      id: rec.id, updatedAt: rec.updatedAt || null, kmaIssued: rec.kmaIssued || null,
      metUpdatedAt: rec.metUpdatedAt || null, metLabel: rec.metLabel || null, days: rec.days || []
    }));
  }

  // 주변 식당 클릭 집계용 이동 페이지(/go/{코스}/{식당}/{map|tel}/) — 방문 통계에 클릭으로 잡힘
  const goPages = buildGoPages(DINING.byCourse, esc);
  for (const g of goPages) await writeDist(g.rel, g.html);

  // 클라이언트용 요약 JSON (홈 즐겨찾기 카드)
  const summary = { generatedAt: forecast.generatedAt || buildIso, today: todayStr, fixture: !!forecast.fixture, courses: {} };
  for (const c of GOLF_COURSES) {
    const rec = records[c.id];
    summary.courses[c.id] = {
      name: c.name, zone: c.zone, region: c.region,
      days: (rec.days || []).slice(0, 10).map(day => {
        const s = View.daySummary(day); const p = s && s.primary;
        if (!p) return null;
        return {
          date: day.date, tempHour: p.tempHour, t: p.temp, code: p.code, pop: p.pop,
          tmax: p.tmax, tmin: p.tmin, wind: p.wind, precip: p.precip,
          source: p.source, hasThunder: p.hasThunder,
          lightning: s && s.lightning ? { tag: s.lightning.tag, cls: s.lightning.cls, code: s.lightning.code } : null
        };
      }).filter(Boolean)
    };
  }
  await writeDist('data/summary.json', JSON.stringify(summary));

  // robots · sitemap · 404 · _headers
  await writeDist('robots.txt', `User-agent: *\nAllow: /\nDisallow: /go/\n\nSitemap: ${SITE}/sitemap.xml\n`);
  const sitemap = buildSitemap(buildIso);
  const sitemapAll = buildAllSitemap(buildIso, GOLF_COURSES);
  await writeDist('sitemap.xml', sitemap);
  await writeDist('sitemap-all.xml', sitemapAll);
  await writeDist('404.html', render404(forecast));
  await writeDist('_headers', `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin

/assets/*
  Cache-Control: public, max-age=86400

/data/*
  Cache-Control: public, max-age=300, must-revalidate
`);

  // ── 자체 검증 ──
  const allFiles = await walkFiles(DIST);
  const goDir = path.join(DIST, 'go') + path.sep;
  const htmlFiles = allFiles.filter(f => f.endsWith('.html') && !f.startsWith(goDir));
  const sitemapLocs = (sitemap.match(/<loc>/g) || []).length;
  const sitemapAllLocs = (sitemapAll.match(/<loc>/g) || []).length;
  const forbidden = [
    new RegExp(['open', 'meteo'].join('-'), 'i'),
    new RegExp(['ja', 'keem'].join(''), 'i')
  ];
  const key = (process.env.KMA_SERVICE_KEY || '').trim();
  const leaks = [];
  for (const f of allFiles) {
    if (f.endsWith('.png')) continue;
    const txt = await fs.readFile(f, 'utf8');
    if (forbidden.some(re => re.test(txt))) leaks.push(`${path.relative(DIST, f)}: 금지 문자열(외부 예보 API·옛 계정명)`);
    if (key && txt.includes(key)) leaks.push(`${path.relative(DIST, f)}: KMA_SERVICE_KEY 값 노출`);
  }
  const expectedHtml = 1 + ZONES.length + GOLF_COURSES.length;
  const kmaCourseCount = countKmaCourses(records);
  const expectedPriorityLocs = 1 + ZONES.length + PRIORITY_COURSES.length;
  const problems = [];
  if (htmlCount !== expectedHtml) problems.push(`HTML 수 불일치: ${htmlCount} ≠ ${expectedHtml}`);
  if (htmlFiles.length !== expectedHtml + 1) problems.push(`dist HTML 파일 수(404 포함): ${htmlFiles.length} ≠ ${expectedHtml + 1}`);
  if (PRIORITY_UNKNOWN.length) problems.push(`sitemapPriorityCourseSlugs 에 없는 코스 id: ${PRIORITY_UNKNOWN.join(', ')}`);
  if (PRIORITY_DUPES.length) problems.push(`sitemapPriorityCourseSlugs 중복: ${[...new Set(PRIORITY_DUPES)].join(', ')}`);
  if (!PRIORITY_COURSES.length) problems.push('sitemapPriorityCourseSlugs 가 비어 있음');
  if (sitemapLocs !== expectedPriorityLocs) problems.push(`sitemap.xml URL 수: ${sitemapLocs} ≠ ${expectedPriorityLocs}`);
  if (sitemapAllLocs !== expectedHtml) problems.push(`sitemap-all.xml URL 수: ${sitemapAllLocs} ≠ ${expectedHtml}`);
  // 우선 sitemap URL 은 모두 전체 sitemap-all 에도 있어야 한다
  const allLocSet = new Set([...sitemapAll.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]));
  for (const m of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    if (!allLocSet.has(m[1])) problems.push(`sitemap.xml URL 이 sitemap-all.xml 에 없음: ${m[1]}`);
  }
  // 모든 페이지의 인라인 스크립트(type 없는 <script>)는 문법 오류가 없어야 한다(문자열 이스케이프 실수로 페이지 기능이 통째로 멈추는 것 방지)
  for (const f of allFiles.filter(x => x.endsWith('.html'))) {
    const txt = await fs.readFile(f, 'utf8');
    for (const m of txt.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      try { new Function(m[1]); } catch (e) { problems.push(`${path.relative(DIST, f)}: 인라인 스크립트 문법 오류 — ${e.message}`); break; }
    }
  }
  // 164개 일반 HTML 에는 noindex 가 없어야 한다(404 만 noindex)
  for (const f of htmlFiles) {
    if (path.basename(f) === '404.html') continue;
    const txt = await fs.readFile(f, 'utf8');
    if (/name="robots" content="noindex/.test(txt)) problems.push(`${path.relative(DIST, f)}: noindex 설정됨`);
  }
  // 낙뢰 안전 검증: 기상청 단기예보 구간(primary=kma)은 절대 '낮음'으로 단정하지 않는다
  let allRiskDays = 0, kmaRiskDays = 0, kmaLowRiskDays = 0, thunderRiskDays = 0, unknownRiskDays = 0, metLowRiskDays = 0;
  for (const c of GOLF_COURSES) {
    for (const d of (records[c.id].days || [])) {
      const s = View.daySummary(d);
      if (!s || !s.primary || !s.lightning) continue;
      allRiskDays++;
      if (s.primary.source === 'kma') {
        kmaRiskDays++;
        if (s.lightning.tag === '낮음' || s.lightning.level === 'low') kmaLowRiskDays++;
      } else if (s.lightning.level === 'low') metLowRiskDays++;
      if (s.lightning.level === 'high') thunderRiskDays++;
      if (s.lightning.level === 'unknown') unknownRiskDays++;
    }
  }
  if (DINING.problems.length) problems.push('주변 식당 데이터(content/dining.json) 오류:\n  ' + DINING.problems.join('\n  '));
  if (goPages.length !== allFiles.filter(f => f.startsWith(goDir) && f.endsWith('.html')).length) problems.push('이동 페이지(/go/) 수 불일치');
  if (kmaLowRiskDays) problems.push(`기상청 구간에 낙뢰 위험 '낮음'이 ${kmaLowRiskDays}건 있음(0건이어야 함)`);
  if (leaks.length) problems.push('금지 문자열 발견:\n  ' + leaks.join('\n  '));

  console.log(`[빌드] HTML ${htmlCount}장 (홈 1 · 권역 ${ZONES.length} · 코스 ${GOLF_COURSES.length}) + 404 → dist/`);
  console.log(`[빌드] sitemap.xml URL ${sitemapLocs}개 (홈 1 + 권역 ${ZONES.length} + 우선 코스 ${PRIORITY_COURSES.length}) · sitemap-all.xml URL ${sitemapAllLocs}개 · robots.txt Sitemap=${SITE}/sitemap.xml · 데이터 JSON ${GOLF_COURSES.length + 1}개`);
  const htmlTotal = allFiles.filter(f => f.endsWith('.html')).length;
  console.log(`[빌드] 총 파일 ${allFiles.length}개 · HTML ${htmlTotal}개(404 포함) · fixture=${!!forecast.fixture} · today=${todayStr}`);
  console.log(`[고지] KMA 데이터 있는 코스 ${kmaCourseCount}/${GOLF_COURSES.length}${kmaCourseCount === 0 ? ` → 홈에 임시 고지 자동 표시("${KMA_NOTICE_TEXT}")` : ' → 홈 임시 고지 없음'}`);
  console.log(`[식당] 코스 ${Object.keys(DINING.byCourse).length}곳 · 식당 ${DINING.total}곳 · 이동 페이지 ${goPages.length}장${DINING.warnings.length ? ` · 경고 ${DINING.warnings.length}건` : ''}`);
  for (const w of DINING.warnings) console.warn(`[식당 경고] ${w}`);
  console.log(`[낙뢰] 일별 ${allRiskDays}건 중 기상청 구간 ${kmaRiskDays}건(낮음 ${kmaLowRiskDays}건) · 높음 ${thunderRiskDays} · 확인 불가 ${unknownRiskDays} · MET 전용 낮음 ${metLowRiskDays}`);
  if (problems.length) {
    console.error('[검증 실패]\n - ' + problems.join('\n - '));
    process.exitCode = 1;
  } else {
    console.log('[검증] HTML 수 · sitemap.xml/sitemap-all.xml URL 수 · 우선 코스 설정 · 금지 문자열(외부 예보 API·옛 계정명·키) 없음 — OK');
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch(err => {
    console.error('[빌드 오류]', err && err.stack ? err.stack : err);
    process.exitCode = 1;
  });
}
