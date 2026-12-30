// 토큰과 암호로 보이는 글자 찾기. 변수, 파일, 묻는 명령에서 가져오는 것은 막지 않음
const TOKENS = [
  /\b(?:ghp|gho|ghs|github_pat|glpat|xox[abp])[-_][A-Za-z0-9_-]{16,}/, /\bnpm_[A-Za-z0-9]{36}\b/, /\bAKIA[0-9A-Z]{16}\b/, /\bsk-[A-Za-z0-9_-]{20,}/, /\beyJ[A-Za-z0-9_-]{20,}\./,
  /:\/\/[^/\s:@"'<>]+:[^/\s@"'<>$%]+@/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bBearer\s+(?![<$%{])[A-Za-z0-9._~+/-]{16,}/i,
];
const WORD = '(?:password|passwd|pwd|secret|token|(?:api|access|private)[-_]?key)';
// 이름의 앞 경계와 길이를 정하지 않으면 끊기지 않는 긴 줄에서 길이의 제곱으로 느려짐
const NAMED = new RegExp(`(set\\s+/p\\s+"?)?((?<![\\w.-])[\\w.-]{0,80}${WORD}[\\w-]*)["']?[ \\t]*[=:][ \\t]*["']?([^\\s"'<>]{8,})`, 'gi');
const OPTION = new RegExp(`\\s--?${WORD}[ \\t]+["']?([^\\s"'<>]{8,})`, 'gi'), CURL = /\bcurl\b[^\n]*\s(?:-u|--user)[ \t]+["']?[^\s:"']+:([^\s"'<>]{4,})/g;

// 값의 글자가 아니라 값을 가져오는 곳
const ELSEWHERE = [
  /^process\.env\b/, /^[a-z_]\w*(?:\.[a-z_]\w*)+$/i, /^\[[\w.]+\]::/, /^[$%{*!`(@/~\\.-]/, /^[A-Za-z]:\\/, /^[A-Z][A-Za-z]+-[A-Z][A-Za-z]+$/, /^\w+(?:\.\w+)*[([]/, /^(?:id|type|src|env)=/, /^(?:true|false|required|optional|x+)$/i, /[가-힣]/, /^https?:\/\//, /[$%]\{?\w/,
];
// 이름이 비밀 값이 아니라 그 파일, 이름, 길이를 뜻함
const ABOUT = /(?:file|name|path|url|uri|dir|id|type|ttl|length|expir\w*|tokens|encryption|tokenizer|existingsecret)$/i, OBJECT = /^[a-z]+(?:[_-][a-z]+)+$/;
const literal = (v) => !ELSEWHERE.some((re) => re.test(v));

// 한글 이름 뒤의 값. 조사나 빈칸만으로도 이어지므로("비번 값", "암호는 값") 이름이 아니라 값의 꼴로 가림
const SPOKEN = /(?:비밀 ?번호|비번|암호|패스 ?워드|(?<![\w.-])pw(?=\s?[:=])|토큰|시크릿|(?:접속|접근|인증|비밀|보안|개인|서비스|공유|암호화|액세스|엑세스|시크릿|API) ?키)(?: ?값)?(?: ?\([^()\n]{0,30}\))?(?:["'\u2019\u201d]*(?:은|는|이|가|을|를)?[ \t]*([:=])[ \t]*|(?:은|는|이|가|을|를)?[ \t]+| ?\()/gi;
const FIRST_WORD = /^["'\u2018\u201c]*([!#-&(-;=?-_a-{}~]+)/, PASSWORD = /^(?:비밀 ?번호|비번|암호|패스|pw)/i;
// 영문과 숫자가 섞여도 값이 아닌 것: 변수와 옵션, 부르는 꼴, 주소, 환경 변수 이름, 방식과 키 파일 이름, 가린 값, 오류 번호, 판
const NOT_VALUE = [
  /^[$%{*(/~\\.[@#-]/, /^[\w.]+[([]/, /^\w+:\/\//, /^[A-Za-z]:[\\/]/, /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/, /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/,
  /(?:^|[-_])(?:sha|md|aes|rsa|hs|rs|es|ed|ecdsa|pbkdf|argon|hmac|base|oauth|http|tls|utf)[-_]?\d/i, /\*{3}|x{4}|\.{3}/i, /^[A-Z]{2,}-\d+$/, /^[a-z-]*\d+(?:\.\d+)+$/i,
];
const PLACE = /^[\w-]+(?:[./][\w-]+)+(?::\d+)?\/?$/, NICK = /^(?:[a-z]+[-_]?\d{1,2}|\w+@\w+)$/i;
// 값 뒤에 글이 이어지면 "web01 관리자에게 받음" 처럼 서버나 계정의 이름일 수 있음
const GOES_ON = /^["'\u2019\u201d]*\s*(?!입니다|이다|임|이에요|예요|이고|으?로(?:\s|$))[가-힣]/;

function spokenValue(v, rest, { sure, password }) {
  if (NOT_VALUE.some((re) => re.test(v)) || v.length < 32 && PLACE.test(v)) return false;
  if (/^\d{4,}$/.test(v)) return sure && password && !GOES_ON.test(rest);
  return v.length >= 6 && /[a-z]/i.test(v) && /[\d!@#$%^&*?~]/.test(v) && !(NICK.test(v) && GOES_ON.test(rest));
}

function spoken(t) {
  const s = t.replace(/\*\*|`/g, '').replace(/\uff1a/g, ':');
  return [...s.matchAll(SPOKEN)].some((m) => {
    const at = m.index + m[0].length, line = s.slice(at, at + 300).split('\n', 1)[0];
    // 아이디/비밀번호: 계정/값
    const tail = /\/ ?$/.test(s.slice(Math.max(0, m.index - 2), m.index)) ? line.replace(/^[\w.@-]+ ?\/ ?/, '') : line;
    const [all, v] = FIRST_WORD.exec(tail) ?? [];
    return Boolean(v) && spokenValue(v.endsWith('...') ? v : v.replace(/[).,:;\]}]+$/, ''), tail.slice(all.length), { sure: Boolean(m[1]), password: PASSWORD.test(m[0]) });
  });
}

// 설명하는 글(prose)에서는 숫자와 영문이 섞인 값만. 굵은 글씨와 백틱은 떼고 봄
export function hasSecret(text, prose = false) {
  const t = prose ? text.replace(/\*\*|`/g, '').replace(/\uff1a/g, ':') : text;
  const value = (v) => literal(v) && (!prose || /\d/.test(v) && /[a-z]/i.test(v));
  if (TOKENS.some((re) => re.test(t)) || spoken(t)) return true;
  for (const [, asks, name, v] of t.matchAll(NAMED)) if (!asks && !ABOUT.test(name) && value(v)) return true;
  if ([...t.matchAll(CURL)].some((m) => value(m[1]))) return true;
  // --secret db-password 는 값이 아니라 저장해 둔 것의 이름
  return [...t.matchAll(OPTION)].some((m) => value(m[1]) && !(/^\s--?secret\s/i.test(m[0]) && OBJECT.test(m[1])));
}
