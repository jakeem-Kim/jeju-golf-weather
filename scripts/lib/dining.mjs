/**
 * 코스별 주변 식당(아침·점심·저녁) 데이터 — 검증 · 코스 페이지 섹션 렌더링 · 클릭 집계용 이동 페이지
 * 외부 패키지 0개. 데이터 원본: content/dining.json
 *
 * 원칙
 *  - 무료 큐레이션과 유료 스폰서는 화면에서 분리하고, 스폰서는 항상 '광고'로 표시한다.
 *  - 남의 리뷰·평점·사진은 싣지 않는다(해당 필드가 있으면 빌드 실패). 이름 + 지도 링크 + 직접 쓴 한 줄만.
 *  - 항목마다 출처와 확인일(verifiedAt)을 남기고, 화면에도 확인일과 '방문 전 확인' 문구를 보인다.
 *  - 식당 링크는 /go/{코스}/{식당}/{map|tel}/ 이동 페이지를 거쳐, 방문 통계에 지도·전화 클릭이 따로 잡히게 한다.
 */

export const MEALS = ['breakfast', 'lunch', 'dinner'];
export const MEAL_LABEL = { breakfast: '아침', lunch: '점심', dinner: '저녁' };
export const STALE_DAYS = 60;
const FORBIDDEN_KEYS = ['photo', 'photos', 'image', 'images', 'imageUrl', 'thumbnail', 'rating', 'ratings', 'score', 'review', 'reviews'];
const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TEL_RE = /^0\d{1,2}-?\d{3,4}-?\d{4}$/;

const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function isHttpsUrl(u) {
  try { return new URL(String(u)).protocol === 'https:'; } catch { return false; }
}
function isValidDate(s) {
  if (!DATE_RE.test(String(s || ''))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}

/**
 * 데이터 검증·정리.
 * @returns {{ byCourse: Record<string, {curated: object[], sponsored: object[]}>, inquiryUrl: string, problems: string[], warnings: string[], total: number }}
 *   problems 가 있으면 빌드를 실패시킨다. warnings 는 출력만 한다.
 */
export function validateDining(raw, courseIds, todayStr) {
  const problems = [];
  const warnings = [];
  const byCourse = {};
  let total = 0;
  const known = new Set(courseIds);

  if (!raw || typeof raw !== 'object') return { byCourse, inquiryUrl: '', problems: ['dining.json 이 객체가 아님'], warnings, total };
  if (raw.version !== 1) problems.push(`dining.json version 은 1 이어야 함(현재: ${JSON.stringify(raw.version)})`);
  const inquiryUrl = raw.inquiryUrl ? String(raw.inquiryUrl).trim() : '';
  if (inquiryUrl && !isHttpsUrl(inquiryUrl) && !/^mailto:[^@\s]+@[^@\s]+$/.test(inquiryUrl)) problems.push('inquiryUrl 은 https:// 주소 또는 mailto: 여야 함');
  const courses = raw.courses;
  if (!courses || typeof courses !== 'object' || Array.isArray(courses)) {
    problems.push('dining.json courses 는 { 코스id: [식당...] } 객체여야 함');
    return { byCourse, inquiryUrl, problems, warnings, total };
  }

  for (const [courseId, list] of Object.entries(courses)) {
    const where = `courses.${courseId}`;
    if (!known.has(courseId)) { problems.push(`${where}: 없는 코스 id`); continue; }
    if (!Array.isArray(list)) { problems.push(`${where}: 배열이어야 함`); continue; }
    const seen = new Set();
    const curated = [];
    const sponsored = [];
    const sponsoredMeals = {};
    list.forEach((e, i) => {
      const at = `${where}[${i}]${e && e.id ? `(${e.id})` : ''}`;
      if (!e || typeof e !== 'object' || Array.isArray(e)) { problems.push(`${at}: 객체여야 함`); return; }
      const bad = FORBIDDEN_KEYS.filter(k => Object.prototype.hasOwnProperty.call(e, k));
      if (bad.length) problems.push(`${at}: 싣지 않는 필드(${bad.join(', ')}) — 남의 사진·평점·리뷰는 허락 없이 쓰지 않음`);
      if (!ID_RE.test(String(e.id || ''))) problems.push(`${at}: id 는 영문 소문자·숫자·하이픈 1~40자`);
      else if (seen.has(e.id)) problems.push(`${at}: 같은 코스 안에서 id 중복`);
      else seen.add(e.id);
      const name = String(e.name || '').trim();
      if (!name || name.length > 40) problems.push(`${at}: name 은 1~40자`);
      const meals = Array.isArray(e.meal) ? e.meal : [e.meal];
      if (!meals.length || meals.some(m => !MEALS.includes(m))) problems.push(`${at}: meal 은 ${MEALS.join('/')} 중 하나 이상`);
      if (!Number.isInteger(e.driveMin) || e.driveMin < 0 || e.driveMin > 120) problems.push(`${at}: driveMin 은 0~120 정수(차로 걸리는 분)`);
      if (!isHttpsUrl(e.mapUrl)) problems.push(`${at}: mapUrl 은 https:// 지도 링크`);
      if (e.tel != null && e.tel !== '' && !TEL_RE.test(String(e.tel))) problems.push(`${at}: tel 형식 오류(예: 064-123-4567)`);
      if (e.note != null && String(e.note).length > 60) problems.push(`${at}: note 는 60자 이내`);
      if (e.hours != null && (typeof e.hours !== 'string' || !e.hours.trim() || e.hours.length > 40)) problems.push(`${at}: hours 는 1~40자 문자열(예: 06:00~15:00)`);
      if (e.closed != null && (typeof e.closed !== 'string' || !e.closed.trim() || e.closed.length > 20)) problems.push(`${at}: closed 는 1~20자 문자열(예: 수요일)`);
      if (!Array.isArray(e.sources) || !e.sources.length || e.sources.some(s => !isHttpsUrl(s))) problems.push(`${at}: sources 에 확인한 출처 https 주소 1개 이상`);
      if (!isValidDate(e.verifiedAt)) problems.push(`${at}: verifiedAt 은 YYYY-MM-DD`);
      else if (todayStr && e.verifiedAt > todayStr) problems.push(`${at}: verifiedAt 이 미래 날짜`);
      else if (todayStr && daysBetween(e.verifiedAt, todayStr) > STALE_DAYS) warnings.push(`${at}: 확인일 ${e.verifiedAt} — ${STALE_DAYS}일 넘음, 영업 여부 재확인 필요`);
      if (e.sponsored != null && typeof e.sponsored !== 'boolean') problems.push(`${at}: sponsored 는 true/false`);

      const entry = {
        id: e.id, name, meals: meals.filter(m => MEALS.includes(m)), driveMin: e.driveMin, mapUrl: e.mapUrl,
        tel: e.tel ? String(e.tel) : '', note: e.note ? String(e.note) : '',
        hours: e.hours ? String(e.hours).trim() : '', closed: e.closed ? String(e.closed).trim() : '',
        verifiedAt: e.verifiedAt, sponsored: e.sponsored === true
      };
      if (entry.sponsored) {
        if (!isValidDate(e.sponsorUntil)) { problems.push(`${at}: 광고(sponsored) 항목은 sponsorUntil(YYYY-MM-DD) 필수`); return; }
        if (todayStr && e.sponsorUntil < todayStr) { warnings.push(`${at}: 광고 기간 종료(${e.sponsorUntil}) — 노출하지 않음`); return; }
        entry.sponsorUntil = e.sponsorUntil;
        for (const m of entry.meals) {
          if (sponsoredMeals[m]) problems.push(`${at}: ${MEAL_LABEL[m]} 광고 슬롯 중복(${sponsoredMeals[m]}) — 시간대별 광고는 1곳`);
          else sponsoredMeals[m] = e.id;
        }
        sponsored.push(entry);
      } else curated.push(entry);
    });
    if (curated.length || sponsored.length) {
      byCourse[courseId] = { curated, sponsored };
      total += curated.length + sponsored.length;
    }
  }
  return { byCourse, inquiryUrl, problems, warnings, total };
}

export function goPath(courseId, diningId, kind) {
  return `/go/${courseId}/${diningId}/${kind}/`;
}

function itemHtml(courseId, e, esc) {
  const meals = e.meals.map(m => `<span class="meal meal-${m}">${MEAL_LABEL[m]}</span>`).join('');
  const rel = e.sponsored ? 'sponsored nofollow' : 'nofollow';
  const links = [`<a class="dl-map" href="${goPath(courseId, e.id, 'map')}" rel="${rel}">지도·길찾기</a>`];
  if (e.tel) links.push(`<a class="dl-tel" href="${goPath(courseId, e.id, 'tel')}" rel="${rel}">전화</a>`);
  return `<li class="dining-item${e.sponsored ? ' is-ad' : ''}">
        <div class="di-top">${e.sponsored ? '<span class="ad-badge">광고</span>' : ''}<span class="di-name">${esc(e.name)}</span>${meals}</div>
        <div class="di-meta">차로 약 ${e.driveMin}분${e.hours ? ` · ${esc(e.hours)}` : ''}${e.closed ? ` · <b class="di-closed">${esc(e.closed)} 휴무</b>` : ''}</div>${e.note ? `
        <div class="di-note">${esc(e.note)}</div>` : ''}
        <div class="di-links">${links.join('')}<span class="di-checked">정보 확인일 ${esc(e.verifiedAt)}</span></div>
      </li>`;
}

/** 코스 페이지 '주변 식당' 섹션. 데이터가 없으면 빈 문자열(섹션 자체를 그리지 않음). */
export function renderDiningSection(course, data, inquiryUrl, esc = escHtml) {
  if (!data || (!data.curated.length && !data.sponsored.length)) return '';
  const ad = data.sponsored.length
    ? `<div class="dining-ad" aria-label="광고">
      <p class="dining-ad-h"><span class="ad-badge">광고</span> 이 골프장 주변 제휴 식당</p>
      <ul class="dining-list">${data.sponsored.map(e => itemHtml(course.id, e, esc)).join('')}</ul>
    </div>`
    : '';
  const groups = MEALS.map(m => {
    const list = data.curated.filter(e => e.meals.includes(m)).sort((a, b) => a.driveMin - b.driveMin);
    if (!list.length) return '';
    return `<div class="dining-group"><h3>${MEAL_LABEL[m]}</h3><ul class="dining-list">${list.map(e => itemHtml(course.id, e, esc)).join('')}</ul></div>`;
  }).join('');
  const inquiry = inquiryUrl
    ? `<p class="dining-inquiry"><a href="${esc(inquiryUrl)}" rel="nofollow">이 골프장 주변 식당 입점·제휴 문의</a></p>`
    : '';
  return `<section class="panel-block dining" aria-labelledby="dining-h">
    <h2 id="dining-h" class="section-h">${esc(course.name)} 주변 식당 — 아침·점심·저녁</h2>
    ${ad}
    ${groups ? `<div class="dining-curated">${groups}</div>` : ''}
    <p class="hint">영업시간·휴무는 바뀔 수 있으니 방문 전에 확인하세요. 각 식당의 '정보 확인일' 기준입니다.${data.sponsored.length ? ' ‘광고’ 표시 식당은 운영자가 광고비를 받고 노출합니다.' : ''}</p>
    ${inquiry}
  </section>`;
}

/** 클릭 집계용 이동 페이지 목록. [{ rel: 'go/{코스}/{식당}/map/index.html', html }] */
export function buildGoPages(byCourse, esc = escHtml) {
  const pages = [];
  for (const [courseId, data] of Object.entries(byCourse)) {
    for (const e of [...data.curated, ...data.sponsored]) {
      const targets = [['map', e.mapUrl, '지도']];
      if (e.tel) targets.push(['tel', `tel:${e.tel.replace(/-/g, '')}`, '전화']);
      for (const [kind, url, label] of targets) {
        const u = esc(url);
        // 바로 넘기면 방문 통계 스크립트가 기록하기 전에 페이지를 떠날 수 있어, 로드 후 0.6초 뒤 이동한다(meta refresh 1초는 대비책).
        const html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex,nofollow">
<title>${esc(e.name)} ${label}(으)로 이동 | 골프날씨</title>
<meta http-equiv="refresh" content="1;url=${u}">
</head>
<body>
<p>${esc(e.name)} ${label}(으)로 이동합니다. <a href="${u}" rel="nofollow">바로 가기</a></p>
<script>window.addEventListener('load',function(){setTimeout(function(){location.replace(${JSON.stringify(url).replace(/</g, '\\u003c')});},600);});</script>
</body>
</html>`;
        pages.push({ rel: `go/${courseId}/${e.id}/${kind}/index.html`, html });
      }
    }
  }
  return pages;
}
