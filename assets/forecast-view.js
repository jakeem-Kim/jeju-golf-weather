/* ===== 골프날씨 · 예보 뷰 렌더러 (브라우저·Node 빌드 공용) =====
   - 정적 빌드(scripts/build-static.mjs)와 브라우저 날짜 전환(?date=)이 같은 함수를 씁니다.
   - 의존: /assets/courses.js 가 먼저 정의한 GolfWeatherLib (또는 Node require)
   - 외부 API 호출 없음 — 페이지에 인라인된 예보 JSON만 사용합니다. */
(function (root) {
  const LIB = root.GolfWeatherLib || (typeof require === 'function' ? require('./courses.js') : null);
  if (!LIB) throw new Error('GolfWeatherLib missing — load /assets/courses.js first');
  const { fmt, wmo, windDir, weekday, capeRisk, PLAY_HOURS } = LIB;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNum = v => v != null && v !== '' && !isNaN(Number(v));
  const pad2 = n => String(n).padStart(2, '0');
  const weekdayShort = dateStr => weekday(dateStr).slice(0, 1);
  function daysBetween(fromYmd, toYmd) {
    if (!fromYmd || !toYmd) return null;
    const a = Date.parse(fromYmd + 'T00:00:00Z'), b = Date.parse(toYmd + 'T00:00:00Z');
    if (isNaN(a) || isNaN(b)) return null;
    return Math.round((b - a) / 86400000);
  }

  /* ── 낙뢰(뇌우) 판단 ───────────────────────────────────────────
     · 기상청 단기예보(kmaToWmo)는 뇌우(95+) 코드를 만들지 못합니다(뇌우·낙뢰 항목 미제공).
       → 기상청 구간은 "낮음"으로 단정하지 않고, MET 신호가 없으면 "확인 불가"로 표시합니다.
     · 같은 날짜·시간대의 MET 예보에 thunder 기호(symbol) 또는 뇌우 코드(≥95)가 있으면
       기상청 구간이라도 낙뢰 위험을 "높음"으로 올립니다.
     · MET 전용 구간(4일 이후)은 기존처럼 MET 뇌우 코드 여부로 판단합니다. */
  function isThunderSlot(s) {
    if (!s) return false;
    if (s.symbol && /thunder/i.test(String(s.symbol))) return true;
    return s.code != null && Number(s.code) >= 95;
  }
  function isThunderCode(code) { return code != null && Number(code) >= 95; }
  function metSlotsOf(day) {
    return (day && day.met && Array.isArray(day.met.slots)) ? day.met.slots : [];
  }
  const isPlaySlot = s => s && s.span > 0 && s.hour <= 19 && s.hour + s.span > 6;
  /** MET 뇌우 슬롯과 겹치는 라운딩 시간(06–19시) 목록 */
  function metThunderHours(day) {
    const thunder = metSlotsOf(day).filter(s => s && isThunderSlot(s));
    if (!thunder.length) return [];
    return PLAY_HOURS.filter(h => thunder.some(s => s.hour <= h && h < s.hour + s.span));
  }

  /* 날짜별 요약 — D0~D2(기상청)는 기상청을 앞세우고, 없으면 MET */
  function kmaSummary(day) {
    if (!day || !day.kma || !day.kma.daily) return null;
    const d = day.kma.daily, H = day.kma.hours || {};
    const playHours = PLAY_HOURS.map(h => H[h]).filter(Boolean);
    const tempsPlay = playHours.map(x => x.temp).filter(isNum);
    const pops = playHours.map(x => x.pop).filter(isNum);
    const pcps = playHours.map(x => x.pcp).filter(isNum);
    const winds = playHours.map(x => x.wind).filter(isNum);
    const hasKmaThunder = playHours.some(x => isThunderCode(x.code));
    const repHour = [13, 14, 12, 15, 11, 16, 10, 17].find(h => H[h]);
    const rep = repHour != null ? H[repHour] : null;
    // 같은 날짜의 MET 예보에서 뇌우 신호 확인 (기상청 단기예보는 뇌우·낙뢰를 제공하지 않음)
    const mSlots = metSlotsOf(day);
    const mPlay = mSlots.filter(isPlaySlot);
    const mThunder = mSlots.filter(s => s && isThunderSlot(s));
    const mThunderHours = mThunder.length
      ? PLAY_HOURS.filter(h => mThunder.some(s => s.hour <= h && h < s.hour + s.span)) : [];
    const metThunderPlay = mThunder.some(isPlaySlot);
    return {
      source: 'kma', sourceLabel: '기상청 단기예보',
      code: rep && rep.code != null ? rep.code : d.code,
      temp: rep ? rep.temp : d.tmax,
      tempHour: repHour != null ? repHour : null,
      tempSpan: 1,
      tmax: d.tmax != null ? d.tmax : (tempsPlay.length ? Math.max(...tempsPlay) : null),
      tmin: d.tmin != null ? d.tmin : (tempsPlay.length ? Math.min(...tempsPlay) : null),
      pop: pops.length ? Math.max(...pops) : (d.pop != null ? d.pop : null),
      precip: pcps.length ? Math.round(pcps.reduce((a, b) => a + b, 0) * 10) / 10 : (d.precip != null ? d.precip : null),
      wind: winds.length ? Math.max(...winds) : (d.wind != null ? d.wind : null),
      rh: rep ? rep.rh : null,
      hasThunder: hasKmaThunder || metThunderPlay,
      hasKmaThunder,
      metThunder: mThunder.length > 0,
      metThunderPlay,
      metThunderHours: mThunderHours,
      metChecked: mPlay.length > 0
    };
  }

  function metSummary(day) {
    if (!day || !day.met || !day.met.daily) return null;
    const d = day.met.daily, S = day.met.slots || [];
    const playSlots = S.filter(s => s.hour <= 19 && s.hour + s.span > 6);
    const temps = S.map(s => s.temp).filter(isNum);
    const precsPlay = playSlots.map(s => s.precip).filter(isNum);
    const windsPlay = playSlots.map(s => s.wind).filter(isNum);
    const hasThunder = S.some(s => s && isThunderSlot(s));
    const thunderHours = S.filter(s => s && isThunderSlot(s) && s.hour <= 19 && s.hour + s.span > 6).map(s => s.hour);
    const covering = S.find(s => s.hour <= 13 && s.hour + s.span > 13)
      || S.slice().sort((a, b) => Math.abs(a.hour - 13) - Math.abs(b.hour - 13))[0] || null;
    return {
      source: 'met', sourceLabel: '노르웨이 MET',
      code: covering && covering.code != null ? covering.code : d.code,
      temp: covering ? covering.temp : d.tmax,
      tempHour: covering ? covering.hour : null,
      tempSpan: covering ? covering.span : 1,
      tmax: d.tmax != null ? d.tmax : (temps.length ? Math.max(...temps) : null),
      tmin: d.tmin != null ? d.tmin : (temps.length ? Math.min(...temps) : null),
      pop: null,
      precip: precsPlay.length ? Math.round(precsPlay.reduce((a, b) => a + b, 0) * 10) / 10 : (d.precip != null ? d.precip : null),
      wind: windsPlay.length ? Math.max(...windsPlay) : (d.wind != null ? d.wind : null),
      rh: covering ? covering.rh : null,
      hasThunder,
      thunderHours
    };
  }

  /** 날짜 하나의 낙뢰 위험 — 카드·10일 표·FAQ가 모두 같은 함수를 씁니다. */
  function lightningRisk(day, s) {
    const kma = s && s.kma, met = s && s.met, primary = s && s.primary;
    if (!primary) return null;
    if (primary.source === 'kma') {
      if (kma.hasKmaThunder) {
        return {
          cls: 'high', level: 'high', tag: '높음', code: 'kma-thunder',
          txt: '기상청 예보에 뇌우(낙뢰) 신호 — 라운딩 중단·대피 준비'
        };
      }
      if (kma.metThunder) {
        const hrs = (kma.metThunderHours || []).slice(0, 4).map(h => pad2(h) + '시').join('·');
        return {
          cls: 'high', level: 'high', tag: '높음', code: 'met-thunder',
          txt: `기상청 단기예보 미제공 · MET 뇌우 신호 있음${hrs ? `(${hrs} 무렵)` : '(라운딩 시간대 밖)'} — 라운딩 중단·대피 준비`
        };
      }
      if (kma.metChecked) {
        return {
          cls: 'unknown', level: 'unknown', tag: '확인 불가', code: 'kma-met-none',
          txt: '기상청 단기예보 미제공 · MET 뇌우 신호 없음'
        };
      }
      return {
        cls: 'unknown', level: 'unknown', tag: '확인 불가', code: 'kma-no-met',
        txt: '기상청 단기예보 미제공 · MET 자료 없음'
      };
    }
    if (met && met.hasThunder) {
      return {
        cls: 'high', level: 'high', tag: '높음', code: 'met-thunder',
        txt: '뇌우(낙뢰) 예보 — 라운딩 중단·대피 준비'
      };
    }
    return {
      cls: 'low', level: 'low', tag: '낮음', code: 'met-none',
      txt: '예보상 뇌우 신호 없음(MET 기상코드 기준)'
    };
  }

  function daySummary(day) {
    if (!day) return null;
    const kma = kmaSummary(day), met = metSummary(day);
    const s = { date: day.date, kma, met, primary: kma || met || null, both: !!(kma && met) };
    s.lightning = lightningRisk(day, s);
    return s;
  }

  /** 공유·미리보기용 한 줄 요약. 예: '12/20(일) 흐림 3°/-5° · 강수 30%'
   *  - 수치는 그날 대표 출처(오늘~3일 기상청, 이후 MET) 값을 그대로 옮긴다(자체 판단·특보성 표현 없음).
   *  - 강수확률은 기상청 구간에만 있다(MET 미제공). */
  function shareLine(day) {
    const s = daySummary(day);
    const p = s && s.primary;
    if (!p) return '';
    const [m, d] = day.date.slice(5).split('-').map(Number);
    const parts = [`${m}/${d}(${weekdayShort(day.date)})`];
    const w = wmo(p.code)[0];
    if (w && w !== '—') parts.push(w);
    if (isNum(p.tmax) && isNum(p.tmin)) parts.push(`${fmt(p.tmax, 0)}°/${fmt(p.tmin, 0)}°`);
    let line = parts.join(' ');
    if (isNum(p.pop)) line += ` · 강수 ${Math.round(p.pop)}%`;
    return line;
  }

  function sourceStamp(rec) {
    const parts = [];
    if (rec && rec.kmaIssued && rec.kmaIssued.label) {
      parts.push(`<time datetime="${esc(rec.kmaIssued.iso || '')}">기상청 ${esc(rec.kmaIssued.label)} 발표</time>`);
    }
    if (rec && rec.metLabel) {
      parts.push(`<time datetime="${esc(rec.metUpdatedAt || '')}">MET ${esc(rec.metLabel)} 발표</time>`);
    }
    return parts.length ? parts.join(' · ') : '자료 기준시각 정보 없음';
  }

  function dateLabel(date, todayStr) {
    const diff = daysBetween(todayStr, date);
    const tag = diff === 0 ? ' · 오늘' : diff === 1 ? ' · 내일' : '';
    return `${date.replace(/-/g, '.')} (${weekday(date)})${tag}`;
  }

  /** 시간대별 표 아래 낙뢰 안내 문구 (기상청 표 · MET 표 공통 형식) */
  function lightningNoteHtml(day, source) {
    const s = daySummary(day);
    const lr = s && s.lightning;
    if (!lr) return '';
    if (source === 'kma') {
      if (lr.cls === 'high') {
        return `<div class="hourly-note"><span class="ltag high">낙뢰 높음</span> ${esc(lr.txt)} · 표의 ⚡는 MET 뇌우 신호가 있는 시간</div>`;
      }
      return `<div class="hourly-note"><span class="ltag unknown">낙뢰 확인 불가</span> ${esc(lr.txt)}</div>`;
    }
    return `<div class="hourly-note"><span class="ltag ${lr.cls}">낙뢰 ${esc(lr.tag)}</span> ${esc(lr.txt)}</div>`;
  }

  function renderHourly(day) {
    const H = day && day.kma && day.kma.hours;
    if (H && Object.keys(H).length) {
      const thunderHours = new Set(metThunderHours(day));
      let rows = '';
      for (const h of PLAY_HOURS) {
        const x = H[h];
        if (!x) continue;
        const [, emo] = wmo(x.code);
        const th = thunderHours.has(h);
        rows += `<tr class="hour${th ? ' thunder' : ''}"><th scope="row">${pad2(h)}시</th><td>${emo}${th ? ' <span class="ltag high" title="MET 예보 뇌우(낙뢰) 신호">⚡</span>' : ''}</td>`
          + `<td class="${x.temp >= 30 ? 'hot' : ''}">${fmt(x.temp, 1)}°</td>`
          + `<td class="${x.pop >= 60 ? 'rain' : ''}">${fmt(x.pop, 0)}${x.pop != null ? '%' : ''}</td>`
          + `<td class="${x.pcp >= 1 ? 'rain' : ''}">${fmt(x.pcp, 1)}</td>`
          + `<td>${windDir(x.wdir)} ${fmt(x.wind, 0)}</td><td>${fmt(x.rh, 0)}</td></tr>`;
      }
      if (!rows) return '';
      return `<div class="sec-title">시간대별 예보 (06–19시) · 기상청 단기예보</div>
        <div class="tbl-scroll"><table class="hourly">
          <caption class="sr-only">06시부터 19시까지 시간대별 기온·강수확률·강수량·바람·습도</caption>
          <thead><tr><th scope="col">시각</th><th scope="col"><span class="sr-only">날씨</span></th><th scope="col">기온</th><th scope="col">강수<br>확률</th><th scope="col">강수<br>mm</th><th scope="col">바람<br>km/h</th><th scope="col">습도<br>%</th></tr></thead>
          <tbody>${rows}</tbody></table></div>${lightningNoteHtml(day, 'kma')}`;
    }
    const S = day && day.met && day.met.slots;
    if (S && S.length) {
      const play = S.filter(s => s.span > 0 && s.hour <= 19 && s.hour + s.span > 6).sort((a, b) => a.hour - b.hour);
      let rows = '';
      for (const s of play) {
        const [, emo] = s.code != null ? wmo(s.code) : ['—', '·'];
        const th = isThunderSlot(s);
        const label = s.span === 1 ? `${pad2(s.hour)}시` : `${pad2(s.hour)}–${pad2((s.hour + s.span) % 24)}시`;
        rows += `<tr class="hour${th ? ' thunder' : ''}"><th scope="row">${label}</th><td>${emo}${th ? ' <span class="ltag high" title="MET 예보 뇌우(낙뢰) 신호">⚡</span>' : ''}</td>`
          + `<td class="${s.temp >= 30 ? 'hot' : ''}">${fmt(s.temp, 1)}°</td>`
          + `<td class="${s.precip >= 1 ? 'rain' : ''}">${fmt(s.precip, 1)}</td>`
          + `<td>${windDir(s.wdir)} ${fmt(s.wind, 0)}</td><td>${fmt(s.rh, 0)}</td></tr>`;
      }
      if (!rows) return '';
      return `<div class="sec-title">시간대별 예보 (06–19시) · 노르웨이 MET (강수확률 미제공)</div>
        <div class="tbl-scroll"><table class="hourly">
          <caption class="sr-only">06시부터 19시까지 시간대별 기온·강수량·바람·습도</caption>
          <thead><tr><th scope="col">시각</th><th scope="col"><span class="sr-only">날씨</span></th><th scope="col">기온</th><th scope="col">강수<br>mm</th><th scope="col">바람<br>km/h</th><th scope="col">습도<br>%</th></tr></thead>
          <tbody>${rows}</tbody></table></div>${lightningNoteHtml(day, 'met')}`;
    }
    return '';
  }

  function renderCompare(day, s) {
    const rows = [];
    if (s && s.kma) {
      const k = s.kma, [dsc, emo] = wmo(k.code);
      rows.push(`<tr><th scope="row">🇰🇷 기상청 단기예보</th><td>${emo} ${esc(dsc)}</td><td>${fmt(k.tmin, 0)}° / ${fmt(k.tmax, 0)}°</td><td>${fmt(k.pop, 0)}${k.pop != null ? '%' : ''}</td><td>${fmt(k.precip, 1)}mm</td><td>${fmt(k.wind, 0)}</td><td><span class="ltag unknown">미제공</span></td></tr>`);
    }
    if (s && s.met) {
      const m = s.met, [dsc, emo] = wmo(m.code);
      const lt = m.hasThunder
        ? '<span class="ltag high">있음</span>'
        : '<span class="ltag low">없음</span>';
      rows.push(`<tr><th scope="row">🇳🇴 노르웨이 MET</th><td>${emo} ${esc(dsc)}</td><td>${fmt(m.tmin, 0)}° / ${fmt(m.tmax, 0)}°</td><td>—</td><td>${fmt(m.precip, 1)}mm</td><td>${fmt(m.wind, 0)}</td><td>${lt}</td></tr>`);
    }
    if (!rows.length) return '';
    return `<div class="sec-title">출처별 예보 비교 (당일 요약 · 06–19시 기준)</div>
      <div class="tbl-scroll"><table class="compare">
        <caption class="sr-only">기상청 단기예보와 노르웨이 MET 예보의 당일 요약 비교</caption>
        <thead><tr><th scope="col">출처</th><th scope="col">날씨</th><th scope="col">최저/최고</th><th scope="col">강수확률</th><th scope="col">강수량</th><th scope="col">최대풍속<br>km/h</th><th scope="col">낙뢰</th></tr></thead>
        <tbody>${rows.join('')}</tbody></table></div>`;
  }

  /**
   * 선택 날짜의 예보 카드(요약 + 시간대별 + 출처 비교) HTML
   * @param rec 코스 레코드 { days:[...], kmaIssued, metLabel, ... }
   * @param date YYYY-MM-DD
   * @param opts { today, course }
   */
  function renderForecastCard(rec, date, opts) {
    opts = opts || {};
    const todayStr = opts.today || null;
    const day = (rec.days || []).find(d => d.date === date);
    const s = daySummary(day);
    const badge = `<span class="date-badge">📅 ${esc(dateLabel(date, todayStr))}</span>`;

    if (!s || !s.primary) {
      return `<div class="card">
        <div class="card-head">${badge}</div>
        <div class="waiting"><div class="big">🗓️</div><h3>예보 데이터 준비 중</h3>
          <p>${esc(date)} 예보가 아직 수집되지 않았습니다. 예보는 3시간마다 자동으로 갱신됩니다.</p></div></div>`;
    }

    const p = s.primary;
    const [desc, emo] = wmo(p.code);
    const risk = s.lightning || capeRisk(null, p.hasThunder);
    const riskIco = risk.cls === 'unknown' ? '❔' : '⚡';
    const whenTxt = p.tempHour != null
      ? (p.tempSpan > 1 ? `${pad2(p.tempHour)}시 시작 ${p.tempSpan}시간 구간 기준` : `${pad2(p.tempHour)}시 기준`)
      : '대표값';
    const popTxt = p.pop != null ? `${fmt(p.pop, 0)}<span class="u">%</span>` : '—';
    const srcTag = p.source === 'kma' ? '기상청 단기예보' : '노르웨이 MET';
    const hourNote = p.source === 'met' && p.tempSpan > 1 ? ' · 6시간 구간의 기온·바람은 구간 시작 시각 값, 강수량은 구간 합계' : '';
    const coords = opts.course ? `위치 좌표 ${opts.course.lat}, ${opts.course.lon} · 시간대 Asia/Seoul` : '시간대 Asia/Seoul';

    return `<div class="card">
      <div class="card-head">${badge}<div class="stamp-sm">${sourceStamp(rec)}</div></div>
      <div class="headline">
        <div class="wxicon" aria-hidden="true">${emo}</div>
        <div class="bigtemp">${fmt(p.temp, 0)}<span>°C</span></div>
        <div class="desc">
          <div class="wx-desc">${esc(desc)}</div>
          <div class="sm">${whenTxt} · ${srcTag}</div>
          <div class="sm">낮 최고 ${fmt(p.tmax, 0)}° / 최저 ${fmt(p.tmin, 0)}° · 습도 ${fmt(p.rh, 0)}%</div>
        </div>
      </div>
      <div class="metrics">
        <div class="metric"><div class="k">강수확률(최대)</div><div class="v">${popTxt}</div></div>
        <div class="metric"><div class="k">예상 강수량</div><div class="v">${fmt(p.precip, 1)}<span class="u">mm</span></div></div>
        <div class="metric"><div class="k">바람(최대)</div><div class="v">${fmt(p.wind, 0)}<span class="u">km/h</span></div></div>
        <div class="metric"><div class="k">습도</div><div class="v">${fmt(p.rh, 0)}<span class="u">%</span></div></div>
      </div>
      <div class="risk ${risk.cls}"><span class="risk-ico" aria-hidden="true">${riskIco}</span>
        <span>낙뢰 위험 <span class="tag">${esc(risk.tag)}</span></span><span class="note">${esc(risk.txt)}</span></div>
      ${renderHourly(day)}
      ${renderCompare(day, s)}
      <div class="cardfoot">${esc(coords)}${hourNote}</div>
    </div>`;
  }

  /** 10일 예보 표 HTML */
  function renderDailyTable(rec, todayStr, selectedDate) {
    const days = (rec.days || []).slice(0, 10);
    if (!days.length) return '<p class="muted">10일 예보 데이터를 준비 중입니다.</p>';
    const rows = days.map(day => {
      const s = daySummary(day);
      if (!s || !s.primary) return '';
      const p = s.primary;
      const [desc, emo] = wmo(p.code);
      const diff = daysBetween(todayStr, day.date);
      const tag = diff === 0 ? ' <span class="today-tag">오늘</span>' : diff === 1 ? ' <span class="today-tag">내일</span>' : '';
      const src = p.source === 'kma' ? '기상청' : 'MET';
      const lr = s.lightning;
      const sel = day.date === selectedDate ? ' class="sel" aria-current="date"' : '';
      return `<tr${sel} data-date="${day.date}">
        <th scope="row">${day.date.slice(5).replace('-', '.')} <span class="wd">${weekdayShort(day.date)}</span>${tag}</th>
        <td>${emo} ${esc(desc)}</td>
        <td>${fmt(p.tmin, 0)}° / ${fmt(p.tmax, 0)}°</td>
        <td class="${p.pop >= 60 ? 'rain' : ''}">${p.pop != null ? fmt(p.pop, 0) + '%' : '—'}</td>
        <td>${fmt(p.precip, 1)}mm</td>
        <td>${fmt(p.wind, 0)}</td>
        <td><span class="ltag ${lr ? lr.cls : ''}">${esc(lr ? lr.tag : '—')}</span></td>
        <td><span class="src-tag">${src}</span></td></tr>`;
    }).join('');
    return `<table class="daily">
      <caption>10일 라운딩 날씨 예보 — 오늘~3일은 기상청 단기예보, 이후는 노르웨이 MET 예보 · 낙뢰는 기상청 미제공 구간을 MET 뇌우 신호로 보완</caption>
      <thead><tr><th scope="col">날짜</th><th scope="col">날씨</th><th scope="col">최저/최고</th><th scope="col">강수확률</th><th scope="col">강수량</th><th scope="col">최대풍속<br>km/h</th><th scope="col">낙뢰</th><th scope="col">출처</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }

  root.GolfForecastView = {
    daySummary, kmaSummary, metSummary, sourceStamp, dateLabel,
    renderForecastCard, renderDailyTable, renderHourly, renderCompare, daysBetween,
    lightningRisk, isThunderSlot, metThunderHours, shareLine
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.GolfForecastView;
})(typeof globalThis !== 'undefined' ? globalThis : this);
