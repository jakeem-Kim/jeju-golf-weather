/* 골프날씨 옛 GitHub Pages URL → https://golfnalssi.com/ 리다이렉트 매핑 (브라우저·Node 공용)
 * - 옛 detail.html 이 실제로 읽던 파라미터: course(코스 id) · date(YYYY-MM-DD), course 가 없을 때만 lat·lon(+name·addr)
 * - 옛 courses.js 의 코스 id 157개와 새 courses.js 의 id 157개가 모두 같아 COURSE_SLUGS 로 그대로 매핑한다.
 * - 알 수 없는 코스 id · 잘못된 date · lat/lon 전용 주소 · 기타 쿼리는 https://golfnalssi.com/ (홈)으로 폴백한다.
 * - GitHub Pages 는 서버 301 을 지원하지 않아 canonical + meta refresh + location.replace 클라이언트 리다이렉트를 쓴다.
 *   (Cloudflare Pages 의 _redirects 서버 301 예시는 _redirects.cloudflare.example 참고)
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GolfLegacyRedirect = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var SITE = 'https://golfnalssi.com';

  /* 옛 detail.html?course=... 로 들어온 코스 id (새 사이트 /courses/{id}/ 와 1:1, 157개) */
  var COURSE_SLUGS = [
    "gzeaglemont",
    "gzanseongh",
    "gzanseongw",
    "gzsongdo",
    "hanyang",
    "newkorea",
    "taereung",
    "namseoul",
    "lakeside",
    "cc88",
    "eunhwasam",
    "gold",
    "asiana",
    "hwasan",
    "taekwang",
    "nambu",
    "gonjiam",
    "logebien",
    "eastvalley",
    "newseoul",
    "namchon",
    "jisan",
    "newspring",
    "southsprings",
    "blackstonei",
    "lexfield",
    "blueheron",
    "ariji",
    "ferrum",
    "yeoju",
    "ipo",
    "sagewoody",
    "benest",
    "maestro",
    "pinecreek",
    "anseongq",
    "ildong",
    "bearcreekp",
    "montvert",
    "adonis",
    "songchu",
    "royal",
    "seowon",
    "seowonhills",
    "seoseoul",
    "riviera",
    "crystal",
    "shinwon",
    "bbcheongna",
    "club72",
    "nicklaus",
    "verthill",
    "yeojusun",
    "iljuksun",
    "gapyeongbenest",
    "incheonintl",
    "jaeil",
    "foresthill",
    "lakewood",
    "northpalm",
    "bavista",
    "hillmaru",
    "philos",
    "purunsol",
    "inseoul27",
    "whistling",
    "seoraksun",
    "oakvalley",
    "oakhills",
    "jade",
    "labiebel",
    "elysian",
    "ladena",
    "bearcreekc",
    "lordhills",
    "sonofelice",
    "clubmow",
    "sagewoodh",
    "cascadia",
    "hilldrosay",
    "welli",
    "phoenix",
    "alpensia",
    "highone",
    "birchhill",
    "shinedale",
    "gzjincheon",
    "gzhwarang",
    "gzcheonan",
    "rainbow",
    "tgv",
    "kingsdale",
    "grand",
    "cheongju",
    "greenhill",
    "players",
    "plazacc",
    "resom",
    "woojung",
    "cheonan",
    "taeanbeach",
    "goldenbay",
    "pinestone",
    "beautiful",
    "baekje",
    "daejeon",
    "yuseong",
    "sejong",
    "sejongemerson",
    "cheollyong",
    "hiddenvalley",
    "anantijoongang",
    "edinburghoc",
    "serenity",
    "monarch",
    "jinyang",
    "cygnus",
    "princess",
    "edinburghgs",
    "gzsacheon",
    "gzgampo",
    "gzcheongtong",
    "gzthegolf",
    "gzgumi",
    "busan",
    "dongrae",
    "asiad",
    "tongdo",
    "eden",
    "palgong",
    "daegu",
    "gyeongju",
    "changwon",
    "gimhae",
    "gumi",
    "andong",
    "gzyeongam",
    "gzdragon",
    "gzmuju",
    "gwangju",
    "pinehills",
    "mudeung",
    "yeosu",
    "muan",
    "gunsan",
    "sunwoon",
    "jeonju",
    "skyhill",
    "volcano",
    "ninebridge",
    "pinx",
    "elysianj",
    "blackstonej",
    "ora",
    "raon",
    "haevichi",
    "teddy"
  ];

  /* 옛 id 와 새 slug 가 달랐던 경우를 위한 별칭 (현재는 157개 모두 동일해 비어 있음) */
  var COURSE_ALIASES = {};

  var SLUG_SET = Object.create(null);
  for (var i = 0; i < COURSE_SLUGS.length; i++) SLUG_SET[COURSE_SLUGS[i]] = true;

  function homeUrl() {
    return SITE + '/';
  }

  function normalizeCourse(value) {
    if (typeof value !== 'string') return '';
    var v = value.trim();
    if (Object.prototype.hasOwnProperty.call(COURSE_ALIASES, v)) v = COURSE_ALIASES[v];
    return SLUG_SET[v] ? v : '';
  }

  function validDate(value) {
    if (typeof value !== 'string') return '';
    var v = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
    var y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
    return v;
  }

  function courseUrl(slug, date) {
    var id = normalizeCourse(slug);
    if (!id) return homeUrl();
    var url = SITE + '/courses/' + id + '/';
    var d = validDate(date);
    if (d) url += '?date=' + d;
    return url;
  }

  /* page: 'home' | 'detail' | 'verthill' | 그 외 → 항상 https://golfnalssi.com/ 절대 URL */
  function resolve(page, search) {
    if (page === 'home') return homeUrl();
    var params = null;
    try { params = new URLSearchParams(search || ''); } catch (e) { params = null; }
    if (page === 'verthill') return courseUrl('verthill', params ? params.get('date') : '');
    if (page === 'detail') return courseUrl(params ? params.get('course') : '', params ? params.get('date') : '');
    return homeUrl();
  }

  function applyToDocument(target, doc) {
    if (!doc) return target;
    var c = doc.getElementById('canon');
    if (c) c.setAttribute('href', target);
    var m = doc.querySelector('meta[http-equiv="refresh"]');
    if (m) m.setAttribute('content', '0;url=' + target);
    var a = doc.getElementById('legacy-go');
    if (a) { a.setAttribute('href', target); a.textContent = target; }
    return target;
  }

  return {
    SITE: SITE,
    COURSE_SLUGS: COURSE_SLUGS.slice(),
    homeUrl: homeUrl,
    normalizeCourse: normalizeCourse,
    validDate: validDate,
    courseUrl: courseUrl,
    resolve: resolve,
    applyToDocument: applyToDocument
  };
});
