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

// 설명하는 글(prose)에서는 숫자와 영문이 섞인 값만
export function hasSecret(t, prose = false) {
  const value = (v) => literal(v) && (!prose || /\d/.test(v) && /[a-z]/i.test(v));
  if (TOKENS.some((re) => re.test(t))) return true;
  for (const [, asks, name, v] of t.matchAll(NAMED)) if (!asks && !ABOUT.test(name) && value(v)) return true;
  if ([...t.matchAll(CURL)].some((m) => value(m[1]))) return true;
  // --secret db-password 는 값이 아니라 저장해 둔 것의 이름
  return [...t.matchAll(OPTION)].some((m) => value(m[1]) && !(/^\s--?secret\s/i.test(m[0]) && OBJECT.test(m[1])));
}
