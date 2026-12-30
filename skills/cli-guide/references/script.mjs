// 뽑은 명령을 그 셸이 바르게 읽는 파일의 글로. 명령의 글자는 바꾸지 않음
const POWERSHELL = ['powershell', 'ps1', 'pwsh'], CMD = ['bat', 'cmd'];

export const extOf = (lang) => (POWERSHELL.includes(lang) ? 'ps1' : CMD.includes(lang) ? 'cmd' : lang === 'text' ? 'txt' : 'sh');

// 마지막 명령의 성패를 파일의 종료 코드로. PowerShell 은 -File 로 돌리면 실패해도 0, cmd 는 읽을 줄이 떨어지면 끝남.
// cmd 는 끝 줄까지 읽었다는 표도 남김. %ERRORLEVEL% 은 줄을 읽을 때 값이 되므로 echo 가 바꾸지 않음
const TAIL = {
  ps1: '\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }',
  cmd: '\necho.>"%CLI_GUIDE_END%" & exit %ERRORLEVEL%',
};

// PowerShell 5.1 은 BOM 이 없는 파일을 시스템 코드 페이지로 읽어 한글이 깨짐. cmd 는 BOM 을 명령의 글자로 읽음
export function scriptText(lang, text, tail = false) {
  const ext = extOf(lang), body = `${text}${tail ? TAIL[ext] ?? '' : ''}\n`;
  if (ext === 'ps1') return `\ufeff${body.replace(/\n/g, '\r\n')}`;
  return ext === 'cmd' ? body.replace(/\n/g, '\r\n') : body;
}

// 다른 곳으로 옮긴 파일을 돌리는 줄. cmd 는 배치 파일로 돌리면 %i 와 한글 경로가 틀어져 한 줄씩 읽힘.
// PowerShell 5.1 은 < 를 안 받으므로, cmd 와 PowerShell 어느 쪽에 붙여도 되게 < 를 따옴표 안에 둠. 그래서 이름은 따옴표 없이 쓸 수 있는 것만
export const nameFault = (lang, name) => (extOf(lang) === 'cmd' && !/^[\w가-힣.+@-]+$/.test(name) ? 'cmd 명령의 파일 이름은 한글, 영문, 숫자, . _ + - @ 만' : '');
export function howTo(lang, name) {
  const ext = extOf(lang);
  if (ext === 'txt') return '';
  if (ext === 'ps1') return `${lang === 'pwsh' ? 'pwsh' : 'powershell'} -NoProfile -ExecutionPolicy Bypass -File "${name}"`;
  return ext === 'cmd' ? `cmd /d /c "chcp 65001 <nul >nul & cmd /d /q /k rem <${name}"` : `${lang} "${name}"`;
}
