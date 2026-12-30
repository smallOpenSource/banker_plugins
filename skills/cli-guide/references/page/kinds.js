'use strict';
// 입력란 값의 종류와 바꾸기. 화면과 Node 도구(values.mjs)가 같은 파일을 씀
var CG_NAME = '[\\w가-힣.+@-]+';
var CG_GIT_PART = '(?:\\/[\\w.~+-]+)+';
var CG_CHARS = '한글, 영문, 숫자, . _ + - @ 만';
var CG_KINDS = {
  name: { re: '(?!\\.{1,2}$)(?![-@])' + CG_NAME, hint: CG_CHARS + '. - 나 @ 로 시작 안 됨', sample: 'sample-name' },
  file: { re: '(?![-@.])' + CG_NAME + '\\.[A-Za-z0-9]+', hint: '확장자가 있는 파일 이름. ' + CG_CHARS, sample: 'sample_1.zip' },
  path: { re: '(?:~|[A-Za-z]:)?(?:\\/(?!\\.{1,2}(?:\\/|$))' + CG_NAME + ')+', hint: '/ 나 ~/ 나 C:/ 로 시작하는 경로. ' + CG_CHARS, sample: '/srv/sample' },
  win: { re: '[A-Za-z]:(?:\\\\(?!\\.{1,2}(?:\\\\|$))' + CG_NAME + ')+', hint: 'D:\\폴더 형식. ' + CG_CHARS, sample: 'E:\\sample' },
  url: { re: 'https?:\\/\\/[\\w.-]+(?::\\d{1,5})?(?:\\/[\\w.~+-]+)*\\/?', hint: 'http 로 시작하는 주소. 계정, 토큰, ? 뒤의 값은 넣지 않음', sample: 'https://sample.example.com:8443/app' },
  origin: { re: 'https?:\\/\\/[\\w.-]+(?::\\d{1,5})?', hint: 'http 로 시작하는 주소와 포트까지만', sample: 'https://sample.example.com:8443' },
  repo: { re: '(?:https?:\\/\\/[\\w.-]+(?::\\d{1,5})?' + CG_GIT_PART + '|ssh:\\/\\/(?:[\\w-]+@)?\\w[\\w.-]*(?::\\d{1,5})?' + CG_GIT_PART + '|(?!(?:https?|ssh|file|[A-Za-z]):)(?:[\\w-]+@)?\\w[\\w.-]*:\\/?[\\w~+][\\w.~+-]*(?:\\/[\\w.~+-]+)*)', hint: 'git 저장소 주소. 예: https://서버/팀/이름.git, git@서버:팀/이름.git, ssh://서버/경로. 암호나 토큰은 넣지 않음', sample: 'https://git.example.com/team/other.git' },
  host: { re: '[A-Za-z0-9][\\w.-]*', hint: 'IP 나 서버 이름만', sample: 'sample.example.com' },
  port: { re: '[1-9]\\d{0,4}', hint: '1 부터 65535 까지의 숫자', sample: '18080' },
  number: { re: '\\d{1,15}', hint: '숫자만', sample: '42' },
  branch: { re: '(?![-.\\/#@])(?!HEAD$)(?!.*(?:\\.\\.|\\/\\/|\\/\\.|\\.\\/|\\.lock(?:\\/|$)))[\\w가-힣.\\/+#@-]*[\\w가-힣+#-]', hint: 'git 브랜치 이름. 한글, 영문, 숫자, . _ + - @ # / 만', sample: 'feat/sample' },
  script: { re: '[A-Za-z][\\w:.-]*', hint: '스크립트 이름. 영문, 숫자, . _ : - 만', sample: 'build:sample' },
  commit: { re: '[0-9a-fA-F]{7,40}', hint: '0-9, a-f 로 된 7~40 글자', sample: '0a1b2c3d4e5f' },
  sha256: { re: '[0-9a-fA-F]{64}', hint: '0-9, a-f 로 된 64 글자', sample: new Array(17).join('0a1b') },
  text: { re: '(?!<)[^"\'%$`!\\\\\\x00-\\x1f\\x7f\u201c-\u201f]+', hint: '" \' % $ ` ! \\ 와 둥근 큰따옴표는 안 됨. < 로 시작 안 됨', sample: '바꾼 글 하나' }
};
// 직접 정한 pattern 에도 늘 막는 글자. 명령을 끊거나 다른 명령을 부름
var CG_UNSAFE = /[\s"'`$&|<>;(){}!%^*?\x00-\x1f\x7f\u2018-\u201f]|^#|\\$/;

// 뒤에 경로가 없는 주소는 포트를 뺀 서버 이름
function cgBase(v) { return v.replace(/^\w+:\/\/([^/:]+)(?::\d+)?\/*$/, '$1').replace(/\/+$/, '').replace(/^.*[/:\\]/, '').replace(/\.git$/, ''); }

function cgFilter(v, f) {
  if (v.charAt(0) === '<') return v;
  if (f === 'short') return v.slice(0, 7);
  if (f === 'base') return cgBase(v);
  if (f === 'url') return encodeURIComponent(v).replace(/%2F/g, '/');
  return v;
}

function cgPortOk(v) {
  var m = /^(?:https?|ssh):\/\/[^/]*?:(\d+)(?:\/|$)/.exec(v);
  return !m || (+m[1] > 0 && +m[1] < 65536);
}

// spec: { kind } 또는 { re, hint }. 맞으면 빈 글, 틀리면 까닭. flat 은 ~ 가 홈으로 안 풀리는 자리에 쓰인 path(tilde.mjs)
function cgFault(spec, v) {
  var k = spec.kind ? CG_KINDS[spec.kind] : spec, ok = new RegExp('^(?:' + k.re + ')$').test(v);
  if (ok && !spec.kind) ok = !CG_UNSAFE.test(v);
  if (ok && spec.kind === 'port') ok = +v < 65536;
  if (ok) ok = cgPortOk(v);
  if (ok && spec.kind === 'repo') ok = !/^\.{0,2}$/.test(cgBase(v));
  if (ok && spec.flat && v.charAt(0) === '~') return '이 문서의 명령에서는 ~ 가 홈으로 안 풀림. / 부터 적음';
  return ok ? '' : k.hint;
}

function cgClean(kind, v) {
  v = v.trim();
  if (v.normalize) v = v.normalize('NFC');
  if (kind === 'win') return v.replace(/\\+$/, '');
  return /^(path|origin|repo)$/.test(kind) ? v.replace(/\/+$/, '') : v;
}
