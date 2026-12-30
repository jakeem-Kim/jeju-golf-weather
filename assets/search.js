/* 골프날씨 홈 골프장 검색 — 브라우저·Node 공용, 외부 의존성 없음
 * - 서버 호출 없이 홈에 내장된 코스 목록(#home-courses)만으로 즉시 필터링한다.
 * - 정규화: 대소문자·공백·기호 무시, 'CC/씨씨/컨트리클럽', 'GC/지씨/골프클럽' 같은 표기 차이를 같게 본다.
 * - 순위: 이름 정확 일치 > 이름 앞부분 일치 > 이름 포함 > 영문 id(slug) > 초성 > 지역·주소
 * - 초성 검색(예: ㄴㅇㅂㄹㅈ)은 이름에만 적용해 지역·주소 오탐을 막는다.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GolfSearch = api;
  if (root && root.document) {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', function () { api.mount(root.document); });
    else api.mount(root.document);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
  var CHO_RE = /^[ㄱ-ㅎ]+$/;

  // 같은 뜻의 표기를 하나로 모은다(긴 표기부터 바꾼다).
  var SYNONYMS = [
    [/컨트리\s*클럽|country\s*club|씨씨|c\.c\.?/gi, 'cc'],
    [/골프\s*클럽|golf\s*club|지씨|g\.c\.?/gi, 'gc'],
    [/골프\s*(&|앤드?|and)\s*리조트/gi, '골프리조트'],
    [/골프장/g, '']
  ];

  function normalize(s) {
    var t = String(s == null ? '' : s).toLowerCase();
    for (var i = 0; i < SYNONYMS.length; i++) t = t.replace(SYNONYMS[i][0], SYNONYMS[i][1]);
    return t.replace(/[\s·.,\-_&()[\]/'"!?~]+/g, '');
  }

  // 이름 끝의 CC/GC 를 뗀 핵심 이름(예: '한양cc' → '한양')
  function coreName(norm) {
    return norm.replace(/(cc|gc)$/, '');
  }

  function choseong(s) {
    var out = '';
    var str = String(s == null ? '' : s);
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code >= 0xac00 && code <= 0xd7a3) out += CHO[Math.floor((code - 0xac00) / 588)];
      else if (/[ㄱ-ㅎ]/.test(str[i])) out += str[i];
      else if (/[a-z0-9]/i.test(str[i])) out += str[i].toLowerCase();
    }
    return out;
  }

  function buildIndex(courses) {
    return (courses || []).map(function (c) {
      var name = String(c.name || '');
      var paren = (name.match(/\(([^)]*)\)/) || [])[1] || c.alias || '';   // 괄호 속 별칭(예: 클럽72(스카이72)) 또는 alias 필드
      var nName = normalize(name.replace(/\([^)]*\)/g, ''));
      return {
        c: c,
        name: nName,
        full: normalize(name),                                             // 괄호 포함 전체 이름
        core: coreName(nName),
        alias: paren ? normalize(paren) : '',
        slug: String(c.id || '').toLowerCase(),
        cho: choseong(name.replace(/\([^)]*\)/g, '')),
        place: normalize([c.region, c.zone, c.addr].filter(Boolean).join(' '))
      };
    });
  }

  function scoreEntry(e, q, qCore, isCho) {
    if (isCho) {
      if (e.cho.indexOf(q) === 0) return 40;
      if (e.cho.indexOf(q) > 0) return 35;
      return 0;
    }
    if (e.full === q) return 101;
    if (e.name === q || e.core === q || (e.alias && (e.alias === q || coreName(e.alias) === qCore))) return 100;
    if (qCore && e.core === qCore) return 98;
    if (e.name.indexOf(q) === 0 || e.core.indexOf(qCore || q) === 0) return 80;
    if (e.alias && e.alias.indexOf(q) === 0) return 78;
    if (e.name.indexOf(q) > 0 || (qCore && e.core.indexOf(qCore) > 0)) return 60;
    if (e.alias && e.alias.indexOf(q) > 0) return 58;
    if (e.slug.indexOf(q) === 0) return 50;
    if (q.length >= 3 && e.slug.indexOf(q) > 0) return 45;
    if (e.place.indexOf(q) >= 0) return 20;
    return 0;
  }

  /** 검색. 반환: [{ course, score }] (점수 높은 순, 같으면 이름 짧은 순·가나다순) */
  function search(index, query, limit) {
    var raw = String(query == null ? '' : query).trim();
    if (!raw) return [];
    var compact = raw.replace(/\s+/g, '');
    var isCho = CHO_RE.test(compact);
    var q = isCho ? compact : normalize(raw);
    if (!q) return [];
    var qCore = isCho ? '' : coreName(q);
    // 띄어 쓴 여러 단어(예: '골프존 화랑', '제주 오라')는 전체가 안 맞아도 단어마다 다 맞으면 찾는다.
    var tokens = isCho ? [] : raw.split(/\s+/).map(normalize).filter(Boolean);
    var out = [];
    for (var i = 0; i < index.length; i++) {
      var e = index[i];
      var s = scoreEntry(e, q, qCore, isCho);
      if (!s && tokens.length > 1) {
        var inName = 0, inAny = 0;
        for (var t = 0; t < tokens.length; t++) {
          var tk = tokens[t];
          var n = e.name.indexOf(tk) >= 0 || (e.alias && e.alias.indexOf(tk) >= 0);
          if (n) inName++;
          if (n || e.place.indexOf(tk) >= 0) inAny++;
        }
        if (inName === tokens.length) s = 55;
        else if (inAny === tokens.length && inName > 0) s = 30;
      }
      if (s > 0) out.push({ course: e.c, score: s });
    }
    out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (a.course.name.length !== b.course.name.length) return a.course.name.length - b.course.name.length;
      return a.course.name.localeCompare(b.course.name, 'ko');
    });
    return typeof limit === 'number' ? out.slice(0, limit) : out;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /** 홈의 검색창(#courseSearch)에 동작을 붙인다. 요소가 없으면 아무것도 하지 않는다. */
  function mount(doc) {
    var input = doc.getElementById('courseSearch');
    var list = doc.getElementById('courseSearchResults');
    var empty = doc.getElementById('courseSearchEmpty');
    var clear = doc.getElementById('courseSearchClear');
    var dataEl = doc.getElementById('home-courses');
    if (!input || !list || !dataEl || input.dataset.ready) return;
    input.dataset.ready = '1';
    var index;
    try { index = buildIndex(JSON.parse(dataEl.textContent)); } catch (e) { return; }
    var LIMIT = 8;
    var items = [];
    var active = -1;

    function setActive(i) {
      active = i;
      for (var k = 0; k < items.length; k++) {
        var on = k === i;
        items[k].setAttribute('aria-selected', on ? 'true' : 'false');
        items[k].classList.toggle('active', on);
      }
      if (i >= 0 && items[i]) {
        input.setAttribute('aria-activedescendant', items[i].id);
        if (items[i].scrollIntoView) items[i].scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }

    function close() {
      list.hidden = true; list.innerHTML = ''; items = []; active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      if (empty) empty.hidden = true;
    }

    function render() {
      var q = input.value;
      if (clear) clear.hidden = !q;
      if (!q.trim()) { close(); return; }
      var res = search(index, q, LIMIT);
      if (!res.length) {
        list.hidden = true; list.innerHTML = ''; items = []; active = -1;
        input.setAttribute('aria-expanded', 'false');
        if (empty) {
          empty.textContent = '‘' + q.trim() + '’에 맞는 골프장이 없습니다. 이름 일부나 지역명(예: 제주, 용인)으로 찾아보세요.';
          empty.hidden = false;
        }
        return;
      }
      if (empty) empty.hidden = true;
      list.innerHTML = res.map(function (r, i) {
        var c = r.course;
        return '<li role="option" id="cs-opt-' + i + '" aria-selected="false">'
          + '<a href="/courses/' + encodeURIComponent(c.id) + '/" tabindex="-1">'
          + '<span class="cs-name">' + esc(c.name) + '</span>'
          + '<span class="cs-meta">' + esc(c.region) + ' · ' + esc(c.zone) + '</span></a></li>';
      }).join('');
      items = Array.prototype.slice.call(list.querySelectorAll('[role="option"]'));
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      setActive(-1);
    }

    function go(i) {
      var target = items[i >= 0 ? i : 0];
      var a = target && target.querySelector('a');
      if (a) doc.defaultView.location.href = a.getAttribute('href');
    }

    input.addEventListener('input', render);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { if (items.length) { e.preventDefault(); setActive((active + 1) % items.length); } }
      else if (e.key === 'ArrowUp') { if (items.length) { e.preventDefault(); setActive(active <= 0 ? items.length - 1 : active - 1); } }
      else if (e.key === 'Enter') { if (items.length) { e.preventDefault(); go(active); } }
      else if (e.key === 'Escape') { if (input.value) { input.value = ''; render(); } else close(); }
    });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });   // 클릭 전에 입력창 blur 로 목록이 닫히지 않게
    if (clear) clear.addEventListener('click', function () { input.value = ''; render(); input.focus(); });
    doc.addEventListener('click', function (e) {
      if (e.target !== input && !list.contains(e.target) && e.target !== clear) {
        list.hidden = true; input.setAttribute('aria-expanded', 'false');
      }
    });
    input.addEventListener('focus', function () { if (input.value.trim() && items.length) { list.hidden = false; input.setAttribute('aria-expanded', 'true'); } });
  }

  return { normalize: normalize, choseong: choseong, buildIndex: buildIndex, search: search, mount: mount };
});
