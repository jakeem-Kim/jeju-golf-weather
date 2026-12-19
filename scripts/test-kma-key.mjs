#!/usr/bin/env node
/**
 * KMA_SERVICE_KEY 정규화 · 게이트웨이 JSON 오류 진단 · 키 마스킹 테스트 — Node 20+ · 외부 패키지 0개
 *
 * 실행: node scripts/test-kma-key.mjs
 *
 * 검증
 *   (1) Encoding 키(%2B·%2F·%3D 포함) → 자동 디코딩 후 serviceKey 파라미터 1회 인코딩(이중 인코딩 %252B 없음)
 *   (2) Decoding 원문(+, /, == 포함) → decodeURIComponent 하지 않고 기존과 동일하게 encodeURIComponent 1회
 *   (3) 잘못된 '%' 포함(abc%ZZdef, 깨진 UTF-8 % 시퀀스) → 예외 없이 원본 키 유지
 *   (4) diagnoseKmaBody() JSON OpenAPI_ServiceResponse.cmmMsgHeader → code 30 · 메시지 · 힌트 매칭
 *   (5) 오류 본문·진단 메시지에 키 값(원문/URL 인코딩/이중 인코딩)이 남지 않음(마스킹)
 */
import { normalizeKmaKey, kmaRequestUrl, diagnoseKmaBody, maskSecret } from './fetch-weather.mjs';

let total = 0, failed = 0;
const results = [];
function check(name, actual, expected) {
  total++;
  const ok = typeof expected === 'function' ? !!expected(actual) : actual === expected;
  results.push({ name, ok, actual, expected });
  if (!ok) failed++;
}

const DEC = 'AbCdEfGh+IjKl/MnOp==';                 // Decoding 원문 (+, /, == 포함, %xx 없음)
const ENC = encodeURIComponent(DEC);               // Encoding 키 (%2B, %2F, %3D%3D)
const BASE = { base_date: '20261219', base_time: '1100' };
const GRID = { nx: 66, ny: 115 };
const serviceKeyOf = url => (String(url).match(/serviceKey=([^&]*)/) || [])[1] || '';

/* (1) Encoding 키 → 원문으로 1회 디코딩 → 요청 URL에서 1회만 인코딩 */
{
  check('Encoding 키 예시에 %2B·%2F·%3D 포함', ENC.includes('%2B') && ENC.includes('%2F') && ENC.includes('%3D'), true);

  const norm = normalizeKmaKey(ENC);
  check('Encoding 키: 자동 디코딩되어 Decoding 원문과 동일', norm.key, DEC);
  check('Encoding 키: normalized=true', norm.normalized, true);
  check('Encoding 키: decodeFailed=false', norm.decodeFailed, false);

  const url = kmaRequestUrl(norm.key, BASE, GRID);
  const sk = serviceKeyOf(url);
  check('serviceKey 파라미터: 1회 인코딩 값과 동일', sk, ENC);
  check('serviceKey 파라미터: 디코딩하면 원문과 동일', decodeURIComponent(sk), DEC);
  check('이중 인코딩 %252B 없음', url.includes('%252B'), false);
  check('이중 인코딩 %252F 없음', url.includes('%252F'), false);
  check('이중 인코딩 %253D 없음', url.includes('%253D'), false);
  check('serviceKey 파라미터 1회만 존재', (url.match(/serviceKey=/g) || []).length, 1);

  // Encoding 키가 한 번 더 인코딩된 형태(%252B…)는 1회만 풀고 원상 유지
  const dbl = encodeURIComponent(ENC);
  const normDbl = normalizeKmaKey(dbl);
  check('이중 Encoding 키: 1회만 디코딩', normDbl.key, ENC);
  check('이중 Encoding 키: 요청 URL에서 그대로 1회 인코딩(추가 디코딩 없음)', serviceKeyOf(kmaRequestUrl(normDbl.key, BASE, GRID)), encodeURIComponent(ENC));
}

/* (2) Decoding 원문 → decodeURIComponent 하지 않고 기존과 동일하게 encodeURIComponent 1회 */
{
  const norm = normalizeKmaKey(DEC);
  check('Decoding 키: 원문 그대로 유지', norm.key, DEC);
  check('Decoding 키: normalized=false (디코딩 미수행)', norm.normalized, false);
  check('Decoding 키: decodeFailed=false', norm.decodeFailed, false);

  const url = kmaRequestUrl(norm.key, BASE, GRID);
  const sk = serviceKeyOf(url);
  check('Decoding 키: encodeURIComponent 1회 결과와 동일', sk, encodeURIComponent(DEC));
  check('Decoding 키: %25 없음', url.includes('%25'), false);
  check('Decoding 키: 앞뒤 공백은 trim', normalizeKmaKey(`  ${DEC}\n\t`).key, DEC);
  check('Decoding 키: 앞뒤 따옴표는 건드리지 않음(형식 점검 경고 유지)', normalizeKmaKey(`"${DEC}"`).key, `"${DEC}"`);
  check('Decoding 원문의 % 뒤 비-hex 문자(%ZZ)는 그대로', normalizeKmaKey('Ab+Cd/Ef==%ZZ').key, 'Ab+Cd/Ef==%ZZ');
}

/* (3) 잘못된 % 포함 → 예외 없이 원본 키 유지 */
{
  let threw = false, norm = null;
  try { norm = normalizeKmaKey('abc%ZZdef'); } catch { threw = true; }
  check('abc%ZZdef: 예외 없음', threw, false);
  check('abc%ZZdef: 원본 유지', norm && norm.key, 'abc%ZZdef');
  check('abc%ZZdef: normalized=false', norm && norm.normalized, false);

  let threw2 = false, norm2 = null;
  try { norm2 = normalizeKmaKey('abc%E0%A4def'); } catch { threw2 = true; }
  check('깨진 UTF-8 % 시퀀스: 예외 없음', threw2, false);
  check('깨진 UTF-8 % 시퀀스: 원본 유지', norm2 && norm2.key, 'abc%E0%A4def');
  check('깨진 UTF-8 % 시퀀스: decodeFailed=true', norm2 && norm2.decodeFailed, true);
  check('깨진 UTF-8 % 시퀀스: 요청 URL은 원본의 1회 인코딩', serviceKeyOf(kmaRequestUrl(norm2.key, BASE, GRID)), encodeURIComponent('abc%E0%A4def'));

  let threw3 = false, norm3 = null;
  try { norm3 = normalizeKmaKey('abc%2'); } catch { threw3 = true; }
  check('잘린 % 시퀀스(abc%2): 예외 없음 · 원본 유지', !threw3 && norm3 && norm3.key === 'abc%2', true);
  check('빈 값/null → 빈 키', normalizeKmaKey(null).key === '' && normalizeKmaKey('  \n').key === '', true);
}

/* (4) 게이트웨이 JSON(OpenAPI_ServiceResponse.cmmMsgHeader) 오류 파서 */
{
  const json403 = JSON.stringify({
    OpenAPI_ServiceResponse: {
      cmmMsgHeader: {
        errMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR',
        returnAuthMsg: '등록되지 않은 인증키입니다. 활용신청을 확인하세요.',
        returnReasonCode: '30'
      }
    }
  });
  const d = diagnoseKmaBody(json403, DEC);
  check('JSON cmmMsgHeader: code === "30"', d.code, '30');
  check('JSON cmmMsgHeader: message === SERVICE_KEY_IS_NOT_REGISTERED_ERROR', d.message, 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR');
  check('JSON cmmMsgHeader: hint 매칭(등록되지 않은 인증키)', d.hint.includes('등록되지 않은 인증키'), true);
  check('JSON cmmMsgHeader: 메시지 120자 이하', d.message.length <= 120, true);

  // returnReasonCode 가 숫자여도 code 는 문자열 '30'
  const jsonNum = JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: 30, errMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' } } });
  check('JSON cmmMsgHeader: 숫자 코드도 문자열로 변환', diagnoseKmaBody(jsonNum, DEC).code, '30');

  // errMsg 가 120자를 넘어도 code 는 따로 뽑히고 힌트는 코드로 매칭된다
  const longMsg = 'X'.repeat(200);
  const jsonLong = JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '30', errMsg: longMsg } } });
  const dl = diagnoseKmaBody(jsonLong, DEC);
  check('JSON cmmMsgHeader(긴 메시지): message 120자에서 자름', dl.message.length, 120);
  check('JSON cmmMsgHeader(긴 메시지): code 는 잘리지 않고 "30"', dl.code, '30');
  check('JSON cmmMsgHeader(긴 메시지): 힌트는 코드 30으로 매칭', dl.hint.includes('등록되지 않은 인증키'), true);

  // errMsg 가 일반 문구 'SERVICE ERROR' 이고 오류 코드명이 returnAuthMsg 에 있는 JSON 응답
  const jsonGeneric = JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { errMsg: 'SERVICE ERROR', returnAuthMsg: 'BLACKLIST_IP_ACCESS_ERROR', returnReasonCode: '29' } } });
  const dg = diagnoseKmaBody(jsonGeneric, DEC);
  check("JSON cmmMsgHeader('SERVICE ERROR'): message 는 returnAuthMsg 의 코드명", dg.message, 'BLACKLIST_IP_ACCESS_ERROR');
  check("JSON cmmMsgHeader('SERVICE ERROR'): hint 매칭(차단된 IP)", dg.hint.includes('차단된 IP'), true);
  const jsonGenericNoCode = JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { errMsg: 'SERVICE ERROR', returnAuthMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' } } });
  check("JSON cmmMsgHeader('SERVICE ERROR', 코드 없음): hint 매칭(등록되지 않은 인증키)", diagnoseKmaBody(jsonGenericNoCode, DEC).hint.includes('등록되지 않은 인증키'), true);

  // 기존 XML 게이트웨이 오류도 유지
  const xml403 = '<?xml version="1.0" encoding="UTF-8"?><OpenAPI_ServiceResponse><cmmMsgHeader>'
    + '<errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg>'
    + '<returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>';
  const dx = diagnoseKmaBody(xml403, DEC);
  check('XML 게이트웨이: code 30', dx.code, '30');
  check('XML 게이트웨이: returnAuthMsg 메시지 유지', dx.message, 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR');
  check('XML 게이트웨이: 힌트 매칭', dx.hint.includes('등록되지 않은 인증키'), true);

  // 기존 KMA JSON response.header 도 유지
  const kma22 = JSON.stringify({ response: { header: { resultCode: '22', resultMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR' } } });
  const dk = diagnoseKmaBody(kma22, DEC);
  check('KMA JSON resultCode 22: code 유지', dk.code, '22');
  check('KMA JSON resultCode 22: 호출 한도 힌트', dk.hint.includes('호출 한도 초과'), true);
}

/* (5) 키 마스킹 — 오류 본문·진단 메시지에 키 값이 남지 않음 */
{
  const dbl = encodeURIComponent(ENC);
  const echo = `<error>serviceKey=${ENC}&pageNo=1 raw=${DEC} dbl=${dbl}</error>`;
  const masked = maskSecret(echo, DEC);
  check('마스킹: 원문 키 미노출', masked.includes(DEC), false);
  check('마스킹: URL 인코딩 키 미노출', masked.includes(ENC), false);
  check('마스킹: 이중 인코딩 키 미노출', masked.includes(dbl), false);
  check('마스킹: serviceKey 쿼리 값 *** 처리', masked.includes('serviceKey=***'), true);
  check('마스킹: 다른 파라미터 pageNo 보존', masked.includes('pageNo=1'), true);

  const d = diagnoseKmaBody(echo, DEC);
  check('진단 메시지: 키 원문·인코딩 값 미노출', d.message.includes(DEC) || d.message.includes(ENC) || d.message.includes(dbl), false);
  check('진단 메시지: 마스킹 토큰 존재', d.message.includes('***'), true);

  const jsonEcho = JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '30', errMsg: `bad key ${ENC} / ${DEC}`, returnAuthMsg: 'x'.repeat(150) } } });
  const dj = diagnoseKmaBody(jsonEcho, DEC);
  check('JSON 진단: errMsg 속 키 미노출', dj.message.includes(ENC) || dj.message.includes(DEC), false);
  check('JSON 진단: code 30 유지', dj.code, '30');

  // 정규화 전 Encoding 키를 그대로 마스킹 대상으로 줘도 가려진다
  check('마스킹(Encoding 키를 키로 전달): ENC 미노출', maskSecret(`k=${ENC} r=${DEC}`, ENC).includes(ENC), false);
}

for (const r of results) {
  if (!r.ok) console.error(`  ✗ ${r.name}\n      실제: ${JSON.stringify(r.actual)}\n      기대: ${JSON.stringify(r.expected)}`);
}
console.log(`[KMA 키 정규화 테스트] ${total - failed}/${total} 통과 — Encoding→1회 인코딩 · Decoding 유지 · 잘못된 % 원본 유지 · JSON cmmMsgHeader 진단 · 키 마스킹`);
if (failed) process.exitCode = 1;
