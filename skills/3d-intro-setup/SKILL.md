---
name: 3d-intro-setup
description: "`3d-intro-build` 에 필요한 Node 18 이상과 ffmpeg 를 갖추고 Azure 크레덴셜과 선택 항목인 WAN API 키 풀을 저장함. 엔드포인트와 배포명은 대화로 받고, 키는 사람이 비공개 키 파일에 직접 적거나 콘솔 샘플 파일에서 화면에 내지 않고 합쳐(채팅과 명령줄에 키를 싣지 않음), 무과금 프리플라이트로 확인. 'setup-3d-intro'/'3d-intro-setup'/'3D 인트로 설정'/'Azure Sora 크레덴셜' 또는 `/banker:setup` 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# 3d-intro-setup — Azure Sora-2 / gpt-image-2 3D 인트로 제작 전제조건 설치

Azure Sora-2(영상 생성)·gpt-image-2(이미지 생성) 기반 3D 인트로 제작의 실행 전제조건을 설치·검증한다.
실제 인트로 제작(이미지·영상 생성, 과금 발생)은 `3d-intro-build` 스킬이 담당하고, 이 스킬은 Node/ffmpeg 확보와 크레덴셜 저장, **무과금** 연결 확인까지만 담당한다.
모든 Azure 호출은 이 스킬 디렉터리의 `references/azure-adapter.mjs`, WAN(Alibaba Model Studio) 호출은 `references/video-pool.mjs` 를 통해서만 수행한다.
두 파일 모두 수정 금지이며 `3d-intro-build` 와 byte-identical 공유 사본이다.
영상은 WAN 키 풀이 먼저 쓰이고, 풀의 키가 모두 소진되면 Sora-2 로 폴백한다. WAN 은 선택 항목이라 없으면 Sora 만 쓴다.
**OS·arch·기존 설치/크레덴셜 여부를 먼저 감지**해 알맞은 경로를 고른다.
설치는 **멱등**(이미 있으면 skip·검증만). 답변은 한글(기술 토큰 영문).

## 0. 감지 (먼저 — 추정 금지)
```bash
echo "OS=$(uname -s)"
echo "ARCH=$(uname -m)"
[ -f /etc/os-release ] && . /etc/os-release && echo "distro=$ID ${VERSION_ID}"
command -v node   >/dev/null && echo "node=$(node -v)"        || echo "node=미설치"
command -v npm    >/dev/null && echo "npm=$(npm -v)"           || echo "npm=미설치"
command -v ffmpeg >/dev/null && ffmpeg -version 2>&1 | head -1 || echo "ffmpeg=미설치"
```
```powershell
$PSVersionTable.PSVersion
if (Get-Command node -ErrorAction SilentlyContinue) { node -v } else { "node: 미설치" }
if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { (ffmpeg -version)[0] } else { "ffmpeg: 미설치" }
```
이 스킬과 어댑터의 절대경로를 이후 모든 스니펫에서 재사용한다(치환 후 사용):
```bash
SKILL_DIR="<이 SKILL.md 가 위치한 디렉터리의 절대경로>"   # 예: .../skills/3d-intro-setup
ADAPTER="$(node -p "require('url').pathToFileURL(process.argv[1]).href" "$SKILL_DIR/references/azure-adapter.mjs")"
POOL="$(node -p "require('url').pathToFileURL(process.argv[1]).href" "$SKILL_DIR/references/video-pool.mjs")"
```
```powershell
$SKILL_DIR = "<이 SKILL.md 가 위치한 디렉터리의 절대경로>"
$ADAPTER = node -p "require('url').pathToFileURL(process.argv[1]).href" "$SKILL_DIR\references\azure-adapter.mjs"
$POOL = node -p "require('url').pathToFileURL(process.argv[1]).href" "$SKILL_DIR\references\video-pool.mjs"
```
두 값은 `file://` URL 이다. `import()` 는 Windows 의 `C:\...`, Git Bash 의 `/c/...` 경로를 받지 않는다. Node 가 아직 없으면 §1 뒤에 정한다.
**이미 확보 확인**: `node -v` 가 18 이상이고 `ffmpeg` 가 있으면 §1~§2 는 건너뛴다.
크레덴셜도 이미 완전하면(§3 첫 단계) 프롬프트 없이 §4 프리플라이트로 직행한다.

### 네트워크 확인 (내려받기 전)

이 스킬이 내려받는 원천에 닿는지 먼저 본다(curl 은 10초, npm 은 15초 안). 닿지 않으면 그 원천에서 받는 단계는 하지 않고, 이미 설치된 것의 확인만 한 뒤 "오프라인이라 설치하지 않음(필요한 것: <못 깐 것>)" 으로 보고한다.

```bash
[ "${CODEX_SANDBOX_NETWORK_DISABLED:-}" = 1 ] && echo "Codex sandbox 가 네트워크를 막음(아래 실패는 오프라인이 아님)"
in15() { "$@" & p=$!; ( sleep 15 && kill "$p" ) > /dev/null 2>&1 & k=$!; wait "$p" 2>/dev/null; r=$?; kill "$k" 2>/dev/null; wait "$k" 2>/dev/null; [ "$r" = 143 ] && echo "15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)"; return "$r"; }
in15 sh -c 'cd ~ && exec npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier'                          # ffmpeg-static
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://nodejs.org/dist/   # nvm 이 받는 Node
curl --ssl-no-revoke -sSI -o /dev/null --connect-timeout 5 --max-time 10 https://download1.rpmfusion.org   # RHEL, Rocky 의 ffmpeg(RPM Fusion 저장소 rpm)
```

- `npm ping` 은 홈 폴더에서 부른다. 지금 폴더에 있는 프로젝트의 `.npmrc` 가 정한 레지스트리와 토큰을 따르지 않게 하려는 것이다.
- `npm ping` 은 15초 감시(`in15`) 안에서 부른다. 패킷을 버리는 망에서 npm 은 연결에 시간 제한을 두지 않아(`--fetch-timeout` 은 받는 중의 쉼만 잰다) OS 의 연결 재시도가 끝날 때까지 기다린다(Rocky 8.10 실측 130초). 15초 안에 끝나지 않으면 `15초 안에 끝나지 않아 멈춤(패킷을 버리는 망일 수 있음)` 과 종료 143 이다. `--no-update-notifier` 는 npm 이 제 판을 묻는 요청을 하나 더 내지 않게 한다.
- `npm ping` 이 실패하면 ping 에 답하지 않는 사내 미러일 수 있다. `(cd ~ && T=$(mktemp -d) && echo "임시 폴더: $T" && npm view ffmpeg-static version --fetch-retries=0 --fetch-timeout=10000 --cache "$T" --no-update-notifier)` 도 실패해야 오프라인으로 본다. 이 스킬이 설치할 패키지(`ffmpeg-static`)를 빈 캐시로 물으므로 옛 값이 나올 수 없다. ping 이 15초 감시에 걸려 멈췄으면(종료 143) 이 확인은 하지 않는다. 같은 레지스트리라 같은 시간을 또 기다린다. 찍힌 임시 폴더는 따로 지운다(`rm -rf "<찍힌 경로>"`). 거절되면 그 경로만 보고한다.
- `npm` 이 없으면(명령 없음) 오프라인이 아니라 확인하지 못한 것이다. Node 를 먼저 갖춘다(`setup-node`).
- `npm ping` 은 npm 의 프록시 설정(`proxy`, `https-proxy`)을 따른다. 사내 미러만 열린 망이면 그 미러가 쓰이는지 npm 설정을 본다.
- `curl -sSI` 는 머리만 받는다(본문을 받지 않음). 닿지 못하면 종료 코드가 0 이 아니다(HTTP 상태와 관계없음). 종료 127 은 `curl` 이 없는 것이라 오프라인이 아니다. OS 꾸러미 관리자로 깔고 다시 보거나, 깔 수 없으면 "curl 이 없어 확인하지 못함" 으로 적는다. `curl` 은 `HTTPS_PROXY` 를 따른다. 확인 줄은 `--ssl-no-revoke` 를 준다. Windows 의 Git Bash curl 도 Schannel 이라, 폐지 목록 서버에 닿지 못하는 망에서 폐지 확인이 실패하면 종료 60 이다(Windows 박스 실측). 다른 curl 은 이 깃발을 받고 무시한다(macOS curl 8.7.1, Rocky 8.10 curl 7.61.1 실측).
- Windows PowerShell 에서는 같은 주소를 `curl.exe --ssl-no-revoke -sSI -o NUL --connect-timeout 5 --max-time 10 <주소>` 로 보고 `$LASTEXITCODE` 가 0 인지 본다(PowerShell 5.1 의 `curl` 은 `Invoke-WebRequest` 별칭이다). `curl.exe` 는 Windows 시스템 프록시를 따르지 않고 `HTTPS_PROXY` 만 따른다. `--ssl-no-revoke` 는 폐지 목록 서버에 닿지 못하는 망에서 Schannel 의 폐지 확인 실패를 오프라인으로 읽지 않게 한다. 닿는지만 보고 받은 내용은 쓰지 않으므로 이 확인에만 준다. `curl.exe` 가 없으면 `$LASTEXITCODE` 에 앞 명령의 값이 남으므로 `Get-Command curl.exe -ErrorAction SilentlyContinue` 로 먼저 보고, 없으면 확인하지 못한 것으로 적는다. `npm ping` 은 `Push-Location ~; npm ping --fetch-retries=0 --fetch-timeout=10000 --no-update-notifier; Pop-Location` 처럼 홈에서 부르고 돌아온다(돌아오지 않으면 뒤 단계가 프로젝트가 아니라 홈에서 돈다). PowerShell 에는 15초 감시를 두지 않는다(Windows 의 연결 시간 제한은 약 21초로 알려져 있다. 미실측).
- 사내 미러만 열린 망이면 확인 주소를 그 미러로 바꿔 본다.
- OS 패키지 관리자(dnf, apt, brew, winget)의 단계는 자기 설정의 미러를 쓰므로 이 확인과 관계없이 시도하고, 실패하면 그 단계를 실패로 보고한다.
  - 패킷을 버리거나 답하지 않는 망에서 dnf 는 저장소마다 약 2분(SYN 을 버리는 망 실측 121초), apt 는 원천마다 약 4분(답하지 않는 원천 실측 247초) 기다린 뒤 실패로 끝난다. 시간 제한은 관리자 설정을 따르므로 이 스킬이 바꾸지 않는다.
  - `apt-get update` 는 받지 못해도 종료 0 이다. 출력의 `W: Failed to fetch` 가 있으면 그 단계를 실패로 보고한다.
- Codex sandbox 가 네트워크를 막는 모드(기본 `workspace-write`, `read-only`)에서는 `CODEX_SANDBOX_NETWORK_DISABLED=1` 이 서고 확인이 모두 실패한다(curl 종료 7, npm `EPERM`). 블록의 첫 줄이 그렇다고 알린다. 그때는 '오프라인' 이 아니라 'sandbox 가 네트워크를 막음' 으로 보고하고, 승인을 받아 sandbox 밖에서 확인부터 다시 한다. Claude Code sandbox 안(`SANDBOX_RUNTIME=1`)에서는 허용 목록 밖 주소를 sandbox 프록시가 막는다. Windows PowerShell 에서는 `$env:CODEX_SANDBOX_NETWORK_DISABLED -eq '1'` 로 본다.
- 확인이 실패하면 보고에 그 명령, 종료 코드, stderr 첫 줄을 붙인다(예: `npm error code ETIMEDOUT`, `curl: (28) ...`). 원인을 '오프라인' 하나로 짐작하지 않는다.
- curl 의 종료 60(인증서 검증 실패)도 오프라인이 아니다. 망은 열려 있고, TLS 를 가로채는 사내 프록시의 인증서를 OS 가 믿지 않는 것이다. '인증서 문제로 설치하지 않음' 으로 보고한다.
- curl 은 닿는데 npm 만 인증서 오류(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`)로 실패하면 망은 열려 있고 npm 이 사내 인증서를 믿지 않는 것이다(npm 은 OS 인증서 저장소를 쓰지 않는다). '인증서 문제로 설치하지 않음' 으로 보고하고 `NODE_EXTRA_CA_CERTS=<사내 CA 파일>` 을 안내한다. Node 24 는 `NODE_OPTIONS=--use-system-ca` 도 된다.

## 1. Node ≥18 확보
어댑터가 global `fetch`/`FormData`/`Blob` 등 Node 18+ 내장 기능만 쓴다(추가 의존성 없음) — 18 미만이면 어댑터 자체가 동작하지 않는다.
이미 nvm 등으로 관리 중이면 `nvm install --lts && nvm alias default 'lts/*'` 로 충분하다(Linux 는 `setup-node` 1~3절의 libatomic 줄을 먼저).
OS별 상세 설치 절차(Ubuntu NodeSource·RHEL8/Rocky8 dnf 모듈·Windows winget·PATH 충돌 등)는 반복하지 않고 **`setup-node` 스킬로 위임**한다 — 이 스킬은 결과(`node -v` ≥18)만 확인한다.

## 2. ffmpeg 확보
어댑터의 프레임 추출·크로스페이드·이어붙이기(`extractLastFrame`·`crossfade`·`concatClips`, forward-chaining 이음새 처리)와 build 의 클립 후처리(`clip-post.mjs` 의 `reverseClip`·`landOnStill`·`cameraMotion`)가 `ffmpeg` 바이너리를 요구한다.
설치 절차는 `motion-graphic-setup` §2 와 같으므로 반복하지 않고 요약만 남긴다(전체 함정은 그 스킬 참조. 마지막 폴백의 설치 위치만 다르다):
- macOS: `bash "<S>/scripts/brew-bottle.sh" ffmpeg`. `<S>` 는 이 스킬 폴더의 절대 경로다. 이 명령이 묶음이 있는지 보고 깔기까지 하므로 `brew install` 을 따로 치지 않는다. 소스로 빌드해야 하면(묶음이 없는 Intel Mac) 깔지 않고 종료 3 으로 끝난다. 종료 3 이면 아래 `ffmpeg-static` 을 쓴다
- Ubuntu/Debian: `sudo apt-get install -y ffmpeg`
- RHEL8/Rocky8: BaseOS/AppStream 에 없음(라이선스). `sudo dnf install -y https://download1.rpmfusion.org/free/el/rpmfusion-free-release-8.noarch.rpm && sudo dnf config-manager --set-enabled powertools && sudo dnf install -y ffmpeg`(Rocky 9 는 주소의 `8` 을 `9` 로, `powertools` 를 `crb` 로. RHEL 에는 `powertools` 가 없으므로 `motion-graphic-setup` 2절의 RHEL 줄을 따름. RHEL 에서는 확인하지 않음)
- Windows: `winget install --id Gyan.FFmpeg -e`
- 오프라인이면 `ffmpeg-static` 도 받을 수 없다(npm 설치에 네트워크가 필요하다). 미리 받아 둔 ffmpeg 실행 파일의 절대 경로를 `~/.config/banker/3d-intro/settings.env` 의 `FFMPEG_PATH` 로 준다.
- 네트워크는 되는데 시스템 패키지가 막히면(권한 없음, 저장소 미제공, brew 묶음 없음) 홈 폴더의 전용 폴더에 `ffmpeg-static` 을 받는다. 프로젝트 안에서 npm 을 돌리면 그 프로젝트의 `.npmrc` 와 스크립트가 끼어든다:
  `(cd ~ && npm install --prefix ~/.config/banker/3d-intro/tools ffmpeg-static)` 후 `export FFMPEG_PATH="$(cd ~ && node -p "require(require('path').resolve('.config/banker/3d-intro/tools/node_modules/ffmpeg-static'))")"`

**★ banker 플러그인 자체(스킬 파일·npm 패키지 배포물)에는 ffmpeg 바이너리를 절대 번들하지 않는다** — 위 설치는 전부 사용자 시스템(홈 폴더 포함)에만 적용된다(motion-graphic-setup과 동일 원칙).

검증은 `ffmpeg -version` 대신 **어댑터가 실제 쓰는 해석 로직**(`resolveFfmpeg`: 셸의 `$FFMPEG_PATH` → 홈 설정 파일 `~/.config/banker/3d-intro/settings.env` 의 `FFMPEG_PATH` → 예전 판이 홈 키 파일 `env` 에 남긴 `FFMPEG_PATH` → `PATH` 의 절대 경로 항목 → `ffmpeg-static` 순. 경로는 모두 절대 경로만)으로 한다 — 이게 통과해야 3d-intro-build 가 실제로 ffmpeg 를 찾는다.
셸의 `FFMPEG_PATH`(export, 절대 경로만 받는다)로만 찾았으면 셸 세션 한정이라, 그 경로를 **홈 설정 파일 `settings.env` 에 `FFMPEG_PATH=` 로 영속**해 다른 세션의 3d-intro-build 도 찾게 한다. 시스템 `ffmpeg` 가 `PATH` 에 있으면 영속은 필요 없다. 이 파일에는 키를 두지 않아, 키 파일을 어디에 만들지 정하는 §3 에 영향을 주지 않는다.
실행할 프로그램의 경로는 프로젝트 키 파일(`.env.3d-intro.local`)에 두지 않고, 거기 적힌 값은 읽지 않는다. 그 파일은 저장소와 함께 올 수 있어, 남이 만든 저장소가 이 기기에서 실행할 프로그램을 정하게 되기 때문이다.
```bash
node -e "
(async () => {
  const { resolveFfmpeg, resolveCreds, persistCreds, readSettings, homeSettingsPath } = await import('$ADAPTER');
  const proj = resolveCreds({ projectDir: process.cwd() });
  if (proj._ignored) console.log('프로젝트 키 파일에서 쓰지 않는 값:', Object.keys(proj._ignored).join(', '));   // 값은 출력하지 않는다
  const ff = await resolveFfmpeg().catch((e) => { console.log('ffmpeg 미확보:', e.message); process.exit(1); });
  console.log('ffmpeg 확보:', ff);
  const s = readSettings();   // 홈 설정 파일(키는 두지 않음)
  if (ff === process.env.FFMPEG_PATH && s.FFMPEG_PATH !== ff) { persistCreds({ ...s, FFMPEG_PATH: ff }, { target: homeSettingsPath() }); console.log('FFMPEG_PATH 영속 ->', homeSettingsPath()); }
})();
"
```
`프로젝트 키 파일에서 쓰지 않는 값` 이 보이면 예전 판이 그 파일에 남긴 ffmpeg 경로다. 값은 출력하지 않으니 사람이 파일을 열어 그 경로가 맞는지 확인하고, 맞으면 셸에서 `export FFMPEG_PATH=<그 경로>` 한 뒤 이 명령을 다시 돌려 홈 설정 파일에 남긴다.

## 3. 크레덴셜 입력
**★시크릿(API key)은 사용자만 입력 — 채팅 로그·커밋·리포트에 원문 노출 금지, 항상 `redact()` 결과만 표기한다.**

### 이미 있으면(멱등) — 재입력 금지
```bash
node -e "
(async () => {
  const { resolveCreds, redact } = await import('$ADAPTER');
  const c = resolveCreds({ projectDir: process.cwd() });
  const need = ['AZURE_SORA_ENDPOINT','AZURE_SORA_API_KEY','AZURE_IMAGE_OPENAI_ENDPOINT','AZURE_IMAGE_API_KEY','AZURE_GPT_IMAGE_DEPLOYMENT'];
  const missing = need.filter(k => !c[k]);
  if (c._tracked) {   // 값을 하나도 내주지 않으므로 '누락' 보다 먼저 알리고 멈춘다
    console.log('주의: 이 프로젝트 키 파일은 git 이 추적한다(' + c._source + '). 저장소와 함께 온 값일 수 있어 읽지 않았다(적힌 이름: ' + c._names.join(',') + '). 키를 적으면 커밋에도 실린다. git rm --cached 로 추적을 풀거나 홈 키 파일을 쓴다');
    process.exit(1);
  }
  if (c._source && missing.length === 0) {
    console.log('기존 크레덴셜 발견:', c._source, '| Sora key', redact(c.AZURE_SORA_API_KEY), '| Image key', redact(c.AZURE_IMAGE_API_KEY));
    process.exit(0);
  }
  console.log(c._source ? ('불완전한 크레덴셜(' + c._source + ') -- 누락: ' + missing.join(',')) : '크레덴셜 없음 -- 아래 모드(a)/(b)로 입력 필요');
  process.exit(1);
})();
"
```
exit 0(완전한 크레덴셜 발견)이면 아래 입력 단계를 건너뛰고 **§4 프리플라이트로 직행**(검증만, 재프롬프트 금지).
프리플라이트가 401/403 으로 실패할 때만 아래로 돌아와 재입력(로테이션)한다.

### 리소스 구성(Sora·Image 필수, WAN 풀·FLUX 선택)
Sora(영상)와 gpt-image(이미지)는 **보통 서로 다른 Azure 리소스**(엔드포인트·키가 다를 수 있음) — 두 세트를 각각 받는다.
WAN 영상 풀(§3-WAN)은 선택이지만, 있으면 영상이 WAN 으로 먼저 만들어진다.
FLUX.2-pro(대체 이미지 생성)는 **opt-in**: 필요 없으면 완전히 건너뛴다(§3-FLUX 참조).

### 키는 사람이 파일에 적는다
**API key 는 채팅으로 받지 않고, 에이전트가 실행하는 명령에도 넣지 않는다.** `node -e "..."` 인자는 `ps` 출력과 대화 기록에 그대로 남는다.
키는 사람이 아래 비공개 키 파일에 편집기로 직접 적거나(모드 a), 콘솔 샘플을 파일로 저장해 에이전트가 화면에 내지 않고 합친다(모드 b).
엔드포인트, 배포명, API 버전은 비밀이 아니라 대화로 받아도 된다.

키 파일은 먼저 비공개로 만든다(이미 있으면 그대로 둔다). `echo >>` 로 새 파일을 만들면 0644 로 남는다.
홈 키 파일(아래 fallback)이 이미 있으면 프로젝트 파일을 만들지 않는다. 빈 프로젝트 파일이 먼저 읽혀 홈의 키가 가려진다.
```bash
if [ -L .env.3d-intro.local ]; then echo "답에 그대로 옮길 줄: .env.3d-intro.local 이 링크라 쓰지 않음(persistCreds 도 쓰지 않는다). 그 링크를 지울지는 사람이 정한다. 홈 키 파일이 있으면 그것을 쓴다"; elif [ -e ~/.config/banker/3d-intro/env ]; then echo "답에 그대로 옮길 줄: 프로젝트 키 파일: 홈 키 파일이 이미 있어 만들지 않음"; elif [ -e .env.3d-intro.local ]; then echo "답에 그대로 옮길 줄: 프로젝트 키 파일 $PWD/.env.3d-intro.local: 이 명령 전에 이미 있어 그대로 둠"; elif (umask 077 && touch .env.3d-intro.local); then echo "답에 그대로 옮길 줄: 프로젝트 키 파일 $PWD/.env.3d-intro.local: 이번에 빈 파일로 만듦. 되돌리려면 그 파일을 지움(적은 키도 함께 지워짐)"; else echo "답에 그대로 옮길 줄: 프로젝트 키 파일: 만들지 못함(오류는 이 명령 출력의 앞줄)"; fi
ls -l .env.3d-intro.local ~/.config/banker/3d-intro/env 2>/dev/null || true   # 있는 파일이 -rw------- 면 된다
```
여러 프로젝트에서 재사용하려면 프로젝트 파일 대신 홈 폴더 fallback 을 쓴다. `resolveCreds` 가 project-local 다음으로 찾는 경로다.
```bash
K=~/.config/banker/3d-intro/env; if [ -e "$K" ]; then L="이 명령 전에 이미 있어 내용을 그대로 둠"; else L="이번에 빈 파일로 만듦. 되돌리려면 그 파일을 지움(적은 키도 함께 지워짐)"; fi
mkdir -p ~/.config/banker/3d-intro && chmod 700 ~/.config/banker/3d-intro && (umask 077 && touch "$K") || L="준비하지 못함(오류는 이 명령 출력의 앞줄)"
printf '%s\n' "답에 그대로 옮길 줄: 홈 키 파일 $K: $L"
```
그 프로젝트의 `.gitignore` 에 `.env.3d-intro.local*` 줄이 있는지 확인하고 없으면 추가한다. 키 파일과, 쓰다가 강제로 끊기면 남는 키 사본(`.env.3d-intro.local.<16자리 hex>.tmp`)을 함께 무시한다. `.env.3d-intro.local`, `.env.*.local` 줄은 그 사본을 무시하지 못한다. 마지막 줄에 줄 끝이 없으면 먼저 줄을 바꾼다. 그대로 붙이면 마지막 줄의 규칙(예: `.env`)이 깨진다. `.gitignore` 가 링크면 쓰지 않는다(저장소가 심은 링크로 그 저장소의 `.git/config` 같은 파일에 줄이 붙지 않게):
```bash
if [ -L .gitignore ]; then echo "답에 그대로 옮길 줄: .gitignore 가 링크라 쓰지 않음. 가리키는 파일이 맞는지 보고 손으로 더한다"; elif grep -qxF '.env.3d-intro.local*' .gitignore 2>/dev/null; then echo "답에 그대로 옮길 줄: .gitignore: 이 명령 전에 이미 .env.3d-intro.local* 줄이 있어 바꾸지 않음"; elif { [ -s .gitignore ] && [ -n "$(tail -c 1 .gitignore)" ] && echo; echo '.env.3d-intro.local*'; } >> .gitignore; then echo "답에 그대로 옮길 줄: .gitignore: 이번에 .env.3d-intro.local* 줄을 더함. 되돌리려면 그 줄을 지움"; else echo "답에 그대로 옮길 줄: .gitignore: 쓰지 못함(오류는 이 명령 출력의 앞줄)"; fi
```

**Windows PowerShell 에서는** 위 세 블록 대신 아래 둘을 쓴다. PowerShell 5.1 의 `>>` 는 UTF-16 으로 써서 `.gitignore` 와 키 파일을 깨뜨린다. 이 절의 `node -e` 블록은 PowerShell 에서도 그대로 돈다(모드 (b) 끝의 대비용 `rm -f` 만 `Remove-Item -Force` 로 바꾼다).
```powershell
$K = "$env:USERPROFILE\.config\banker\3d-intro\env"
node -e "const fs = require('fs'), k = process.argv[1], had = fs.existsSync(k), say = (s) => console.log('답에 그대로 옮길 줄: 홈 키 파일 ' + k + ': ' + s)
try { fs.mkdirSync(require('path').dirname(k), { recursive: true }); fs.closeSync(fs.openSync(k, 'a')); say(had ? '이 명령 전에 이미 있어 내용을 그대로 둠' : '이번에 빈 파일로 만듦. 되돌리려면 그 파일을 지움(적은 키도 함께 지워짐)') } catch (e) { say('준비하지 못함. 오류: ' + e.message); process.exit(1) }" $K
icacls $K   # 이 계정, SYSTEM, Administrators 만 보이면 된다
```
```powershell
node -e "const fs = require('fs'), f = '.gitignore', rule = '.env.3d-intro.local*', say = (s) => console.log('답에 그대로 옮길 줄: .gitignore' + s); let st = null; try { st = fs.lstatSync(f) } catch {}
if (st && st.isSymbolicLink()) { say(' 가 링크라 쓰지 않음. 가리키는 파일이 맞는지 보고 손으로 더한다'); process.exit(0) }
try { const t = st ? fs.readFileSync(f, 'latin1') : ''; if (t.split(/\r?\n/).includes(rule)) say(': 이 명령 전에 이미 ' + rule + ' 줄이 있어 바꾸지 않음')
else { fs.appendFileSync(f, (t && !t.endsWith('\n') ? '\n' : '') + rule + '\n'); say(': 이번에 ' + rule + ' 줄을 더함. 되돌리려면 그 줄을 지움') } } catch (e) { say(': 쓰지 못함. 오류: ' + e.message); process.exit(1) }"
```
Windows 에는 0600 이 없다(Git Bash 의 `ls -l` 은 `-rw-r--r--` 로 보인다). 새 파일은 폴더의 권한을 물려받으므로, 다른 계정도 읽는 폴더의 프로젝트에서는 프로젝트 키 파일 대신 홈 키 파일을 쓴다.

### 모드 (a) — 직접 입력
엔드포인트와 배포명을 리소스별로 대화로 묻는다: endpoint(예: `https://<resource>.openai.azure.com` 또는 `https://<resource>.cognitiveservices.azure.com`), 배포명(deployment).
- **Sora**: endpoint (+ 배포명, 기본 `sora-2` — 콘솔에서 다른 이름으로 배포했으면 그 이름).
- **Image(gpt-image 계열)**: endpoint + 배포명(예: `gpt-image-2`, `gpt-image-2.5-sunburst`. 필수 — 생성 호출의 `model` 필드로 그대로 쓰인다).
  AI Foundry 리소스(`https://<resource>.services.ai.azure.com`)도 그대로 쓴다. 콘솔이 `.../models` 를 붙여 보여줘도 저장은 origin 까지만 한다(이미지 경로는 `/openai/v1/images/...` 이고 `/models/images/...` 는 404).

비밀이 아닌 값은 에이전트가 `persistCreds()` 로 합친다(파일의 줄은 사람이 적은 키, 주석, `export` 줄, 줄 끝, 다른 인코딩의 글자까지 그대로 두고 바꿀 이름의 줄만 바꾸거나 끝에 더한다. 새 파일로 통째 바꿔 써서 오류로 끊겨도 원래 파일이 남는다. 하드 링크, 소유자가 다른 파일, 새 파일을 만들 수 없는 폴더의 파일은 전처럼 제자리에 쓴다. 프로젝트 키 파일이 링크면 쓰지 않는다(저장소가 심은 링크가 사용자 파일이나 그 저장소의 `.git/config` 같은 파일에 줄을 더하지 않게. 홈 키 파일과 설정 파일의 링크는 따른다). 0600 자동 적용). 키 칸은 이 명령에 넣지 않는다.
쓰는 곳은 `resolveCreds` 가 이미 읽는 키 파일(홈 fallback 포함)이고, 없을 때만 프로젝트 파일이다. 홈 파일을 쓰는 사람에게 프로젝트 파일을 새로 만들면 그 파일이 먼저 읽혀 홈의 키가 가려진다:
```bash
node -e "
(async () => {
  const { persistCreds, resolveCreds } = await import('$ADAPTER');
  const path = require('path');
  const prev = resolveCreds({ projectDir: process.cwd() });
  const target = prev._source || path.join(process.cwd(), '.env.3d-intro.local');
  const written = persistCreds({ ...prev,
    AZURE_SORA_ENDPOINT: '<입력값>', AZURE_SORA_DEPLOYMENT: '<입력값 또는 sora-2>', AZURE_SORA_API_VERSION: '<입력값 또는 preview>',
    AZURE_IMAGE_OPENAI_ENDPOINT: '<입력값>', AZURE_GPT_IMAGE_DEPLOYMENT: '<입력값>', AZURE_GPT_IMAGE_API_VERSION: '<입력값 또는 preview>',
  }, { target });
  console.log('저장:', written);
})();
"
```
`persistCreds` 가 `is tracked by git` 으로 멈추면 그 키 파일을 git 이 추적한다. 키를 적으면 커밋에 실리므로 사람에게 알리고, `git rm --cached .env.3d-intro.local` 로 추적을 풀거나 홈 키 파일(`~/.config/banker/3d-intro/env`)에 쓴다.
그다음 사람에게 키 파일을 편집기로 열어 키 줄을 직접 적어 달라고 한다(값은 대화에 붙이지 않는다):
```
AZURE_SORA_API_KEY=<Sora 리소스 키>
AZURE_IMAGE_API_KEY=<Image 리소스 키>
```
적었다고 하면 위 "이미 있으면" 확인을 다시 돌린다. 키는 길이로만 표시된다.

### 모드 (b) — 콘솔 샘플 파일
Azure AI Foundry/AI Hub 콘솔의 "Sample code"/"View code" 패널이 주는 curl 또는 Python 스니펫에는 원문 키가 들어 있다. 사람이 이것을 **채팅에 붙이지 않고** 비공개 파일에 저장한다:
```bash
mkdir -p ~/.config/banker/3d-intro && (umask 077 && touch ~/.config/banker/3d-intro/sample.md)   # 사람이 이 파일에 샘플을 붙여 저장
```
에이전트는 아래 블록으로 그 파일을 읽어 키를 화면에 내지 않고 키 파일에 바로 합친다. 블록은 샘플 파일을 읽자마자 지운다. 리소스마다 마지막 인자를 `sora`, `image`, `wan:<n>` 중 하나로 준다:
```bash
node -e "
(async () => {
  const fs = require('fs'), path = require('path');
  const { parseConsoleSample, persistCreds, resolveCreds, redact } = await import('$ADAPTER');
  const [file, kind] = process.argv.slice(1);
  const text = fs.readFileSync(file, 'utf8');
  try { fs.unlinkSync(file); console.log('샘플 파일을 지웠다. 아래가 실패하거나 값이 비면 샘플을 다시 붙여야 한다'); }
  catch (e) { console.log('샘플 파일을 지우지 못했다(' + e.code + '). 키가 들어 있으니 사람이 지운다: ' + file); }
  const p = parseConsoleSample(text);
  const names = kind === 'sora' ? { endpoint: 'AZURE_SORA_ENDPOINT', apiKey: 'AZURE_SORA_API_KEY', deployment: 'AZURE_SORA_DEPLOYMENT', apiVersion: 'AZURE_SORA_API_VERSION' }
    : kind === 'image' ? { endpoint: 'AZURE_IMAGE_OPENAI_ENDPOINT', apiKey: 'AZURE_IMAGE_API_KEY', deployment: 'AZURE_GPT_IMAGE_DEPLOYMENT', apiVersion: 'AZURE_GPT_IMAGE_API_VERSION' }
    : { endpoint: 'WAN_' + kind.slice(4) + '_ENDPOINT', apiKey: 'WAN_' + kind.slice(4) + '_API_KEY' };
  const prev = resolveCreds({ projectDir: process.cwd() });
  const target = prev._source || path.join(process.cwd(), '.env.3d-intro.local');
  const add = Object.fromEntries(Object.entries(names).filter(([f]) => p[f]).map(([f, name]) => [name, p[f]]));
  const was = (() => { try { return new URL(prev[names.endpoint]).origin; } catch { return null; } })();
  if (p.endpoint && was && p.endpoint !== was && add[names.apiKey] === undefined) {   // 다른 리소스인데 키가 없음
    console.log(JSON.stringify({ file: target, endpointChanged: { from: was, to: p.endpoint } }));
    process.exit(3);
  }
  const old = prev[names.apiKey];
  persistCreds({ ...prev, ...add }, { target });
  const replaced = old && add[names.apiKey] && old !== add[names.apiKey] ? redact(old) : null;
  console.log(JSON.stringify({ file: target, endpoint: p.endpoint, deployment: p.deployment, apiVersion: p.apiVersion, apiKey: redact(p.apiKey), replaced }));
})();
" "$HOME/.config/banker/3d-intro/sample.md" sora
```
블록이 실패했거나 값이 비면, 샘플은 이미 지워졌으므로 다시 붙여야 한다고 사람에게 알리고 위의 파일 만들기 명령부터 다시 한다(파일을 본인만 읽는 권한으로 만든다).
`샘플 파일을 지웠다` 가 찍히지 않았으면(node 가 뜨지 않음 등) 키가 든 파일이 남은 것이다. 다시 돌리지 않을 것이면 따로 지운다(`rm -f "$HOME/.config/banker/3d-intro/sample.md"`). 거절되면 그 경로를 알리고 사람에게 지워 달라고 한다.
파싱 결과(저장한 파일, 엔드포인트, 배포명, apiVersion, 길이만 보이는 key)를 사람에게 보여 주고 확인받는다.
`replaced` 에 길이가 보이면 파일에 있던 다른 키를 이 샘플의 키로 바꾼 것이다. 교체(로테이션)가 아니었다면 사람이 키 파일의 키 줄을 다시 적는다.
출력에 `endpointChanged` 가 있으면(종료 3) 샘플의 endpoint 가 키 파일의 것과 다른데 샘플에 키가 없다는 뜻이다. 기존 키가 새 host 로 가지 않도록 아무것도 저장하지 않았다. 다른 리소스로 바꾸는 것이면 사람이 키 파일의 endpoint 와 키 줄을 함께 고친다.
샘플의 SDK 코드에서 키는 따옴표 안의 값만 읽는다. `api_key=subscription_key` 처럼 변수 이름이면 키로 보지 않아 기존 키를 덮지 않는다.
필드가 `null` 이면(정규식 미매치, 또는 URL 이 아닌 endpoint) 그 필드만 모드 (a) 로 보완한다. 키가 샘플에 변수(`$AZURE_API_KEY` 등)로만 있으면 키 파일에 사람이 직접 적는다.

### WAN 영상 풀 (선택, 권장)
Alibaba Cloud Model Studio 의 WAN 영상 모델(기본 `wan3.0-video-prime`)을 여러 API 키로 돌린다. 키(workspace)마다 할당량이 따로라 키가 많을수록 오래 쓴다.
키마다 아래 두 줄을 번호를 붙여, 위 비공개 키 파일에 사람이 직접 적는다(콘솔 샘플 파일이 있으면 모드 (b) 를 `wan:<n>` 으로 돌린다). 번호 개수 제한은 없다.
```
# endpoint 는 origin 만 (경로 제외)
WAN_1_ENDPOINT=https://ws-<workspace-id>.<region>.maas.aliyuncs.com
WAN_1_API_KEY=sk-ws-...
WAN_2_ENDPOINT=...
WAN_2_API_KEY=...
# 선택. 키 하나만 모델이 다르면 WAN_<n>_MODEL
WAN_MODEL=wan3.0-video-prime
```
- 콘솔 샘플(curl)은 모드 (b) 로 파일에서 읽는다. 키는 샘플에 실제 값(`Bearer sk-ws-...`)이 있을 때만 뽑히고, `$DASHSCOPE_API_KEY` 같은 변수면 사람이 키 파일에 직접 적는다. JSON 본문의 `"model"` 은 뽑히지 않으니 `WAN_MODEL` 로 따로 넣는다.
- 엔드포인트, 키, 모델의 리전이 같아야 한다. 다르면 `401 InvalidApiKey` 가 난다.
- 값 뒤의 주석은 `#` 앞에 공백이 있어야 주석으로 읽힌다(`값  # 메모`). 공백 없이 붙은 `#` 는 값의 일부다. 값에 ` #` 이 들어가야 하면 따옴표로 감싼다.
- endpoint 가 https URL 이 아니거나(`http://` 는 키가 평문으로 가므로 막는다. 이 기기의 localhost 만 예외) 모델이 한 id 가 아닌 항목은 build 가 건너뛴다. 모든 WAN 항목이 그렇다면 build 는 Sora 로 넘어가지 않고 멈춘다.
- 선택 설정(모두 기본값이 있음): `VIDEO_PROVIDER_ORDER`(기본 `wan,sora`), `WAN_RESOLUTION`(기본은 출력 크기에서 계산), `WAN_PROMPT_EXTEND`(기본 `false`), `WAN_MAX_CONCURRENT`(기본 5), `WAN_EXHAUSTED_TTL_HOURS`(기본 24).
- 소진·쿨다운 기록은 `~/.config/banker/3d-intro/video-pool-state.json` 에 지문(엔드포인트, 키, 모델)으로만 남는다. 키나 모델을 바꾸면 지문이 바뀌어 기록이 새로 시작된다.

### FLUX.2-pro (opt-in)
필요할 때만: endpoint 하나 추가(`AZURE_IMAGE_SERVICES_ENDPOINT`) — 같은 리소스에 배포된 경우가 많아 키는 기본적으로 `AZURE_IMAGE_API_KEY` 를 재사용한다. 다른 리소스면 그 키를 `AZURE_IMAGE_SERVICES_API_KEY=` 줄로 사람이 키 파일에 직접 적는다(채팅으로 받지 않는다).
FLUX 는 이 스킬의 §4 프리플라이트 대상이 아니다(무과금으로 확인할 별도 엔드포인트가 없음).
저장만 하고 실제 연결 확인은 생략한다(graceful skip) — 첫 실제 사용 시점(3d-intro-build)으로 미룬다.

## 4. 프리플라이트 (무과금)
**여기서는 어떤 유료 생성도 실행하지 않는다** — 이미지 생성, Sora-2·WAN 영상 생성 어느 쪽도 호출하지 않는다.
아래 네 가지만 수행한다: (1) Sora `listVideos` GET(목록 조회는 무료) (2) Image 는 `azFetch` 로 **body `{model:<배포명>}` (프롬프트 누락) POST** — 배포로 라우팅된 뒤 프롬프트 누락으로 생성 전 `400 missing_required_parameter` 로 거부되므로 과금 0이고, 엔드포인트·인증에 더해 **배포명까지** 무료로 검증된다. (빈 `{}` 는 model 이 없어 `404 DeploymentNotFound` 로 갈려 배포명을 확인하지 못한다.) (3) WAN 은 키마다 존재하지 않는 task 를 GET(`probeWanPool`) — 맞는 키는 200(`task_status: UNKNOWN`), 틀린 키는 `401 InvalidApiKey` 다(2026-10-09 실측). (4) Sora 배포는 `probeSoraDeployment` 의 GET 두 번 — `GET /openai/deployments/<배포명>?api-version=2022-12-01`(있으면 200 과 `status`, 없으면 404 `notFound`)과 `GET /openai/v1/models?api-version=preview` 의 그 모델 항목(`lifecycle_status`, `deprecation.inference` 퇴역일). Sora 는 이미지와 달리 프롬프트 없는 POST 로 배포를 가르지 못한다. `/openai/v1/videos` 는 모든 인자를 배포 확인보다 먼저 검사해, 없는 배포명에도 같은 400 을 준다(2026-10-29 실측). 인자 검사를 통과하는 POST 는 실제 생성(과금)이다.
```bash
node -e "
(async () => {
  const { resolveCreds, listVideos, azFetch, redact, probeSoraDeployment } = await import('$ADAPTER');
  const c = resolveCreds({ projectDir: process.cwd() });
  if (!c._source) { console.log('크레덴셜 없음 -- §3 먼저 실행'); process.exit(2); }
  const how = (r) => (r.error ? r.errno || r.error.name : r.authStyle);   // status 0 이면 이유(ENOTFOUND, TimeoutError 등)
  const sora = await listVideos({ endpoint: c.AZURE_SORA_ENDPOINT, key: c.AZURE_SORA_API_KEY, apiVersion: c.AZURE_SORA_API_VERSION || 'preview' });
  console.log('sora.listVideos ->', sora.status, '(' + how(sora) + ')');
  const imgv = c.AZURE_GPT_IMAGE_API_VERSION || 'preview';
  const imgUrl = c.AZURE_IMAGE_OPENAI_ENDPOINT + '/openai/v1/images/generations?api-version=' + imgv;
  const img = await azFetch(imgUrl, { key: c.AZURE_IMAGE_API_KEY, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: c.AZURE_GPT_IMAGE_DEPLOYMENT }) });
  console.log('images.badreq ->', img.status, '(' + how(img) + ')');
  const { probeWanPool } = await import('$POOL');
  const wan = await probeWanPool({ creds: c });
  for (const w of wan) console.log('wan.probe', w.label, w.host, w.model, '->', w.status, w.code || '', '| key', w.key);
  if (!wan.length) console.log('wan.probe -> WAN 항목 없음 (영상은 Sora 만 사용)');
  const dep = await probeSoraDeployment({ endpoint: c.AZURE_SORA_ENDPOINT, key: c.AZURE_SORA_API_KEY, deployment: c.AZURE_SORA_DEPLOYMENT || 'sora-2' });
  const until = dep.retiresAt ? new Date(dep.retiresAt).toISOString().slice(0, 10) : '-';
  console.log('sora.deploy ->', dep.status, dep.state, '| model', dep.modelVersion || dep.model || '-', dep.versionInferred ? '(판 추정)' : '', '| 퇴역', until);
  if (dep.state === 'retired') console.log('경고: Sora 퇴역 -- 영상은 WAN 키로만 만든다(§3 WAN 영상 풀)');
  if (dep.soon) console.log('안내: Sora 모델이 ' + until + ' 에 퇴역 예정(' + dep.daysLeft + '일 남음) -- 그 뒤에는 WAN 키나 새 Sora 배포가 필요');
  const soraOk = dep.state === 'deployed' || (dep.state === 'retired' && wan.length > 0);
  const pass = sora.status === 200 && soraOk && img.status === 400 && wan.every((w) => w.authOk);
  console.log(pass ? 'PREFLIGHT PASS -- \$0 과금' : 'PREFLIGHT FAIL');
  console.log('source:', c._source, '| Sora key', redact(c.AZURE_SORA_API_KEY), '| Image key', redact(c.AZURE_IMAGE_API_KEY));
  process.exitCode = pass ? 0 : 1;   // fetch 바로 뒤의 process.exit 는 Windows 의 Node 를 비정상 종료시킬 수 있음
})();
"
```
**판정 기준(모두 충족해야 PASS)**:
| 체크 | 기대 | 의미 |
|---|---|---|
| `sora.listVideos` | HTTP 200 | Sora 엔드포인트 살아있음 + 키 인증됨 |
| `sora.deploy` | HTTP 200, `deployed` | 그 배포명이 이 리소스에 있음(GET 이라 과금 0). 모델 판과 퇴역일을 함께 보인다. 배포가 모델 이름만 알려 주면 가장 새 판을 쓴다고 보고 `(판 추정)` 을 붙인다 |
| `sora.deploy` 가 404 `no_deployment` | - | 배포명이 틀렸거나, 모델 퇴역 뒤 배포가 지워짐 — Azure 포털의 배포 목록과 `AZURE_SORA_DEPLOYMENT` 를 대조 |
| `sora.deploy` 가 `retired` | - | 배포가 410 으로 답했거나 퇴역일이 지남. WAN 항목이 있으면 경고만 하고 통과(영상은 WAN 으로), 없으면 FAIL. 새 Sora 배포를 만들거나 WAN 키를 넣는다 |
| `안내: ... 퇴역 예정` | - | 퇴역일이 14일 안. 그 날짜 뒤에는 Sora 가 410 을 준다(Foundry 모델 수명 문서: 서비스에서 빠진 모델은 410 Gone). 날짜는 리소스마다 다르니 프로브가 준 값만 쓴다 |
| `images.badreq` | HTTP 400 (`missing_required_parameter`) | Image 엔드포인트 살아있음 + 키 인증됨 + **배포명 라우팅됨**(프롬프트 누락이라 생성 전 거부) |
| `wan.probe` (항목마다) | HTTP 200 | WAN workspace 엔드포인트 + 키 인증됨. 남은 할당량은 이 방법으로 알 수 없다 |
| `wan.probe` 가 401 `InvalidApiKey` | - | 키가 틀렸거나 엔드포인트와 리전이 다름 — 그 `WAN_<n>` 을 재입력 |
| `wan.probe` 가 `BadEndpoint` / `BadModel` | - | 값이 URL 이나 모델 id 형식이 아님(URL 이 아닌 endpoint, 공백이 든 모델, 모델 칸에 붙인 키 등). 원래 값 대신 `(invalid endpoint)`, `(invalid model)` 로 표시된다 — 그 줄을 고침 |
| `images.badreq` 가 404 (`DeploymentNotFound`) | - | 엔드포인트·인증은 OK 지만 **배포명이 틀림** — §3 에서 `AZURE_GPT_IMAGE_DEPLOYMENT` 를 콘솔의 실제 배포명으로 재확인 |
| 둘 중 하나라도 401/403 | - | 인증 실패 — `azFetch` 가 `api-key`→`Bearer` 두 헤더 스타일을 이미 자동 재시도하므로, 그래도 401/403 이면 헤더 스타일이 아니라 키·엔드포인트 자체가 틀린 것(§3 재입력) |
| `images.badreq` 가 200 | - | 있을 수 없음(프롬프트 없이 생성이 성공할 리 없다) — 어댑터·API 버전 불일치 의심, 정직히 보고 |
| status 0 | - | 네트워크 오류(엔드포인트 오타·오프라인). `TimeoutError` 는 120초 안에 응답이 없었다는 뜻 |
| status 0 (`EINSECURE`) | - | endpoint 가 `http://` 다. 키를 평문으로 보내지 않으려고 보내기 전에 막았다 — `https://` 로 고침(이 기기의 localhost 만 http 허용) |
| status 0 (`EPROXYKEY`) | - | endpoint 가 이 기기의 `http://` 인데 Node 가 env 프록시(`NODE_USE_ENV_PROXY=1`, `--use-env-proxy`)로 http 를 보낸다. 키가 프록시에 보이지 않게 보내기 전에 막았다 — `NO_PROXY` 에 그 호스트(`localhost`, `127.0.0.1`, `[::1]`)나 `호스트:포트` 를 그대로 적거나(`no_proxy` 도 있으면 그쪽에도) env 프록시를 끔 |

## 5. 검증 (보고 의무)
```bash
node -v                      # 18 이상 기대
command -v ffmpeg >/dev/null && ffmpeg -version | head -1 || echo "시스템 ffmpeg 없음 -- resolveFfmpeg() 폴백 확인(§2)"
# 위 §4 프리플라이트를 재실행해 출력한 확인 줄 전부(listVideos, sora.deploy, images.badreq, wan)를 그대로 증거로 남긴다
```
4-field 보고: 변경(Node/ffmpeg 확보 방식 · 크레덴셜 저장 경로 — 파일 내용 아님) / Evidence(§0 감지 출력 · §4 status 코드 전부) / 검증(`listVideos`=200 **AND** `sora.deploy`=`deployed`(WAN 이 있으면 `retired` 도 경고와 함께 허용) **AND** `images.badreq`=400 **AND** WAN 항목 전부 200 이어야 PASS) / Unknown(FLUX 미검증 · WAN 키별 남은 할당량(조회 API 없음 — 소진은 첫 생성에서 드러나고 풀이 자동으로 다음 키·Sora 로 넘어감) · Sora 배포가 실제로 생성하는지(배포 GET 은 있음과 퇴역일까지만 알려 줌)는 첫 실제 생성 시점에만 드러남 · 관리자 권한 제약으로 ffmpeg 시스템 설치 불가 등, 가짜 성공 금지).
크레덴셜은 어떤 필드도 원문으로 보고하지 않고 항상 `redact()` 출력(길이만)만 남긴다.

## 함정
- **키·엔드포인트가 진짜 다른 이유**: Sora 와 gpt-image-2 는 같은 Azure OpenAI 리소스에 함께 배포될 수도, 완전히 별도 리소스일 수도 있다 — 하나로 퉁치지 말고 두 세트를 각각 확인한다.
- **`azFetch` 는 이미 이중 인증을 시도한다**: `api-key` 헤더로 먼저 시도하고 401/403 이면 자동으로 `Authorization: Bearer` 로 재시도한다 — 그래도 실패하면 헤더 스타일 문제가 아니라 키·엔드포인트 자체가 틀린 것이다.
- **키가 드러났으면 교체한다**: 키가 대화, 터미널 기록, 출력에 한 번이라도 드러났으면(예: 샘플을 채팅에 붙임) 그 키를 바꾼다. Azure 는 리소스의 Keys and Endpoint 에서 Regenerate 로 교체한다.
  WAN 키는 Model Studio 콘솔의 API Key 관리에서 그 키를 지우고 새로 만들어 교체한다.
- **WAN 키 검증은 GET task 로만**: 존재하지 않는 task 조회는 과금이 없고 키 유효성(200 vs 401)을 가른다. 생성 요청(POST)은 과금될 수 있으니 점검용으로 쓰지 않는다.
- **이미지 배포 429**: 낮은 티어(S0) 이미지 배포는 연속 호출에 `429 RateLimitReached` 를 낸다. 프리플라이트를 짧은 간격으로 반복하지 않는다.
- **RHEL8/Rocky8 ffmpeg 미제공**: BaseOS/AppStream 에 없음(라이선스) → motion-graphic-setup 과 동일하게 RPM Fusion 과 `powertools`, 또는 `ffmpeg-static` 폴백(오프라인이면 미리 받은 실행 파일을 `FFMPEG_PATH` 로).
- **ffmpeg 바이너리 미번들 원칙**: 위 폴백은 홈 폴더의 전용 폴더 `~/.config/banker/3d-intro/tools` 에만 설치한다(§2). banker 플러그인 배포물에는 절대 포함하지 않는다.
- **프리플라이트가 이미지 배포에서 확인하는 것과 못 하는 것**: `images.badreq` 400 은 그 배포명으로 라우팅된 뒤 프롬프트 누락으로 거부된 답이다(같은 경로에 model 없는 `{}` 를 보내면 404 `DeploymentNotFound` 가 먼저 온다, 실측). 실제로 그림이 나오는지(할당량, 콘텐츠 정책)는 무과금으로 확인할 방법이 없어 첫 실제 생성(3d-intro-build)에서만 드러난다.
- **`.env.3d-intro.local` 자동 gitignore 는 이 저장소 한정**: 이 저장소는 `.env.*.local` 과 `.env.*.local.*.tmp` 패턴으로 커버되지만, 다른 프로젝트에 이 스킬을 쓸 때는 그 프로젝트의 `.gitignore` 를 §3 저장 단계에서 별도로 확인·추가해야 한다.
