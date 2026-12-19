/**
 * golfnalssi-cron — Cloudflare Worker (크론 트리거 전용)
 *
 * GitHub Actions 의 예약 실행(schedule)이 등록 후 한 번도 돌지 않아, Cloudflare 크론이
 * 3시간마다 'Update forecast and deploy' 워크플로를 수동 실행(workflow_dispatch)하도록 한다.
 * 수동 실행은 매번 정상 동작했다.
 *
 * 필요한 비밀값(Worker Settings → Variables and Secrets, 유형 Secret):
 *   GITHUB_TOKEN  — 이 저장소만, 권한 'Actions: Read and write' 인 fine-grained 토큰
 * 크론(Worker Settings → Triggers → Cron Triggers, UTC 기준):
 *   17 2,5,8,11,14,17,20,23 * * *
 *
 * 공개 주소로 들어오는 요청(fetch)으로는 아무것도 실행하지 않는다(남이 호출해 실행시키는 것 방지).
 */
const REPO = 'jakeem-Kim/jeju-golf-weather';
const WORKFLOW = 'update-and-deploy.yml';
const REF = 'main';

export async function dispatch(env, label = 'cron', fetchImpl = fetch) {
  if (!env || !env.GITHUB_TOKEN) {
    console.error('[golfnalssi-cron] GITHUB_TOKEN 비밀값이 없습니다 — 실행하지 않음');
    return { ok: false, status: 0, reason: 'no-token' };
  }
  const res = await fetchImpl(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'golfnalssi-cron-worker',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ ref: REF })
  });
  if (res.status === 204) {
    console.log(`[golfnalssi-cron] 워크플로 실행 요청 성공 (${label})`);
    return { ok: true, status: 204 };
  }
  const body = (await res.text()).slice(0, 300);
  console.error(`[golfnalssi-cron] 실행 요청 실패 HTTP ${res.status} (${label}): ${body}`);
  return { ok: false, status: res.status, reason: body };
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(dispatch(env, controller && controller.cron ? `cron ${controller.cron}` : 'cron'));
  },
  async fetch() {
    return new Response('golfnalssi cron worker — 예약 실행 전용입니다.', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
};
