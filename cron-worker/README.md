# golfnalssi-cron (Cloudflare Worker)

GitHub Actions 예약 실행(`schedule`)이 돌지 않을 때를 대비한 외부 스케줄러입니다.
Cloudflare 크론이 3시간마다 `Update forecast and deploy` 워크플로를 **수동 실행(workflow_dispatch)** 으로 호출합니다.

- 코드: `worker.js` 한 파일(외부 패키지 없음)
- 테스트: `node scripts/test-cron-worker.mjs` (실제 GitHub 호출 없음)
- 공개 주소로 들어오는 요청으로는 아무것도 실행하지 않습니다.

## 1. GitHub 토큰 만들기 (이 저장소 · Actions 권한만)

1. GitHub에서 **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
2. Token name: `golfnalssi-cron`, Expiration: 원하는 기간(만료 전 갱신 필요)
3. **Repository access → Only select repositories → `jeju-golf-weather`**
4. **Permissions → Repository permissions → Actions: Read and write**(나머지는 건드리지 않음)
5. **Generate token** → 나온 값을 복사(한 번만 보임). **채팅·슬랙에 붙여 넣지 않습니다.**

## 2. Cloudflare에 Worker 만들기

1. Cloudflare 대시보드 → **Workers & Pages → Create → Worker**(Hello World로 시작) → 이름 `golfnalssi-cron` → **Deploy**
2. **Edit code** → 기본 코드를 지우고 `worker.js` 내용을 그대로 붙여 넣기 → **Deploy**
3. Worker **Settings → Variables and Secrets → Add**
   - Type: **Secret**, Name: `GITHUB_TOKEN`, Value: 1단계 토큰 → 저장
4. Worker **Settings → Triggers → Cron Triggers → Add**
   - `17 2,5,8,11,14,17,20,23 * * *` (Cloudflare 크론은 UTC 기준. 이 시각들은 KST로도 같은 집합: 02:17·05:17·…·23:17)

## 3. 확인

- 다음 :17 이후 GitHub 저장소 **Actions** 탭에 `workflow_dispatch` 실행이 새로 생기면 정상입니다.
- 실패하면 Worker **Logs**(또는 Observability)에서 `[golfnalssi-cron]` 줄을 확인합니다.
  - `HTTP 401/403`: 토큰 값·권한(Actions: Read and write)·저장소 선택 확인
  - `GITHUB_TOKEN 비밀값이 없습니다`: 3단계 비밀값 이름 확인

참고: GitHub 자체 예약 실행이 나중에 살아나면 같은 시각에 두 번 실행될 수 있습니다. 워크플로의 `concurrency` 설정으로 차례로 처리되고, 두 번째는 캐시를 써서 짧게 끝납니다. Cloudflare 크론이 안정적으로 돌면 GitHub 쪽 `schedule`은 빼도 됩니다.
