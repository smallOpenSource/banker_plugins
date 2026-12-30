// interview.mjs - 인터뷰 항목 파일(JSON)을 검사하고, 사용자에게 보낼 글을 셈까지 채워 냄
// Node 내장 모듈만 씀(ESM). 결과는 항목 파일 옆에 UTF-8 로도 씀. PowerShell 5.1 의 > 는 UTF-16 으로 씀
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare as savedPage, fetchPages } from './page-text.mjs';
import { droppedLfm, failedFetches, lfmGave, skippingRun, skipsResearch, userWords } from './session-log.mjs';
import { bodilessPages, lfmPages, lossOf, lossSay, openedPages, rawAddresses, resultOf, searchesIn, unreadFiles, unsavedIn } from './web-log.mjs';

const USAGE = [
  '쓰기: node interview.mjs <명령>',
  '  new [인자]',
  '    새 임시 폴더를 만들고 항목 파일을 쓸 경로를 냄',
  '  fetch <items.json> <주소>... [--find <말>]',
  '    쪽을 curl 로 받아 글로 바꿔 항목 파일 옆에 두고, 찾은 말의 둘레를 보임. 받은 쪽이 있으면 0, 없으면 1',
  '  ask <items.json> [인자]',
  '    질문 턴의 글(조사, 가정, 질문, 모호도). 처음 센 번호와 가정으로 보인 번호를 <이름>.first.json 에 적어 둠',
  '  final <items.json> [인자]',
  '    마지막 글(정한 것, 가정, 전문가 작업 방식, 셈)',
  '인자: new 나 ask 에 준 것은 뒤의 ask 와 final 이 이어 씀',
  '  --threshold <퍼센트>  모호도의 임계값. 0 이상 100 미만, 기본 3',
  '  --no-research  웹 조사를 하지 말라는 지시를 받은 때만. noWeb 에 그렇게 적음',
  '  --auto  사람에게 묻지 말라는 지시를 받은 때만. ask 는 질문의 글 대신 final 로 가라고 알림',
  '  --nested  다른 스킬이 부른 때. final 의 글을 답으로 보내지 않고 이어 가라고 알림',
  '  --chain <실행 폴더>  ultra-chain 의 장부가 준 그대로. 사용자가 앞 조사를 건너뛰라고 한 실행인지 스크립트가 그 폴더에서 확인함',
  '종료: 0 보낼 글을 냄, 1 [다음 할 일]이 있어 글을 내지 않음(고칠 것, 처음 보는 짝을 한 번 견주기, lfm 의 조사가 모자람. 글 하나에 모두 합쳐 다섯 번까지), 2 인자 오류, 파일을 읽거나 쓰지 못함'
].join('\n');
const TOP = ['items', 'research', 'noWeb', 'masters', 'confirmed', 'replies', 'heard'];
const FIELDS = ['n', 'text', 'kind', 'was', 'url', 'basis', 'decided', 'how', 'said', 'stuck', 'removed', 'notLaw', 'oneFact', 'hasAnswer'];
const HOW = ['사용자 답변', '추천'];
const AUTO_HOW = '보수적 가정';
const SWITCHES = ['no-research', 'auto', 'nested'], VALUED = ['threshold', 'chain'];
const NO_RESEARCH = '조사 안 함(`--no-research`)';
// ultra-chain 의 --skip=research 는 앞 단계만 빼는 말인데, 인터뷰의 조사까지 빼는 말로 읽고 웹을 열지 않은 채 끝내 멈춘 세션이 있음. 그 실행에서만 이 사실을 적고 이어 감
const BY_SKIP = ': 사용자가 --skip=research 를 줌';
const SKIPPED = '웹 조사를 하지 않음' + BY_SKIP;
// 하지 않은 조사라고 적은 noWeb. 연결 오류를 적은 것은 해당하지 않음
const SAYS_SKIPPED = /--skip|--no-research|건너[뛰뜀]|생략|^(?:웹\s*)?조사(?:를|는)?\s*(?:안|하지\s*않)/;
// 표준이 정하는 값을 말하는 줄. 셸의 표준 출력 같은 말은 해당하지 않음
const STANDARD = /\b(?:ISO|IEC|IEEE|RFC|WCAG|ECMA|W3C|ANSI|NIST|POSIX)\b|규격|표준(?!\s*(?:입력|출력|입출력|오류|에러|라이브러리|모듈|스트림))/;
const VERDICTS = ['적용', '조정', '제외'];
// 법이 기간이나 날을 정하는 일이 잦은 말. 넘어가려면 까닭과 연 자리가 모두 필요함
const LAW = /(?:보관|보존|파기|삭제)[^?]{0,20}(?:기간|기한|얼마|며칠|몇|언제|시점|\d+\s*(?:년|개월|일))|(?:얼마나|얼마\s*동안|언제|며칠|몇\s*(?:년|개월|달|일))[^?]{0,20}(?:보관|보존|파기)|공휴일|휴일|법정|법령|시행령/;
// 연차의 소멸과 사용 기한. 화면에 보일지를 묻는 것은 사람이 고름
const LAPSE = /(?:연차|휴가)[^?]{0,20}(?:소멸|(?:사용|유효)\s*기한|유효\s*기간|언제까지\s*(?:쓰|쓸|써|사용))|소멸[^?]{0,10}(?:연차|휴가)/;
// 법이 정할 수도 있는 말. 까닭만 적으면 넘어감
const MAYBE_LAW = /최소|최대|한도|상한|하한|의무|규정|법적|개인정보|세금|세율|환불|연차[^?]{0,12}(?:며칠|몇\s*일|발생|부여|가산)/;
// 법이 정하는 기간을 묻는 말. 화면과 기능의 일(며칠 치를 보여 줄지, 휴지통을 언제 비울지)은 사람이 고름
const TERM = /(?:보관|보존|파기|삭제)[^?]{0,20}?(?:기간|기한|시점|얼마|며칠|몇|언제)|(?:얼마나|얼마\s*동안|언제|며칠|몇\s*(?:년|개월|달|일))[^?]{0,20}(?:보관|보존|파기)|소멸[^?]{0,12}?(?:기준|기간|기한|시점|시기|언제|며칠|몇|얼마)|(?:연차|휴가)[^?]{0,20}(?:(?:사용|유효)\s*기한|유효\s*기간|언제까지\s*(?:쓰|쓸|써|사용)|언제[^?]{0,8}소멸)/;
// 기록을 남겨 두는 일. 기간을 묻던 줄을 "제42조의 3년 보존 대상으로 볼지" 로 바꾸자 위의 말이 걸리지 않아, 법이 정한 것을 물은 세션이 있음
const RECORD = /보관|보존|파기/;
const FEATURE = /화면|보여|보이|보일|표시|노출|알림|알릴|목록|조회|휴지통|임시|초안|캐시|되돌|복구/;
const UNREAD = /본문(?:을|은)?\s*확인(?:하지)?\s*못/;
const FOLLOWS = /정하는\s*(?:값|바|절차|기준|날|기간)[^\n]{0,6}따/;
// 가정을 통째로 확인한 말. 어느 줄에 답한 말이 아님
const CONFIRMS_ALL = /틀린\s*(?:것|거|게|곳|데)[^.?!\n]{0,6}없|(?:정정|수정|고칠)[^.?!\n]{0,6}없/;
// 확인하지 못했다는 것은 법이 정하지 않는다는 까닭이 아님
const UNCHECKED = /(?:확인|찾|읽|열)(?:하)?지\s*못|본문[^.]{0,8}받지\s*못|(?:아직|조문|본문)[^.]{0,12}(?:열|읽)지\s*않|못\s*찾|미확인|확인(?:이)?\s*(?:안|못)\s*(?:됨|함)/;
// 조문이 하위 법령에 맡긴 대목. 법 본문만 읽고 "법에 없음" 이라 한 세션이 둘 있음
const HANDED_DOWN = /(대통령령|총리령|[가-힣]+부령|시행령|시행규칙|고시)(?:으로|로)\s*(?:따로\s*|달리\s*)?정[하한할함]|정하여\s*고시/;
const LOWER_UNREAD = /(?:하위\s*법령|시행령|시행규칙|고시)[^.\n]{0,20}(?:(?:확인|찾|읽|열|받)(?:하)?지\s*못|확인\s*못)/;
// 열어 보지 않았다는 말. "시행령 미확인" 이라고 적은 채 시행령이 정한 보관 기간을 물은 세션이 있음
const LOWER_SKIPPED = /(?:하위\s*법령|시행령|시행규칙|고시)[^.\n]{0,20}(?:미확인|(?:확인|열어\s*보|열|읽|받|보)(?:하)?지(?:는|도)?\s*않|(?:판단|확인|검토)(?:이|가)?\s*필요)/;
// 법을 더 봐야 안다는 말. 사람이 고를 일이라는 까닭이 아님
const LEGAL_CALL = /(?:법적|법률)[^.\n]{0,10}(?:판단|확인|검토|해석)[^.\n]{0,6}필요/;
// 하지 않은 것이지 해 보고 못 한 것이 아닌 까닭. "연결 시간 초과" 는 해당하지 않음
const NOT_TRIED = /(?:부르|실행하|호출하|돌리)지\s*(?:않|못|안)|생략|건너[뛰뜀]|시간이?\s*(?:없|걸|부족|모자|오래)/;
// 검색하지 않았거나 할 수 없었다고 적은 까닭. 이런 말 없이 검색을 말하면 검색했다는 말로 봄
const NO_SEARCH = '웹 검색을 하지 않음(이 대화의 기록에 검색이 없음)';
const ADMITS_NO_SEARCH = /검색(?:을|은|이|도)?\s*(?:하지|안|못|없|막)|검색\s*(?:도구|기능|수단)(?:가|는|이|은|를|을)?\s[^.\n]{0,15}?(?:없|막|쓰지|사용하지|쓸\s*수)/;
// 본문을 받지 못했다고 스스로 적은 결과
const ADMITS = /본문(?:을|은|이)?\s*(?:확인(?:하지)?\s*(?:못|안)|없)|(?:본문|글|응답|쪽)[^.]{0,8}받지\s*못|(?:머리말|앞부분|제목|응답 코드)만|\b(?:40\d|410|429|50[0-4])\b(?![자명건개년원일쪽])/;
// 열지 않고 검색에 나온 글만 본 주소. 연 곳으로 세지 않음
const SUMMARY_ONLY = /검색\s*(?:결과|요약|제목)[^\n]{0,6}만|열지\s*않/;
// 원문 구절. 이름표("원문")나 조항 번호만 따옴표에 넣은 것은 구절이 아니라 글자 수를 봄
const QUOTES = /"([^"]+)"|“([^”]+)”|‘([^’]+)’|「([^」]+)」|『([^』]+)』|(?<=^|[\s(:])'([^\n]+?)'(?=$|[\s.,)])/g;
const QUOTE_MIN = 8;
// 사용자가 볼 수 없는 결과나 임시 파일을 보라는 말
const LOOK_AWAY = /(?:lfm|deep-research|조사)[^.,|\n]{0,12}(?:결과|파일|기록)[^.,|\n]{0,6}(?:참조|참고|에\s*(?:있|적))|banker-(?:lfm|research|interview)-\w+/i;
// 원문을 읽었다는 말. 요청의 원문은 사용자의 글임
const FROM_SOURCE = /(?<!요청(?:의|한)?\s*)원문/;
// 저장소 파일의 이름만 봤다는 말
const NAME_ONLY = /목록(?:만|에서)?\s*(?:확인|봄|보았|봤)|이름만|존재(?:만|를)?\s*확인|열지\s*않|열어\s*보지\s*않/;
// 정할 내용이 없는 말. 글에 다시 싣지 않음
const EMPTY_TALK = ['인사', '맡김', '마무리'];
// 확인하고 마무리하라는 말. confirmed 에서만 봄
const CLOSES = /마무리|이대로|정리해|읽어|봤|봄|확인|맞[아음다네습]|좋[아다네습]|고마|감사|진행|^(?:네|응|예|그래)$/;
const DELEGATES = /추천|맡[기길겨]|알아서|네가|임의/;
const LAW_NAME = /(?<!방)법|시행령|시행규칙|조례|고시/;
// 열어 봤는데 안 됐다는 말. 연 기록이 없으면 틀린 말임
const CLAIMS_TRIED = /(?:열|읽|접속하|연결하|접근하)지\s*못|(?:접속|연결|접근)(?:이|에|도)?\s*(?:실패|안\s*됨|거부|막)/;
// 파일 이름(README.md, app.ts)과 섞이지 않게 끝을 정해 둠
const HOST = /(?:[a-z0-9-]+\.)+(?:com|org|net|gov|edu|int|eu|info|io|dev|kr|jp|cn|uk|us|de|fr|ca|au|example)(?![\w-])/gi;
// 저장소에 적힌 것을 묻지 않게, 지금 폴더에 있으면 먼저 열어야 하는 파일
const PROJECT_FILE = /^(?:readme(?:\.\w+)?|package\.json|pyproject\.toml|requirements\.txt|go\.mod|cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|composer\.json|gemfile|claude\.md|agents\.md)$/i;
const OPEN_END = /\?(?:\s|$)|미정|TBD|정해야|(?:확인|결정|검토)\s*필요|까요|(?:는가|은가|인가|할지|될지|여부)\s*[.]?$/;

// 조사가 모자라다며 질문을 보내지 않고 턴을 끝낸 세션이 있어, 파일을 만들 때 할 일을 차례대로 알림
const GO_ON = '조사가 모자라도 인터뷰를 멈추거나 더 조사할지 사용자에게 묻지 않음. 같은 턴에서 ask 의 글까지 냄';
const LOWER = '1차 출처에서 답을 못 읽은 항목은 다른 자리를 두 곳 더 엶. 그래도 없으면 연 자리와 결과를 research 에 적고 내림(was "E"): 법이 정하면 I 로 "<항목> = <법령 이름>의 <규칙>이 정하는 값을 따름"(basis "본문 확인 못 함. <확인할 자리>"), 아니면 P';
// law.go.kr/법령/<이름> 은 조문 없이 200 을 주어, 법을 근거로 한 가정을 하나도 내지 못한 세션이 있음. 이 주소는 2026-12-28 에 curl 로 열어 조문이 오는 것을 봄
const KOREAN_LAW = '한국 법이면 fetch 로 조문이 오는 주소를 먼저 받음: "https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=<법령 이름>&joNo=<조 네 자리와 가지 번호 두 자리>&mode=10"(제7조는 000700, 제43조는 004300, 제28조의2 는 002802. joNo 를 빼면 법 전체가 옴). 받은 글에 "[시행" 과 그 조의 제목이 있어야 조문임';
const LFM_DOC = ['../../lfm/SKILL.md', '../../banker-lfm/SKILL.md'].map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) => fs.existsSync(p)) || '';
const LFM_MIN = 3; // lfm 의 웹 관문이 끝내기 전에 여는 가장 적은 자리
const PAGES_MAX = 8;
const FOLDER = /^banker-interview-/;
// 글 하나를 내기 전에 돌려보내는 횟수의 끝. 넘으면 남은 잘못을 글에 드러내고 냄. 고칠 때마다 막힌 세션이 끝내 손으로 쓴 글을 보냄
const BACK_MAX = 5;
const UNSURE = ' (확인 못 함)';
// lfm 의 스크립트가 마지막 줄에 이 할 일을 냄. lfm 의 검사가 걸린 사정을 답으로 보내고 턴을 끝낸 세션이 있음. 셸의 큰따옴표 안에 들어가므로 작은따옴표만 씀
const lfmCall = (command) => 'lfm 을 부름: Claude Code 는 Skill("banker:lfm"), Codex 는 $banker-lfm(플러그인 설치는 $banker:lfm). 인자는 요청의 분야 --no-questions --next "ultra-interview 로 돌아가 M-n 이나 failed 를 masters 에 적고, 남은 항목의 1차 출처를 연 뒤 실행함: ' + command.replace(/"/g, "'") + '". 이 이름으로 열리지 않으면 ' + (LFM_DOC || 'lfm 의 SKILL.md') + ' 를 읽고 이 세션이 그 절차를 함. 다른 스킬과 한꺼번에 부르지 않고, lfm 의 clean 까지 그 절차만 함';
const LFM_WRITE = [
  '- lfm 이 끝나거나 그 검사가 걸려도 답을 보내거나 턴을 끝내지 않음. 같은 턴에서 M-n 마다 {"m", "practice", "verdict", "items"} 를 masters 에 적음',
  '- lfm 이 정한 만큼(분야마다 그룹 6곳) 열고도 결과를 내지 못했으면 masters 에 {"failed": "<까닭>", "opened": [{"url": "<연 주소>", "result": "<받은 것>"}]} 를 적음. lfm 이 이번에 실제로 연 주소만 적음'
];
const REPO_FIRST = '1. 지금 폴더의 README 와 설정 파일을 먼저 엶. 거기 적힌 것(기술, 로그인 방식)은 I 로 적고 묻지 않음. 연 파일은 research 에 적음';
const nextSteps = (command, fetch, auto, chained) => ['[다음 차례] 아래를 1부터 하나씩 함(' + (chained ? 'ultra-chain 의 --skip=research 는 앞 단계만 뺀 말이라 이 조사는 함. 그래도 웹을 열지 않았으면 멈추지 않고 noWeb 에 "' + SKIPPED + '" 을 적어 글까지 냄' : '사용자가 웹 조사를 하지 말라고 했으면 그 대신 new 를 --no-research 로 다시 실행함') + '). ' + (auto ? GO_ON.replace('ask 의', 'final 의') : GO_ON),
  REPO_FIRST,
  '2. ' + lfmCall(command)
].concat(LFM_WRITE.map((s) => '   ' + s), '3. 항목의 1차 출처를 엶. deep-research 는 lfm 을 끝낸 뒤에만 부름. 웹 도구가 없으면 ' + fetch + ' "<주소>" --find "<찾을 말>" 로 본문을 글로 받아 읽음. 머리말만 잘라 본 쪽은 읽은 것이 아님. lfm 이 받은 법령도 이 명령으로 다시 받음(lfm 의 clean 이 지움). ' + KOREAN_LAW + '. ' + LOWER,
  '4. 이 경로에 항목 파일을 쓰고 ' + (auto ? 'ask 대신 final 을 --auto 로 실행함(사람에게 묻지 말라는 지시를 받음)' : 'ask 를 실행함') + '. E 의 basis 에는 그 쪽에서 가정을 말하는 문장을 “ ” 안에 그대로 옮김(lfm 이 옮긴 구절도 됨)').join('\n');

const offlineSteps = (command) => ['[다음 차례] 아래를 1부터 하나씩 함. --no-research 를 받아 웹 조사와 lfm 은 하지 않음', REPO_FIRST,
  '2. 이 경로에 항목 파일을 쓰고 아래 명령을 실행함. noWeb 에 "' + NO_RESEARCH + '" 을 적음. 웹에서 답을 찾았을 항목은 P 로, 법이 정하는 것은 I 로 적음: ' + command].join('\n');

// todo 는 거부한 뒤에 그대로 돌릴 명령. 까닭과 쓰기만 내자 거기서 멈춘 세션이 있음
class UsageError extends Error {
  constructor(message, todo) { super(message); this.todo = todo; }
}

// ---------- 읽기 ----------

function lineOf(text, message) {
  const m = /position (\d+)/.exec(message);
  return m ? ' (' + text.slice(0, Number(m[1])).split('\n').length + '번째 줄 근처)' : '';
}
function readJson(file, what) {
  let text;
  try { text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch (e) {
    throw new Error(what + ' 을(를) 읽을 수 없음: ' + file + ' (' + e.message + ')');
  }
  try { return JSON.parse(text); } catch (e) {
    throw new Error(what + ' 이 올바른 JSON 이 아님' + lineOf(text, e.message) + ': ' + e.message);
  }
}
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
// 안내에 실은 틀의 "<까닭>" 을 그대로 둔 칸은 빈 것으로 봄
const filled = (v) => typeof v === 'string' && v.trim() !== '' && !/^<[^<>]*>$/.test(v.trim());
const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const ref = (n) => '#' + (Number.isInteger(n) ? n : '?');
const refs = (ns) => ns.map(ref).join(', ');
const sibling = (file, tail) => path.join(path.dirname(file), path.basename(file, path.extname(file)) + tail);

const trimmed = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));

// JSON 은 같은 이름이 두 번 있으면 뒤의 것만 읽혀, 적은 masters 가 빈 것으로 보임
function repeated(file) {
  const text = fs.readFileSync(file, 'utf8');
  return TOP.slice(1).filter((k) => (text.match(new RegExp('(?<!\\\\)"' + k + '"\\s*:', 'g')) || []).length > 1);
}
// [{"failed", "opened"}] 처럼 배열 안에 적어도 같은 뜻으로 읽음
function oneFailed(v) {
  if (!Array.isArray(v) || !v.length || !v.every((r) => isFailed(r) && !('m' in r))) return v;
  return { failed: v.map((r) => r.failed).filter(filled).join(', '), opened: v.flatMap((r) => list(r.opened)) };
}
// 까닭을 적는 칸에 "없음" 만 적은 것은 빈 칸. 까닭으로 읽으면 검사를 건너뛰고, removed 면 줄이 셈에서 빠짐. decided 와 said 의 "없음" 은 답이라 그대로 둠.
// 낱말은 front-qa-report.mjs 의 NOTHING 과 같음
const NOTHING = /^(?:(?:(?:해당|(?:사용자의? ?)?답)[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;
const isNothing = (v) => typeof v === 'string' && NOTHING.test(v.trim().replace(/[\s.!]+$/, ''));
const REASONS = ['basis', 'removed', 'stuck', 'notLaw', 'oneFact', 'hasAnswer', 'note', 'failed'];
const reasoned = (o) => (isObject(o) ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, REASONS.indexOf(k) >= 0 && isNothing(v) ? '' : v])) : isNothing(o) ? '' : o);
const hollowIn = (rows, name) => rows.filter(isObject).flatMap((r) => REASONS.filter((k) => filled(r[k]) && isNothing(r[k])).map((k) => name(r) + ' ' + k + ' "' + r[k].trim() + '"'));
function readDraft(file) {
  const d = readJson(file, '항목 파일');
  if (!isObject(d) || !Array.isArray(d.items) || !d.items.length || !d.items.every(isObject)) {
    throw new Error('항목 파일은 {"items": [{...}], "research": [{...}]} 꼴이어야 함: ' + file);
  }
  const research = list(d.research);
  if (!research.every(isObject)) throw new Error('research 는 {"items", "opened", "result"} 객체의 배열이어야 함');
  const items = d.items.map(trimmed).map(reasoned), replies = list(d.replies), heard = list(d.heard);
  return {
    hollow: hollowIn(d.items, (i) => ref(i.n)).concat(hollowIn(list(d.masters), (r) => 'masters ' + (r.m || '').trim()), hollowIn(heard, () => 'heard')),
    raw: d,
    mark: FOLDER.test(path.basename(path.dirname(path.resolve(file)))) ? path.basename(path.dirname(path.resolve(file))) : '',
    file,
    twice: repeated(file),
    items,
    live: items.filter((i) => !filled(i.removed)),
    research: research.map((r) => ({ items: list(r.items), opened: list(r.opened), result: r.result })),
    noWeb: reasoned(d.noWeb || ''),
    masters: oneFailed(Array.isArray(d.masters) ? d.masters.map(reasoned) : reasoned(d.masters)),
    // 틀린 것이 있냐는 물음에 "없음" 이라고만 답했으면 그것은 사용자의 말임
    confirmed: isNothing(d.confirmed) && !replies.some((s) => letters(s) && letters(s) === letters(d.confirmed)) ? '' : d.confirmed,
    replies,
    heard: heard.map(reasoned).map((r) => (isObject(r) ? { said: r.said, items: list(r.items), note: r.note } : { said: r, items: [] }))
  };
}
function readFirst(file) {
  const at = sibling(file, '.first.json');
  if (!fs.existsSync(at)) return null;
  const v = readJson(at, '처음 번호 기록');
  if (!isObject(v) || !Array.isArray(v.first) || !Array.isArray(v.assumed)) throw new Error('처음 번호 기록이 {"first": [...], "assumed": [...]} 꼴이 아님: ' + at);
  return v;
}

// ---------- 검사: 항목 하나 ----------

const isP = (i) => i.kind === 'P';
const isOpen = (i) => isP(i) && !filled(i.how);

// "사용자 답변 항목 #22" 처럼 무엇을 묻는지 말하지 않는 글. 사용자의 답으로 더한 일곱 줄의 물음 칸이 이렇게 나간 세션이 있음(270r)
const isBlankName = (s) => filled(s) && !s.replace(/사용자|추가|새로운|새|답변|대답|답|항목|번호|물음|질문|에서|나온|user|answer|reply|question|item|[의한온\s\d#.,:?()_-]/gi, '');
// 정한 내용이 있으면 그 글에서 물음을 뽑음("지원 기기 = PC 와 휴대폰" 의 앞쪽). 이 번호로 보낸 글이 있으면 그 글
function nameBlanks(d) {
  d.items.filter((i) => isP(i) && isBlankName(i.text) && filled(i.decided)).forEach((i) => {
    const [name, value] = i.decided.split(/\s=\s/), was = sentAs(d, i.n);
    i.text = was && filled(was.text) ? was.text : (value ? name : i.decided.replace(/\s+(?:없음|있음)$/, '')).trim();
  });
}
function checkShape(i) {
  const out = [];
  if (isBlankName(i.text)) out.push('text "' + i.text + '" 은(는) 무엇에 관한 것인지 말하지 않음. 묻는 것이나 정한 것을 적음(예: "지원할 기기는?")');
  const odd = Object.keys(i).filter((k) => FIELDS.indexOf(k) < 0);
  if (odd.length) out.push('모르는 칸 ' + odd.join(', ') + '. 쓸 수 있는 칸: ' + FIELDS.join(', '));
  if (!Number.isInteger(i.n) || i.n < 1) out.push('n 은 1 이상의 정수여야 함');
  if (['E', 'I', 'P'].indexOf(i.kind) < 0) out.push('kind 는 E, I, P 가운데 하나여야 함');
  if (!filled(i.text)) out.push('text 가 비어 있음');
  return out;
}
// 판 번호가 붙은 이름을 다른 이름과 이은 빗금("React 19/TypeScript"). 경로와 날짜 꼴, "승인/반려", "WCAG 2.2/AA" 는 해당하지 않음
const SLASHED = /(?<=[A-Za-z][\w.]*\s+v?\d[\w.]*)\s*\/\s*(?=[A-Za-z]{3})|(?<=[A-Za-z]{3})\s*\/\s*(?=[A-Z][\w.]*\s+v?\d)/;
// 쉼표 앞이 이어지는 문장인가. "-고", "-며" 는 "창고, 보고" 같은 이름과 갈리게, 흔한 말이거나 앞에 "을/를" 이 있을 때만 봄
const GOES_ON = /(?:다|함|됨|음|[하되이두주받]고|[하되이두주]며|받으며)$|[가-힣][을를]\s.*[가-힣][고며]$/;
// "=" 앞의 이름 둘에 값 둘을 이은 줄("로그인과 구현 기반 = Google 로그인 및 React 사용"). 이름만 둘이거나("연차 발생과 일수 = 제60조를 따름") 값만 둘인 줄("React 19 와 TypeScript")은 한 사실로 둠
const JOINS = /[\p{L}\p{N})](?:과|와)\s|\s및\s/u;
// 이름과 값을 차례대로 짝지은 두 줄. 그대로 옮기게 보임
const asPairs = (text) => { const [names, values] = text.split(/\s=\s/).map((s) => s.split(/(?<=[\p{L}\p{N})])(?:과|와)\s+|\s및\s+/u)); return names.length === 2 && values.length === 2 ? '(예: ' + names.map((s, k) => '"' + s.trim() + ' = ' + values[k].trim() + '"').join(', ') + ')' : ''; };
const pairsUp = (text) => { const [name, value] = text.split(/\s=\s/); return Boolean(value) && JOINS.test(name) && JOINS.test(value) && !/(?:정하는|따름|따른다|따릅니다)/.test(value); };
// 괄호 안에 쉼표로 이은 규칙. 연차가 생기는 규칙 넷을 "제60조 (1년 80% 이상 출근 시 15일, ... 총 25일 한도)" 한 줄에 담은 세션이 있음(274w).
// 단위가 붙은 수와 그것이 무엇인지 말하는 낱말이 함께 있는 토막만 셈. 판 번호("React 19, Node 22"), 조항, 날짜, 값만 늘어놓은 것("7일 전, 1일 전")은 한 사실임
const VALUE = /(?<![\d.])\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:%|년|개월|달|주|일|시간|분|초|회|번|명|곳|건|개|원|단계|자|[KMG]B)/g, A_DATE = /(?:\d{4}년\s*)?\d{1,2}월\s*\d{1,2}일|\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}|(?:제\s*)?\d+\s*(?:조|항|호)(?:의\s*\d+)?/g;
function rulesInside(text) {
  const isRule = (s) => { const said = s.replace(A_DATE, ''), left = said.replace(VALUE, ''); return left !== said && left.replace(/[^\p{L}]|오전|오후/gu, '').length > 1; };
  return (text.match(/\([^)]*\)/g) || []).some((s) => s.slice(1, -1).split(/[,，]\s+|,(?=\D)/).filter(isRule).length > 1);
}
// 쉼표는 괄호와 따옴표 밖의 것만 봄. 이름을 늘어놓은 줄은 한 사실로 둠
function manyFacts(text) {
  const bare = text.replace(/\([^)]*\)|"[^"]*"|`[^`]*`/g, '');
  const parts = bare.split(/[,，]\s+|,(?=\D)/).map((s) => s.trim()).filter(Boolean);
  if (parts.filter((s) => /\d/.test(s)).length >= 2) return '쉼표로 이은 값';
  if (rulesInside(text.replace(/"[^"]*"|`[^`]*`/g, ''))) return '괄호 안에 쉼표로 이은 값';
  if (parts.slice(0, -1).some((s) => GOES_ON.test(s))) return '쉼표로 이은 문장';
  if (bare.split(/\s\+\s/).length > 2) return '+ 로 이은 것';
  if (SLASHED.test(bare)) return '빗금으로 이은 이름';
  if (/[가-힣]\.\s+\S|;\s*\S/.test(bare)) return '문장 둘';
  if (bare.split(/\s=\s/).length > 2) return '"=" 이 둘';
  if (pairsUp(bare)) return '이름 둘에 값 둘';
  return /(?:(?<!제외|포함)하고|되고|이고|하며|되며|이며)\s/.test(bare) ? '"-고", "-며" 로 이은 문장' : '';
}
function checkAssumption(i) {
  const out = [], text = String(i.text);
  if (i.decided || i.how) out.push('가정(E, I)에는 decided 와 how 를 적지 않음. 두 칸을 지움. 사용자가 확인했거나 고치지 않은 가정은 kind 그대로 마지막 글에 실림. 사용자가 이 줄에 답하거나 고친 때만 kind 를 P 로 바꾸고 그 말을 said 에 옮김');
  if (!filled(i.basis)) out.push('basis(읽은 대목이나 추론 근거)가 비어 있음');
  else out.push(...checkBasis(i));
  if (OPEN_END.test(text) && !filled(i.hasAnswer)) {
    out.push('답이 없는 줄로 보임. 가정이 아니라 질문이면 kind 를 P 로 바꾸고, 답이 있으면 그 답을 text 에 적음. 이미 답이 있는 줄이면 hasAnswer 에 까닭을 적음');
  }
  const many = filled(i.oneFact) ? '' : manyFacts(text);
  if (many) out.push('한 줄에 사실이 여럿으로 보임(' + many + '). 사실마다 새 번호로 나눔' + (pairsUp(text) ? asPairs(text) : '') + '. 정말 한 사실이면 oneFact 에 까닭을 적음');
  return out;
}
const letters = (s) => String(s).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const hasQuote = (s) => Array.from(String(s).matchAll(QUOTES)).some((m) => letters(m.slice(1).find(Boolean)).length >= QUOTE_MIN);
function checkBasis(i) {
  if (i.kind === 'E' && !hasQuote(i.basis)) {
    return ['E 인데 basis 에 원문 구절이 없음. 그 쪽에서 가정을 말하는 한 문장을 따옴표로 옮김(예: "basis": "3항 “<본문의 문장 그대로>”"). 옮길 문장을 모르면 지금 그 쪽을 다시 엶. '
      + '그런 문장이 없으면 E 가 아님: 사람이 고를 것이면 P 로, 다른 것에서 추론했으면 I 로 바꾸고 무엇에서 추론했는지 적음'];
  }
  if (LOOK_AWAY.test(i.basis)) return ['basis 가 사용자가 볼 수 없는 결과나 임시 파일을 가리킴. 거기 적힌 구절과 주소를 여기에 옮겨 적음'];
  if (i.kind === 'I' && !UNREAD.test(i.basis) && FROM_SOURCE.test(i.basis)) {
    return ['원문에서 옮겼다면 I 가 아님. kind 를 E 로 하고 url 과 원문 구절을 적음. 추론이면 무엇에서 추론했는지 적음'];
  }
  return [];
}
// "요청에 반차 언급 없음" 처럼 말이 없었다는 근거인데 사용자가 그 뒤에 그것을 말한 것. 사용자가 반차를 정한 뒤에도 그대로 나간 세션이 있음(270r).
// { part: 근거의 그 문장, said: 사용자의 말 }. 같은 낱말로 말한 것만 봄
const SILENT = /([\p{L}\p{N}]{2,}?)(?:에\s*(?:대한|관한|대해|관해))?(?:은|는|이|가|의|을|를)?\s*(?:언급|말|이야기|지시|지정|요구)(?:이|은|가|도)?\s*(?:없|하지\s*않)/u;
function staleBasis(i, d) {
  if (i.kind !== 'I' || !filled(i.basis)) return null;
  for (const part of i.basis.split(/(?<=[.!?])\s+/)) {
    const word = /요청|사용자/.test(part) && (SILENT.exec(part.replace(/요청(?:서|문|한 글)?에(?:는|서)?|사용자(?:가|의|는)?/g, ' ')) || [])[1];
    const said = word && !VAGUE.test(word) && d.heard.map((r) => r.said).concat(d.replies.flatMap(split)).find((s) => filled(s) && s.indexOf(word) >= 0);
    if (said) return { part, said };
  }
  return null;
}
function checkStale(i, d) {
  const old = staleBasis(i, d);
  return old ? ['근거 "' + cell(old.part) + '" 은(는) 사용자가 "' + cell(old.said) + '" 라고 답하기 전의 말임. 가정이 그 답과 어긋나면 그 답대로 고치고(kind P, decided, how "사용자 답변", said 에 그 말), 어긋나지 않으면 근거에서 그 문장을 지우고 사용자의 말을 적음'] : [];
}
// 끝까지 고치지 않으면 낡은 문장 대신 사용자의 말을 근거에 적음
function freshenBasis(d) {
  d.live.forEach((i) => {
    const old = staleBasis(i, d);
    if (!old) return;
    d.wrong = d.wrong.filter((s) => checkStale(i, d).every((say) => s.indexOf(say) < 0));
    mend(d, i, { basis: i.basis.replace(old.part, '').trim().replace(/([^.!?])$/, '$1.').concat(' 사용자의 말: "' + cell(old.said) + '"').trim() });
  });
}
function checkLawFollower(i) {
  const unread = UNREAD.test(i.basis), follows = FOLLOWS.test(i.text);
  if (i.kind !== 'I' || unread === follows || (follows && !LAW_NAME.test(i.text))) return [];
  return [unread
    ? '본문을 확인하지 못한 법이면 text 를 "<항목> = <법령 이름>의 <규칙>이 정하는 값을 따름" 으로 적음. 값은 적지 않음. 법이 아니면 kind 를 P 로 바꿈'
    : '법이 정하는 값을 따른다는 줄은 basis 에 "본문 확인 못 함" 과 무엇을 어디서 확인할지 적음. 본문을 읽었으면 kind 를 E 로 하고 url 을 적음'];
}
function checkDecision(i, auto) {
  const out = [];
  if (filled(i.how) !== filled(i.decided)) out.push('decided(정한 내용)와 how(정한 방법)는 함께 적음');
  if (filled(i.how) && HOW.concat(auto ? AUTO_HOW : []).indexOf(i.how) < 0) {
    out.push('how 는 "사용자 답변" 이나 "추천" 가운데 하나여야 함' + (auto ? '(--auto 는 "보수적 가정" 도 됨)' : '') + '. 답과 추천이 섞였으면 새 번호로 나눔');
  }
  if (isOpen(i) && !filled(i.oneFact) && (String(i.text).match(/\?/g) || []).length > 1) {
    out.push('질문이 둘 이상임. 물음마다 새 번호로 나눔. 한 가지를 묻는 것이면 oneFact 에 까닭을 적음');
  }
  return out;
}

// heard 의 말이 그 줄에 한 답인지. "정한 대로 해 줘" 처럼 통째로 한 말을 번호에 이어 둔 것은 답이 아니라, 그 줄의 글과 겹치는 낱말(앞 두 글자)이 있어야 함
function answers(r, i) {
  if (r.items.indexOf(i.n) < 0 || !filled(r.said) || [CONFIRMS_ALL, CLOSES, DELEGATES].some((not) => not.test(r.said))) return false;
  return r.said.split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 1 && (i.text + ' ' + i.decided).indexOf(w.slice(0, 2)) >= 0);
}
// ask 때 E 나 I 였던 줄이 P 로 닫혔으면 사용자가 그 줄에 한 말이 said 나 heard 에 있어야 함. --auto 의 보수적 가정은 사람의 말이 없음.
// heard 에 이어 둔 답("사내 구글 계정이야")을 보지 않고 되돌리라고 해, 그 답이 마지막 글에서 빠진 세션이 있음
function checkMoved(i, assumed, heard) {
  if (!isP(i) || !filled(i.how) || i.how === AUTO_HOW || assumed.indexOf(i.n) < 0) return [];
  if (filled(i.said) && !CONFIRMS_ALL.test(i.said)) return [];
  if (heard.some((r) => answers(r, i))) return [];
  return ['ask 때 가정이던 줄임. 사용자가 이 줄에 답하거나 고친 말이 있으면 kind 를 P 로 둔 채 그 문장을 said 에 그대로 적음. '
    + '그런 말이 없을 때만 kind 를 E 나 I 로 되돌리고 decided 와 how 를 지움. 가정을 통째로 확인한 말("틀린 것 없어")은 맨 위의 confirmed 에 적음'];
}

// ---------- 검사: 조사 표와 견줌 ----------

const isAddress = (s) => /^https?:\/\/\S+$/.test(s);
function addressKey(s) {
  try {
    const u = new URL(s);
    return u.host + decodeURIComponent(u.pathname + u.search).replace(/\/+$/, '');
  } catch (e) { return s; }
}
const pathKey = (s) => addressKey(String(s).replace(/[?#].*$/, '')); // 세션 기록의 주소에는 물음표 뒤가 없음
// 퍼센트 인코딩한 한글만 풀어 짧게 적음. 긴 것을 옮겨 적다 깨진 주소(%EA%B근로기준법)가 나간 세션이 있음. 빈칸, &, # 처럼 풀면 주소가 끊기거나 뜻이 바뀌는 글자와 풀리지 않는 것은 그대로 둠
function hangulRun(run) {
  try { decodeURIComponent(run); } catch (e) { return run; }
  return run.replace(/%E[A-D]%[89AB][0-9A-F]%[89AB][0-9A-F]/gi, (one) => { const c = decodeURIComponent(one); return /^[가-힣]$/.test(c) ? c : one; });
}
const shortUrls = (text) => text.replace(/https?:\/\/\S+/g, (url) => url.replace(/(?:%[0-9A-F]{2})+/gi, hangulRun));
// 받아 둔 글은 주소의 글자로 찾으므로, 한글을 푼 꼴과 풀지 않은 꼴을 모두 봄
const spellings = (url) => Array.from(new Set([String(url), shortUrls(String(url)), String(url).replace(/[가-힣]+/g, encodeURIComponent)]));
// 연 기록과 견줄 때의 주소. www 가 있고 없음, 한글을 %XX 로 적었는지는 가리지 않음
const visitKey = (s) => pathKey(s).replace(/^www\./, '');
// 셸 명령에 적은 주소는 기록에서 괄호 앞까지만 읽힘(law.go.kr/법령/근로기준법/(20260101))
const inLog = (log, s) => [visitKey(s), visitKey(s).replace(/[(){}[\]|'`<>].*$/, '').replace(/\/+$/, '')].some((k) => log.indexOf(k) >= 0);
// 부른 스킬이 넘긴 조사 파일을 함께 적은 줄은, 그 파일에 있는 주소면 됨
function handedOver(r, s) {
  const text = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
  return r.opened.map(String).filter((f) => !/https?:\/\//.test(f)).map(text).some((t) => (t.match(/https?:\/\/[^\s"'`\\<>)\]|]+/g) || []).some((u) => visitKey(u) === visitKey(s)));
}
const isSaved = (d, url) => spellings(url).some((s) => Boolean(savedPage(path.dirname(d.file), s, '')));
// 이 줄의 주소 가운데 연 기록이 없는 것. 기록을 읽을 수 없으면(d.visited 가 null) 가리지 않음. fetch 로 받은 쪽은 항목 파일 옆에도 남음
function unopenedOf(r, d) {
  return (d.visited ? r.opened.map(String).filter((s) => isAddress(s) && !inLog(d.visited, s) && !isSaved(d, s) && !handedOver(r, s)) : []).concat(r.opened.map(String).filter((s) => d.unread.indexOf(s) >= 0));
}
// research 에 적은 저장소 파일 가운데 세션 기록에 읽은 자취가 없는 것. 폴더 목록만 보고 "notice.tsx 를 읽음" 이라 적은 세션이 셋 있음.
// 런타임이 알아서 읽어 주는 지침 파일은 기록에 남지 않아 뺌. 앞의 실행에서 읽은 것으로 본 파일(turn.read)과, 부른 스킬이 넘겨 같은 줄의 주소가 든 조사 파일도 뺌
function neverRead(d, turn) {
  const cwd = process.cwd(), inside = (s) => { const at = path.relative(cwd, path.resolve(cwd, s)); return at && !path.isAbsolute(at) && !/^\.\.|^\.om[cx]\b/.test(at) && !/^(?:claude|agents)\.md$/i.test(path.basename(at)); };
  const files = Array.from(new Set(d.research.filter((r) => !r.opened.some((s) => isAddress(String(s)) && handedOver(r, s))).flatMap((r) => r.opened).map(String))).filter((s) => !isAddress(s) && inside(s) && turn.read.indexOf(s) < 0), unread = unreadFiles(process.env, files, path.basename(d.file));
  turn.read = turn.read.concat(files.filter((s) => unread.indexOf(s) < 0));
  return unread;
}
const openedOf = (r, d) => { const not = unopenedOf(r, d); return r.opened.map(String).filter((s) => not.indexOf(s) < 0); };
// 열지 않고 검색 결과에서 본 주소가 "연 주소" 칸에 그대로 나간 세션이 있음
function checkVisits(d) {
  const rowsWith = (test) => d.research.map((r, at) => ({ at: at + 1, urls: unopenedOf(r, d).filter(test) })).filter((r) => r.urls.length), files = rowsWith((s) => !isAddress(s)), rows = rowsWith(isAddress);
  const unread = files.length ? ['research 의 ' + files.map((r) => r.at).join(', ') + '번째 줄: ' + Array.from(new Set(files.flatMap((r) => r.urls))).join(', ') + ' 은(는) 세션 기록에 읽은 자취가 없음(폴더 목록에서 이름만 본 것은 읽은 것이 아님). 지금 열어 읽고 result 를 고침. 읽지 않을 것이면 opened 에서 뺌'] : [];
  if (!rows.length) return unread;
  const urls = Array.from(new Set(rows.flatMap((r) => r.urls)));
  return unread.concat('research 의 ' + rows.map((r) => r.at).join(', ') + '번째 줄: ' + urls.join(', ') + ' 은(는) 세션 기록에 연 자취가 없음(검색 결과에 나온 것은 연 것이 아님). 지금 열어 읽고 result 를 고침: '
    + again('fetch', [d.file].concat(urls)) + ' --find "<찾을 말>". 열리지 않으면 그 결과를 result 에 적음. 열지 않을 것이면 opened 에서 빼고, 연 것이 남지 않은 줄은 줄째 지움. 다른 주소로 열었으면 연 주소로 고침');
}
function nameOnly(r) {
  const files = r.opened.map(String).filter((s) => !/https?:\/\//.test(s)), found = files.length ? NAME_ONLY.exec(r.result) : null;
  return found ? ['내용을 열지 않은 파일이 든 것으로 보임("' + found[0] + '"). 이름만 본 파일은 지금 열어 읽거나 opened 에서 뺌. ' + files.join(', ') + ' 을(를) 모두 읽었으면 result 를 읽은 내용으로 고쳐 적음'] : [];
}
// 연 기록은 있으나 받은 글에 본문이 없는 주소. <head> 만 받고 "본문을 열어 확인" 이라고 적은 세션이 있음.
// 받지 못했다고 적었어도 fetch 로 받아 본 주소만 지나감. 머리말만 잘라 보고 "JS 렌더링이라 못 받음" 이라 한 쪽을 다른 세션은 fetch 로 받음
const isEmpty = (d, url) => d.empty.indexOf(addressKey(String(url))) >= 0;
const admits = (r) => ADMITS.test(r.result) || CLAIMS_TRIED.test(r.result);
const wasFetched = (d, url) => d.failed.indexOf(addressKey(String(url))) >= 0 || isSaved(d, url);
const emptyOf = (r, d) => r.opened.filter((s) => isEmpty(d, s) && !(admits(r) && wasFetched(d, s)));
function checkBodies(d) {
  const rows = d.research.map((r, at) => ({ at: at + 1, urls: emptyOf(r, d) })).filter((r) => r.urls.length);
  if (!rows.length) return [];
  const urls = Array.from(new Set(rows.flatMap((r) => r.urls)));
  return ['research 의 ' + rows.map((r) => r.at).join(', ') + '번째 줄: ' + urls.join(', ') + ' 은(는) 받은 글에 본문이 없음(응답 코드나 앞부분의 머리말, 메뉴뿐). 못 받았다고 적는 것은 fetch 로 받아 본 뒤에만 됨. 지금 본문을 글로 받아 읽음: '
    + again('fetch', [d.file].concat(urls)) + ' --find "<찾을 말>". 읽은 것으로 result 와 구절을 고침. 받지 못하면 result 에 "본문 확인 못 함(<받은 것>)" 을 적음'];
}
// 연 것보다 많이 열었다거나, 하지 않은 웹 검색을 했다는 결과
function overCounted(r, d) {
  const said = saidOpened(r.result), real = Math.max(r.opened.length, (d.visited || []).length);
  return (d.visited && said > real ? ['result 는 ' + said + '곳을 열었다고 하나 이 대화의 기록에서 연 곳은 ' + real + '곳임. 연 것만 적음'] : [])
    .concat(d.unsearched && /웹\s*검색/.test(r.result) && !ADMITS_NO_SEARCH.test(r.result) ? ['result 는 웹 검색을 했다고 하나 이 대화의 기록에 검색이 없음. 지금 검색하거나 그 말을 지움'] : []);
}
function checkResearch(d) {
  const out = [], known = d.items.map((i) => i.n);
  d.research.forEach((r, at) => {
    const where = 'research 의 ' + (at + 1) + '번째 줄: ';
    const lost = r.items.filter((n) => known.indexOf(n) < 0);
    if (lost.length) out.push(where + '항목에 없는 번호 ' + lost.join(', '));
    if (!r.opened.length || !r.opened.every(filled)) out.push(where + 'opened(연 주소나 파일)가 비어 있음');
    if (!filled(r.result)) out.push(where + 'result(결과)가 비어 있음');
    else if (LOOK_AWAY.test(r.result)) out.push(where + 'result 가 사용자가 볼 수 없는 결과나 임시 파일을 가리킴. 읽은 것을 여기에 옮겨 적음');
    else out.push(...nameOnly(r).concat(overCounted(r, d)).map((s) => where + s));
    const joined = r.opened.filter((s) => /https?:\/\//.test(s) && !isAddress(s));
    if (joined.length) out.push(where + 'opened 는 주소마다 한 칸(예: ["https://a", "https://b"]). 설명은 result 에 적음: ' + joined[0]);
  });
  return out;
}
// 지금 폴더의 파일을 하나도 열지 않은 조사. 앞 단계가 .omc, .omx 에 남긴 글은 저장소 파일로 보지 않음
function checkRepo(d) {
  const cwd = process.cwd();
  let there = [];
  try { there = fs.readdirSync(cwd).filter((n) => PROJECT_FILE.test(n)); } catch (e) { return []; }
  if (!there.length || /^조사 안 함/.test(d.noWeb)) return [];
  const seen = d.research.flatMap((r) => r.opened).map(String).filter((s) => !isAddress(s)).some((s) => {
    const at = path.relative(cwd, path.resolve(cwd, s));
    return there.some((n) => s.indexOf(n) >= 0) || (at && !/^\.\.|^\.om[cx]\b/.test(at) && !path.isAbsolute(at) && fs.existsSync(path.join(cwd, at)));
  });
  return seen ? [] : ['지금 폴더에 ' + there.join(', ') + ' 이(가) 있는데 research 에 연 저장소 파일이 없음. 지금 열어 읽고 research 에 적음. 거기 적힌 것(기술, 로그인 방식)은 I 로 적고 묻지 않음'];
}
const hostKey = (h) => h.toLowerCase().replace(/^www\./, '');
const hostsIn = (s) => Array.from(new Set((String(s).replace(/국가법령정보센터/g, ' law.go.kr ').match(HOST) || []).map(hostKey)));
const openedHosts = (rows) => Array.from(new Set(rows.flatMap((r) => r.opened).map(String).filter(isAddress).map((s) => hostKey(s.split('/')[2]))));
// "law.go.kr 를 열지 못함" 이라면서 연 기록이 없는 말
function checkClaims(d) {
  if (d.noWeb && !d.unopened) return [];
  const opened = openedHosts(d.research);
  const wrong = (text) => String(text || '').split(/(?<=[.!?])\s+|\n/).filter((s) => CLAIMS_TRIED.test(s)).flatMap(hostsIn).filter((h) => opened.indexOf(h) < 0);
  const say = (where, hosts) => (hosts.length ? [where + hosts.join(', ') + ' 을(를) 열지 못했다고 적었으나 연 기록이 없음. 열어 봤으면 그 주소를 opened 에 적고, 아니면 지금 열거나 "열지 않음" 으로 적음'] : []);
  return d.research.flatMap((r, at) => say('research 의 ' + (at + 1) + '번째 줄: ', wrong(r.result))).concat(d.live.flatMap((i) => say('#' + i.n + ' ', wrong(i.basis))));
}
// 받지 않은 --no-research 를 받았다고 적은 초안. 웹을 열지 않고 그렇게 지나간 연쇄 세션이 넷 있음(둘은 --skip=research 를 옮겨 적음)
const sayUnasked = (o) => 'noWeb: 조사하지 않았다고 적었으나 그러라는 지시를 받지 않았음. 그 말은 --no-research 를 받은 때만 적음. 웹을 열어 research 에 적고 noWeb 을 지움. 열지 못했으면 noWeb 에 "웹 조사 불가: <오류 그대로>". ultra-chain 의 --skip=research 는 앞 단계만 건너뛰라는 말이라 이 인터뷰의 조사는 그대로 함. '
  + '사용자의 글에 웹 조사를 하지 말라는 말이 있을 때만 이렇게 실행함: ' + again(o.final ? 'final' : 'ask', o.files.concat(flagWords(Object.assign({}, o.given, { 'no-research': true }))));
// "웹 조사 불가" 의 까닭이 받은 것을 저장하지 못한 것이면 그 글. fetch 로도 열어 본 뒤면 그 오류를 받음
function unsavedWhy(d) {
  const { why, fetched } = unsavedIn(process.env, d.mark);
  return fetched ? '' : lossOf(resultOf(d.noWeb.replace(/^웹 조사 불가:\s*/, ''))) || why;
}
function checkNoWeb(d, o) {
  if (d.unasked) return [sayUnasked(o)];
  if (d.unopened) return [];
  if (d.unlisted.length) return ['research 에 연 웹 주소가 없는데 이 인터뷰에서 웹을 연 기록이 있음: ' + d.unlisted.slice(0, PAGES_MAX).join(', ') + '. 읽은 것을 research 에 적고 noWeb 은 지움'];
  if (!d.noWeb) {
    if (d.research.some((r) => r.opened.some((s) => isAddress(String(s))))) return [];
    if (o['no-research']) return ['--no-research 를 받았으면 noWeb 에 "' + NO_RESEARCH + '" 을 적음'];
    return ['조사에 연 웹 주소가 하나도 없음. 웹을 열고 research 에 적음. 열지 못했으면 noWeb 에 "웹 조사 불가: <오류 그대로>"'];
  }
  if (/검색\s*(?:도구|수단)\S*\s*없/.test(d.noWeb)) return ['noWeb: "검색 도구가 없음" 은 오류가 아님. 셸의 curl 로 열어 봄'];
  const lost = /^웹 조사 불가/.test(d.noWeb) ? unsavedWhy(d) : '';
  if (lost) return ['noWeb: ' + lossSay(lost) + '. 쪽을 이 명령으로 받아(저장할 자리는 스크립트가 정함) research 에 적고 noWeb 을 지움: ' + again('fetch', [d.file]) + ' "<주소>" --find "<찾을 말>"'];
  if (/^(?:웹 조사 불가: \S|웹 도구가 꺼짐|조사 안 함\(`?--no-research`?\))/.test(d.noWeb)) return [];
  return ['noWeb 은 "웹 조사 불가: <오류 그대로>", "웹 도구가 꺼짐"' + (o['no-research'] ? ', "' + NO_RESEARCH + '"' : '') + ' 가운데 하나여야 함'];
}
function checkEvidence(i, d) {
  if (i.kind !== 'E') return [];
  if (d.unopened) return ['E 인데 연 웹 주소가 없음. ' + CLOSED_LAW + ', 아니면 P 로 바꿈(요청이나 저장소에서 추론한 값이면 I 로 두고 그 근거를 적음)'];
  if (!isAddress(i.url || '')) return ['E 인데 url 이 http 로 시작하는 주소 하나가 아님. 본문을 읽은 쪽의 주소를 적음. 없으면 P 로, 법이 정하는 것이면 I 로 바꿈'];
  const opened = d.research.filter((r) => r.items.indexOf(i.n) >= 0).flatMap((r) => r.opened).map((s) => addressKey(String(s)));
  if (isEmpty(d, i.url)) return ['E 인데 연 쪽에서 받은 글에 본문이 없음. 본문을 받아 구절을 옮기거나, 받지 못하면 법이 정하는 것은 I 로, 아니면 P 로 바꿈'];
  if (opened.indexOf(addressKey(i.url)) >= 0) return [];
  return ['이 번호의 조사 줄에 ' + i.url + ' 가 없음. 열었으면 research 에 적고, 열지 않았으면 지금 엶'];
}
// 웹을 열지 않은 조사에서 법이 정하는 줄을 적는 꼴
const CLOSED_LAW = '법이 정하는 것이면 I 로 적음(text "<항목> = <법령 이름>의 <규칙>이 정하는 값을 따름", basis "본문 확인 못 함. <확인할 자리>")';
function checkCandidate(i, d) {
  const seen = d.noWeb || d.research.some((r) => r.items.indexOf(i.n) >= 0);
  if (seen || i.kind === 'E' || (i.kind === 'I' && d.settled.indexOf(i.n) >= 0)) return [];
  if (i.was !== 'E' && !(i.kind === 'I' && UNREAD.test(i.basis))) return [];
  return ['E 후보인데 조사 줄이 없음. 1차 출처를 열고 research 에 이 번호로 적음. 열어도 답이 없었으면 그 결과를 적음'];
}
// 문장을 바꿔 위의 말에서 벗어난 줄. 조문을 들어 묻거나, 앞에서 걸린 말(d.held)을 그 번호나 같은 기록을 말하는 줄이 다시 말함
function heldWord(i, d) {
  const word = isP(i) && RECORD.exec(wordsOf(i)), about = (s) => stems(s).filter((w) => !RECORD.test(w));
  if (!word || FEATURE.test(i.text)) return null;
  const same = (k) => k.type === 'law' && RECORD.test(k.word) && (k.n === i.n || about(wordsOf(k.item)).some((w) => about(i.text).indexOf(w) >= 0));
  return /제\s*\d+\s*조/.test(i.text) || list(d.held).some(same) ? word : null;
}
// 사용자가 답한 것, 출처를 연 것(E), 법을 따른다고 적은 것은 묻지 않음. I 는 확실한 말만 봄
function lawWord(i, d) {
  if (i.kind === 'E' || i.how === HOW[0] || (i.kind === 'I' && UNREAD.test(i.basis))) return null;
  const text = [i.text, i.decided].filter(filled).join(' ');
  const strong = LAW.exec(text) || (FEATURE.test(i.text) ? null : LAPSE.exec(text)) || heldWord(i, d), weak = isP(i) ? MAYBE_LAW.exec(text) : null;
  return strong || weak ? { word: (strong || weak)[0], strong: Boolean(strong) } : null;
}
// "공휴일" 이 걸리자 그 말만 빼고 다시 내, 공휴일을 일수에서 뺀다는 결정이 확정 글에서 사라진 세션이 둘 있음. 할 일이 많아 지우는 쪽이 쉬웠으므로,
// 물음을 그대로 두고 지나가는 줄을 맨 앞에 완성해 줌. 그래도 지우면 checkKept 가 잡음
const pasted = (i, more) => JSON.stringify(Object.assign(Object.fromEntries(FIELDS.filter((k) => i[k] !== undefined).map((k) => [k, i[k]])), more));
const KEEP = '이 말을 지우지 않음(지우면 다시 돌려보냄). ';
const WHY_NOT_LAW = '<법이 정하지 않고 사람이 고를 일이라고 본 까닭>';
function linkSay(i, d, word) {
  const laws = d.research.filter((r) => isLawRow(r, d)), row = d.research.indexOf(laws.find((r) => speaksOf(r, word, d)) || laws[0]) + 1;
  return row ? '. 그리고 ' + (topicOf(word).loose ? '그 법을' : '"' + topicWord(word) + '" 에 관해') + ' 읽은 research 줄(예: ' + row + '번째 줄)의 items 에 ' + i.n + ' 을(를) 더하고, 그것에 관해 읽은 것을 result 에 적음'
    : '. 그리고 그 법을 연 줄을 research 에 더함: {"items": [' + i.n + '], "opened": ["<연 주소>"], "result": "<읽은 것>"}';
}
function keepChoice(i, d, strong) {
  const word = mainWord(i, d), link = strong ? linkSay(i, d, word) : '. 이것만 하면 됨';
  return KEEP + '사람이 고를 것이면 이 줄을 이렇게 바꿈: ' + pasted(i, { notLaw: WHY_NOT_LAW }) + link
    + '. 법이 정하는 사실(예: 어느 날이 공휴일인지)은 새 번호의 가정으로 따로 적음. '
    + (topicOf(word).act ? '그날을 연차로 차감해도 되는지까지 읽은 조문이 정하면 묻지 않고 그 조문의 E(본문을 못 읽었으면 I)로 적음. 물을 때는 "뺄지" 가 두 가지로 읽히므로 decided 에 차감하는지 차감하지 않는지로 적음(예: "공휴일은 연차에서 차감하지 않음"). ' : '');
}
// fetch 가 받아 둔 글. 받은 적이 없으면 빈 글. 파일 이름은 page-text.mjs 의 nameOf 와 같음. 조문 하나는 짧아 compare 로는 자리를 알 수 없음
function savedText(d, url) {
  const name = (s) => crypto.createHash('sha256').update(s.replace(/#.*$/, '').replace(/\/$/, '')).digest('hex').slice(0, 12);
  const read = (s) => { try { return fs.readFileSync(path.join(path.dirname(d.file), 'raw', name(s) + '.md'), 'utf8'); } catch (e) { return ''; } };
  return spellings(url).map(read).find(Boolean) || '';
}
const rowsOf = (i, d) => d.research.filter((r) => r.items.indexOf(i.n) >= 0);
const isLawRow = (r, d) => openedOf(r, d).some((s) => LAW_PAGE.test(addressKey(s)));
// 조문에 그 말이 있는지. "③ 삭제 <2017.11.28>" 은 없어진 항의 표시라 지우는 일을 말하지 않음(근로기준법 제60조에 있음)
const saysTopic = (text, topic) => topic.has.test(text.replace(/삭제\s*<[^>]*>/g, ''));
// 받아 둔 조문이 그 말을 하는지. 법 전체를 받았거나 한글이 아닌 조문이면 결과에 적은 말을 믿음
function savedSays(r, word, d) {
  const topic = topicOf(word), texts = r.opened.map((s) => savedText(d, s)).filter(Boolean);
  return texts.some((t) => saysTopic(t, topic)) || (topic.has.test(r.result) && texts.some((t) => !/[가-힣]/.test(t) || (t.match(/제\d+조(?:의\d+)?\(/g) || []).length > 5));
}
// 그 줄이 그 말에 관해 읽은 것인지. 받아 둔 글이 없으면 결과에 적은 말로 봄
function speaksOf(r, word, d) {
  const topic = topicOf(word);
  return Boolean(topic.loose) || savedSays(r, word, d) || (topic.has.test(r.result) && !r.opened.every((s) => savedText(d, s)));
}
// 조문이 오는 주소로 청했는데 조문이 오지 않은 까닭. 제21조를 021000(제210조)으로 적어 제목만 받고 "본문을 받지 못함" 이라 한 세션이 있음. 법 이름의 띄어쓰기는 달라도 됨(2026-12-29 에 열어 봄)
function wrongNo(url) {
  const no = (/law\.go\.kr\/.*[?&]joNo=(\d+)/.exec(url) || [])[1], jo = no ? Number(no.slice(0, 4)) : 0;
  if (no && no.length !== 6) return 'joNo 는 여섯 자리임(조 네 자리와 가지 번호 두 자리)';
  if (jo >= 10 && jo % 10 === 0) return 'joNo=' + no + ' 은 제' + jo + '조임. 제' + jo / 10 + '조면 joNo=' + String(jo / 10).padStart(4, '0') + no.slice(4) + ' 로 엶';
  return '';
}
function noArticle(url) {
  return wrongNo(url) || (/[?&]joNo=\d/.test(url) ? '그 이름의 법에 그 조가 없음. joNo 를 빼고 법 전체를 받아 이름과 조를 봄' : '그 이름의 법이 없음. 정식 이름을 찾아 다시 엶');
}
// 주소가 말하는 법의 이름과, 그 법 전체가 오는 주소
const lawName = (url) => ((/(?:lsNm=|법령\/)([^&/?#(]+)/.exec(addressKey(url)) || [])[1] || '').replace(/\+/g, ' ');
const lawUrl = (name) => 'https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=' + encodeURIComponent(name) + '&mode=10';
const articleUrl = (name, [, jo, branch]) => lawUrl(name).replace('&mode=', '&joNo=' + jo.padStart(4, '0') + (branch || '').padStart(2, '0') + '&mode=');
// 따옴표로 옮긴 말을 뺀 글과, 하위 법령에 맡기는 문장인지. 시행령의 '법 제55조제2항 본문에서 "대통령령으로 정하는 휴일" 이란' 은 맡은 것을 정하는 문장임.
// 그것을 맡기는 문장으로 읽어, 공휴일 물음에 무관한 제11조(구제명령의 이행기한)를 붙이라고 한 세션이 있음
const unquoted = (s) => s.replace(/["“‘'][^"”’']*["”’']/g, '');
const handsDown = (s) => HANDED_DOWN.test(unquoted(s));
const wholeUrl = (url) => (isArticleUrl(url) ? url.replace(/&joNo=\d*/, '') : lawUrl(lawName(url)));
const isArticleUrl = (url) => /law\.go\.kr\/LSW\/lsLinkProc\.do\?/i.test(url);
// 물음 하나가 법이 정하는 기간만 묻는지
const termWord = (i) => (TERM.exec(i.text) || RECORD.exec(i.text) || [i.text])[0];
function asksTerm(i) {
  const m = TERM.exec(String(i.text)), rest = m ? i.text.slice(m.index + m[0].length).replace(/\([^)]*\)/g, '') : '';
  return Boolean(m) && !FEATURE.test(i.text) && !/^\s*(?:과|와|및|이랑|하고|[,/·])|,|\?\s*\S/.test(rest);
}
// 그 줄이 그 기간에 관해 받아 읽은 것인지. 하위 법령만 열지 못한 줄은 읽은 것임.
// 받아 둔 글이 없으면 결과에 "보관 기간은 제60조에 없음" 이라고 적어도 읽은 것이 아님. 다른 조문만 열고 그렇게 적어 법이 정한 기간을 물은 세션이 둘 있음
function readsTerm(r, word, d) {
  const told = String(r.result).replace(LOWER_UNREAD, ''), partly = r.opened.length > 1 && /읽[음었]|정하지\s*않/.test(told);
  if (!r.opened.some((s) => isAddress(String(s))) || (admits({ result: told }) && !partly)) return false;
  return !isLawRow(r, d) || savedSays(r, word, d);
}
// 조문을 읽지 못한 채 묻거나 스스로 정한 기간. 사용자가 정한 것과, 웹을 열지 못한 채 까닭을 적은 것은 아님
const isAnswered = (i, d) => i.kind === 'E' || i.how === HOW[0] || d.heard.some((r) => answers(r, i));
function unreadTerm(i, d) {
  if (!filled(i.text) || !(asksTerm(i) || heldWord(i, d)) || isAnswered(i, d)) return false;
  if (d.noWeb) return !filled(i.notLaw) || UNCHECKED.test(i.notLaw);
  return !rowsOf(i, d).some((r) => readsTerm(r, termWord(i), d));
}
function sayUnread(i, d) {
  const why = (r) => r.opened.map(String).filter(isArticleUrl).map((s) => { const t = savedText(d, s); return t ? (/\[시행/.test(t) ? '' : noArticle(s)) : admits(r) ? wrongNo(s) : ''; });
  const whole = d.research.flatMap((r) => r.opened).map(String).filter(lawName).map(wholeUrl).filter((s) => { const t = savedText(d, s); return t && !/\[시행/.test(t); });
  const bad = rowsOf(i, d).flatMap(why).concat(whole.map(noArticle)).find(Boolean), law = wholeLaw(i, d), expires = topicOf(termWord(i)) === EXPIRY;
  return '조문을 받아 읽은 것이 없어, 법이 정하지 않는다고 할 수 없음. ' + (bad ? bad + '. ' : '') + (law ? '어느 조인지 모르면 법 전체에서 찾음: ' : '조문은 이 명령으로 받음: ') + again('fetch', [d.file, law || '<조문의 주소>']) + ' --find "' + (expires ? '소멸' : '보존') + '". '
    + (expires ? '그것을 정한 조문의 뒤쪽 항까지 읽음(' : '그 기록이 생기는 일(고용, 거래, 세금)을 다루는 법에 서류 보존 조문이 따로 있을 수 있으니 그것도 엶(') + KOREAN_LAW + '). fetch 로 받은 주소를 이 번호의 research 줄 opened 에, 읽은 것을 result 에 적음(curl 이나 lfm 으로 연 것은 받아 둔 글이 없어 세지 않음). '
    + '법이 정하면 그 조문을 출처로 해 E 로 고침. 끝내 못 읽었으면 말을 바꾸거나 notLaw 를 적지 않고 이 줄을 이렇게 바꿈: ' + JSON.stringify(Object.assign({ n: i.n }, followRow(i, '')));
}
// 이 인터뷰에서 연 법 가운데, 전체를 아직 받지 않았거나 받은 글에 그 말이 있는 것의 주소. 이 항목에 이은 줄의 법이 먼저임
function wholeLaw(i, d) {
  const opened = rowsOf(i, d).concat(d.research).flatMap((r) => r.opened).map(String).filter(lawName), topic = topicOf(termWord(i));
  return opened.map(wholeUrl).find((s) => { const t = savedText(d, s); return !t || saysTopic(t, topic); });
}
// 조문을 읽지 못한 물음을 법을 따르는 가정으로 바꾼 줄
function followRow(i, basis) {
  const subject = (/^.*?(?:보관|보존|파기|삭제|소멸)[^?]{0,20}?(?:기간|기한|시점)/.exec(i.text) || [])[0] || '"' + i.text.replace(/[?\s]+$/, '') + '"';
  return { kind: 'I', text: subject + ' = 법령이 정하는 값을 따름(정한 법이 없으면 사람이 정함)', basis: '본문 확인 못 함. ' + basis + (topicOf(termWord(i)) === EXPIRY ? '그것을 정한 법에서 기한을 확인' : '그 기록을 다루는 법에서 보존 기간을 확인'), oneFact: '법을 따름', hasAnswer: '법을 따름' };
}
// 돌려보내기를 다 쓰고도 읽지 못했으면 묻지 않고, 법을 따르는 가정으로 옮겨 냄. 값을 묻자 "3년 보관" 을 추천으로 정한 세션이 있음
function followLaw(d, only) {
  const rows = d.live.filter((i) => isP(i) && only(i) && (unreadTerm(i, d) || unreadRecord(i, d)));
  rows.forEach((i) => {
    const dropped = filled(i.decided) ? '. 적혀 있던 "' + i.decided + '" 은(는) 법을 보고 정한 값이 아니라 쓰지 않음' : '';
    const lower = !unreadTerm(i, d) && unreadRecord(i, d);
    const why = lower ? lower.lower + '에서 이것을 정하는 대목을 확인하지 않아' : rowsOf(i, d).length ? '연 자리에서 그 조문을 읽지 못해' : '이것을 정하는 조문을 열지 않아';
    ['decided', 'how', 'said', 'stuck', 'notLaw'].forEach((k) => { delete i[k]; });
    const row = followRow(i, why + ' 묻지 않고 가정으로 옮김. ');
    Object.assign(i, row, { basis: row.basis + dropped });
  });
  return rows.map((i) => i.n);
}
// "여기에 들지 않음" 이라 적은 결과에서, 가정으로 바꾼 것을 조문이 정하지 않는다고 한 문장을 뺌. 남는 문장이 없으면 그대로 둠
function withoutDenial(result, topic) {
  if (!EXCLUDED.test(result)) return result;
  const all = String(result).split(/(?<=[.!?])\s+/), left = all.filter((s) => !(topic.act.test(s) && (EXCLUDED.test(s) || s.search(DENIES) >= 0)));
  return left.length ? left.join(' ') : result;
}
// 돌려보내기를 다 쓰고도 읽은 조문이 정한 것을 물으면, 묻지 않고 그 조문의 가정으로 바꿔 냄. 돌려주는 것은 바꾼 줄
function takeAnswers(d, only) {
  const put = (row, i) => {
    const at = d.items.find((k) => k.n === row.n) || {}, read = d.research.filter((r) => r.opened.map(String).indexOf(row.url) >= 0);
    // 앞에서 가정으로 보낸 번호를 다른 줄이 쓰고 있으면 덮지 않음. 덮어서 사용자가 답한 "PC 와 휴대폰" 이 사라졌음. 그 번호는 restoreSent 가 가름
    if (at.n && at.n !== i.n && letters(at.text) !== letters(row.text)) return [];
    if (!at.n) d.items.push(at);
    Object.keys(at).forEach((k) => { delete at[k]; });
    if (read.length && !read.some((r) => r.items.indexOf(row.n) >= 0)) read[0].items.push(row.n);
    return Object.assign(at, row);
  };
  const rows = d.live.filter(only).flatMap((i) => {
    const answer = lawAnswer(i, d) || dayLaw(i, d) || { rows: [] };
    if (answer.off && answer.rows.every((row) => row.n === i.n)) rowsOf(i, d).forEach((r) => { r.result = withoutDenial(r.result, answer.off); });
    // 못 읽은 채 옮긴 가정은 물음의 조사 줄에 이음. 잇지 않으면 그 줄의 "공휴일 규정은 없음" 이 확인하지 못한 말이라는 표시가 사라짐
    answer.rows.filter((row) => row.kind === 'I').forEach((row) => rowsOf(i, d).filter((r) => r.items.indexOf(row.n) < 0).forEach((r) => r.items.push(row.n)));
    return answer.rows.flatMap((row) => put(row, i));
  });
  d.live = d.items.filter((i) => !filled(i.removed));
  return Array.from(new Set(rows));
}
// 이은 조사가 모두 다른 것을 읽은 법의 줄이면 그 말. 연차 조문을 읽은 줄에 보존 기간의 번호만 더해 지나간 세션이 있음
function offTopic(i, d) {
  const word = mainWord(i, d), rows = rowsOf(i, d), off = !d.noWeb && rows.length && rows.every((r) => isLawRow(r, d) && !admits(r) && !speaksOf(r, word, d)) && !(topicOf(word).off && isSmall(i, d));
  return off ? '이 번호에 이은 research 줄에 "' + topicWord(word) + '" 에 관해 읽은 것이 없음. 번호만 더하는 것은 조사가 아님. ' : '';
}
// 조문을 읽지 못한 기간. 까닭을 적었든 아니든 받을 명령을 바로 줌. 이은 줄의 번호나 결과의 말만 고치면 다시 걸리므로 그렇게 하라고 하지 않음
function checkTerm(i, d, word) {
  const law = '법이나 규정이 정할 수 있는 말("' + word + '")이 있', why = '<읽은 조문이 이것을 정하지 않아 사람이 고를 일이라고 본 까닭>';
  if (!filled(i.notLaw)) return [law + '음. ' + KEEP + sayUnread(i, d) + (isP(i) ? '. 읽은 조문이 정하지 않아 사람이 고를 것이면 이 줄을 이렇게 바꿈: ' + pasted(i, { notLaw: why }) : '')];
  if (UNCHECKED.test(i.notLaw)) return ['notLaw 의 "' + cell(i.notLaw) + '": 확인하지 못했다는 것은 법이 정하지 않는다는 까닭이 아님. ' + offTopic(i, d) + sayUnread(i, d)];
  if (!rowsOf(i, d).length) return [law + '는데 research 에 이 번호로 연 자리가 없음. ' + KEEP + sayUnread(i, d)];
  return [offTopic(i, d) + sayUnread(i, d)];
}
// 까닭(notLaw)을 적은 항목에 이은 조사가 그 까닭을 받치는지
function checkLawRows(i, d) {
  const word = mainWord(i, d), rows = rowsOf(i, d), off = offTopic(i, d);
  if (off) {
    return [off + '그것을 정하는 조문을 열어 읽고(' + KOREAN_LAW + ') 그 줄을 이 번호로 적음. 이미 읽었으면 그것에 관해 읽은 것을 result 에 적음'];
  }
  const handed = unreadLower(i, d);
  return handed ? [sayLower(i, d, handed)] : [];
}
// 받아 둔 법을 조로 나눈 것 [{ no: '제42조', text }]
const articlesOf = (text) => text.split(/(?=^[ \t]*제\d+조(?:의\d+)?\()/m).map((s) => ({ no: (/^\s*(제\d+조(?:의\d+)?)\(/.exec(s) || [])[1], text: s.trim() })).filter((a) => a.no);
const ITEM_LINE = /^\s*\d+\.\s*(.+?)\s*(?:<[^>]*>)?$/gm, COMMON = /^(?:제?\d|서류|관한|기록|신청|승인|근로|사용|대상|기간|법|삭제)/;
const clausesOf = (text) => text.split(/\n|(?=[①-⑳])/).map((s) => s.trim());
// 받아 둔 하위 법령의 글. 이름의 띄어쓰기는 달라도 됨
const lowerText = (handed, d) => savedText(d, lawUrl(handed.lower)) || d.research.flatMap((r) => r.opened).map(String).filter((s) => lawName(s).replace(/\s/g, '') === handed.lower.replace(/\s/g, '')).map((s) => savedText(d, s)).join('\n');
// 하위 법령에서 그 조를 받는 조와 항, 이 요청의 낱말이 든 호("6. 휴가에 관한 서류"). 이 줄에 없는 낱말은 세 줄 넘게 나온 것만 봄
function lowerArticle(i, d, handed) {
  if (!handed.no) return null;
  // 법이 맡긴 것은 "법 제N조", 시행령이 맡긴 것은 "영 제N조" 로 받음. 둘을 섞으면 번호만 같은 다른 조를 냄
  const part = '①②③④⑤⑥⑦⑧⑨⑩'.indexOf(handed.said[0]) + 1, takes = new RegExp((/시행령$/.test(lawName(handed.url)) ? '(?<!같은\\s*)영' : '법') + '\\s*' + handed.no + '(?:\\s*제' + (part || '\\d+') + '항)?(?:\\s*(?:본문|단서|전단|후단))?\\s*에');
  const clauseOf = (a, test) => clausesOf(a.text).find((s) => takes.test(s) && test.test(s)), all = articlesOf(lowerText(handed, d));
  const found = all.find((a) => clauseOf(a, HANDED_DOWN)) || all.find((a) => clauseOf(a, /./));
  if (!found) return null;
  const rows = Array.from(found.text.matchAll(ITEM_LINE)).map((m) => m[1]), often = (w) => d.items.filter((o) => String(o.text).indexOf(w) >= 0).length > 2;
  const hit = (test) => rows.find((s) => stems(s).slice(0, 1).some((w) => !COMMON.test(w) && test(w)));
  return { no: found.no, text: found.text, clause: clauseOf(found, HANDED_DOWN) || clauseOf(found, /./), row: hit((w) => i.text.indexOf(w) >= 0) || hit(often) || '' };
}
// 하위 법령에 맡긴 말인데 거기서 읽은 것이 없으면 그 자리. "시행령" 이라는 낱말이 아니라 연 기록으로 봄(untried: 연 자취가 없음). 기록이 없는 실행만 적은 말로 봄.
// 기록을 두는 기간과 쉬는 날의 차감은, 받아 둔 시행령에 그 조가 있으면 그 조(요청의 낱말이 든 호가 있으면 그 호)를 적어야 함
function unreadLower(i, d) {
  const word = mainWord(i, d), topic = topicOf(word), handed = handedDown(word, d), rows = rowsOf(i, d), count = asksCount(i, topic), told = toldOf(i, d);
  if (!handed) return null;
  const skipped = !isSeen(handed, rows, d) && (Boolean(d.laws) || LOWER_SKIPPED.test(told));
  if (isSplit(i, d, topic) && !(count && d.laws && skipped)) return null;
  const article = RECORD.test(word) || count ? lowerArticle(i, d, handed) : null;
  if (article) return isKept(i, d, article) || letters(told).indexOf(letters(article.row || article.no)) >= 0 ? null : Object.assign(handed, { article });
  if (skipped) return Object.assign(handed, { untried: true });
  return rows.some((r) => LOWER_UNREAD.test(r.result) || isNamed(handed, r)) ? null : handed;
}
const isNamed = (handed, r) => (r.opened.map((s) => addressKey(String(s))).join(' ') + ' ' + r.result).indexOf(handed.kind) >= 0;
// 하위 법령을 받아 두었거나, 열어 본 기록이 있거나, 이 번호의 줄이 그 법의 다른 쪽(판례나 법령 사본의 누리집)을 열어 읽은 것
const isSeen = (handed, rows, d) => Boolean(lowerText(handed, d)) || (Boolean(d.laws) && isTried(handed.lower, d))
  || rows.some((r) => isNamed(handed, r) && !LOWER_SKIPPED.test(r.result) && openedOf(r, d).some((s) => isAddress(s) && LAW_PAGE.test(addressKey(s)) && !isArticleUrl(s)));
// 맡긴 하위 법령까지 열어 본 것
const hasLower = (i, d) => { const handed = handedDown(mainWord(i, d), d); return Boolean(handed) && isSeen(handed, rowsOf(i, d), d); };
// 이 번호의 조사 결과와 까닭에 적은 말
const toldOf = (i, d) => rowsOf(i, d).map((r) => r.result).concat(i.notLaw || '').join('\n');
// "공휴일을 뺄지" 는 사람이 고르고, 어느 날이 공휴일인지는 다른 줄의 가정에 이미 적은 것
const isSplit = (i, d, topic) => Boolean(topic.act) && d.live.some((k) => k !== i && !isP(k) && topic.has.test(k.text));
// 법이 정한 기간은 다른 줄의 가정에 있고, 이 줄은 기간이 아닌 것(더 길게 둘지)을 묻는 것
const pastTerm = (i) => !asksTerm(i) || /보다|더\s*(?:오래|길게|둘)/.test(i.text);
const isKept = (i, d, article) => pastTerm(i) && Boolean(article.row) && d.live.some((k) => k.kind === 'E' && letters(k.basis).indexOf(letters(article.row)) >= 0);
// 쉬는 날을 휴가 일수에서 빼는지 묻는 것. 목록을 어디서 가져올지, 달력에 어떻게 보일지는 아님. "(공휴일 목록은 23번)" 같은 덧말은 보지 않음
// "신청 화면에서 공휴일을 뺄지" 의 화면은 자리일 뿐이라 묻는 것이 그대로임. 화면이라는 말 때문에 답을 말해 주지 못해 사용자에게 물은 세션이 있음(271r). 뺀 뒤의 것("뺀 일수를 화면에 보일지")과 목록을 묻는 것만 가름
function asksScreen(i, topic) {
  const text = i.text.replace(/\([^)]*\)/g, ''), acts = Array.from(text.matchAll(new RegExp(topic.act.source + '|다루|다룰|처리', 'g'))), last = acts[acts.length - 1];
  return /목록/.test(text) || FEATURE.test(last ? text.slice(last.index) : text);
}
const asksCount = (i, topic) => Boolean(topic.off) && !asksScreen(i, topic) && /일수|차감|산입|(?:연차|휴가|기간)에서/.test(i.text) && (topic.act.test(i.text) || /다루|다룰|처리/.test(i.text));

// ---------- 읽은 조문이 물음의 답을 정한 것 ----------

// 그 조문이 이 물음에 미치지 않는다고 잘라 말한 것. "드는지는 사내 판단" 은 아님
const EXCLUDED = /(?:들|해당하|포함되|속하)지\s*않(?!을)|(?:기록|이력|서류|자료|대상|공휴일|휴일)(?:이|가|은|는|도)?\s*아(?:님|니다|니라|니고|니며|닙니다)/;
// 유급휴일로 정한 날을 연차에서 뺄지는 "들지 않음" 한마디로 사람에게 넘기지 않음. 조문을 다 읽고도 "차감 여부는 나오지 않음" 이라 적어 물은 세션이 있음(270r).
// 그 까닭이 되는 것은 이 법이 미치지 않는 사업장이나 사람, 연차가 아닌 휴가와 휴일 근무뿐임
const BEYOND = /\d+\s*(?:명|인)\s*(?:이하|미만)|근로자(?:가|는)?\s*아[니닌님]/, NOT_LEAVE = /병가|경조|출산|육아|휴직|무급|근무|적립|보상/;
const isSmall = (i, d) => toldOf(i, d).split(/(?<=[.!?])\s+|\n/).some((s) => EXCLUDED.test(s) && BEYOND.test(s));
const isBeyond = (i, d) => NOT_LEAVE.test(i.text) || isSmall(i, d);
const isExcused = (i, d, off) => EXCLUDED.test(toldOf(i, d)) && (!off || isBeyond(i, d));
const TERM_VALUE = /\d+\s*(?:년|개월|일)/;
// 옮겨 적을 가정의 주소. 이 번호의 조사 줄이 연 것을 먼저 씀
const citedUrl = (i, d, urls) => urls.find((u) => rowsOf(i, d).some((r) => r.opened.map(String).indexOf(u) >= 0)) || urls[0];
// 새 번호로 적을 줄의 번호. 스크립트가 앞에서 같은 글로 보낸 번호가 있으면 그 번호. 한 번에 여러 줄을 보여도 번호가 겹치지 않게 적어 둠
function freshN(d, text) {
  const was = d.sent.find((s) => letters(s.text) === letters(text)), given = d.given || (d.given = {});
  if (!was && !given[text]) given[text] = Math.max(nextN(d), ...Object.values(given).map((n) => n + 1));
  return was ? was.n : given[text];
}
// 보존 기간을 정한 줄. 기간과 다른 것을 함께 물으면("보관 기간과 삭제 담당자는?") 기간만 새 번호로 옮기고 나머지는 그대로 물음
function recordRows(i, d, term, url, basis) {
  const subject = (/^.*?(?:기록|이력|내역|자료|서류)/.exec(i.text) || [])[0], asked = asksTerm(i) ? null : TERM.exec(i.text);
  const text = (subject ? subject + '의 보존 기간' : '"' + i.text.replace(/[?\s]+$/, '') + '"') + ' = ' + term, row = { n: asked ? freshN(d, text) : i.n, kind: 'E', text, url, basis };
  if (!asked) return [row];
  const rest = i.text.slice(asked.index + asked[0].length), cut = rest.replace(/^\s*(?:과|와|및|이랑|하고|[,/·])\s*/, '');
  return [JSON.parse(pasted(i, cut === rest ? {} : { text: i.text.slice(0, asked.index) + cut })), row];
}
const bareTitle = (s) => cell(s).replace(/^제\d+조(?:의\d+)?\([^)]*\)\s*/, '');
const handedBasis = (handed, article, quote) => handed.no + ' “' + bareTitle(handed.said) + '” ' + handed.lower + ' ' + article.no + ' “' + bareTitle(quote) + '”';
const lowerUrls = (handed, d) => [handed.url].concat(d.research.flatMap((r) => r.opened).map(String).filter((s) => lawName(s).replace(/\s/g, '') === handed.lower.replace(/\s/g, '')));
// 화면이나 기능의 기간("화면의 임시 기록을 며칠 보관"). 기간 뒤에 함께 물은 말("보관하고 누가 조회하는가")은 보지 않음
const onScreen = (i) => { const m = TERM.exec(i.text); return FEATURE.test(m ? i.text.slice(0, m.index + m[0].length) : i.text); };
// "휴가에 관한 서류" 를 3년 두라는 조문을 읽어 적고도 "드는지는 사내 판단" 이라며 몇 년 둘지 물은 세션이 있음
function keptAnswer(i, d, handed, article) {
  const term = (TERM_VALUE.exec(handed.said) || [])[0];
  if (!term || !article.row || onScreen(i) || isKept(i, d, article)) return null;
  return { article, handed, quote: article.row, rows: recordRows(i, d, term, citedUrl(i, d, lowerUrls(handed, d)), handedBasis(handed, article, article.row)) };
}
// "주말과 공휴일" 에서 공휴일만 뺀 글. 함께 묻는 것이 없으면 빈 글
function withoutTopic(text, topic) {
  const word = '(?:법정\\s*|유급\\s*)?(?:' + topic.has.source + ')', join = '(?:과|와|이나|나|\\s*및|\\s*[,·ㆍ/])\\s*';
  const cut = [new RegExp(join + word), new RegExp(word + join)].map((re) => text.replace(re, '')).find((s) => s !== text);
  return cut ? cut.replace(/\s*(?:모두|둘\s*다)(?=\s)/, '') : '';
}
// 근로기준법에 "공휴일" 이 없다며, 시행령이 정한 공휴일을 연차에서 뺄지 물은 세션이 있음. 물음의 말이 맡긴 조문 밖에도 있고(시행령의 항), 맡긴 조문이 유급이라 할 때만 봄
function offAnswer(i, d, handed, article, topic) {
  const clause = unquoted(article.clause), asked = i.text.match(new RegExp(topic.has.source, 'g')) || [];
  if (!asksCount(i, topic) || !topic.off.when.test(handed.said) || !asked.some((w) => new RegExp('(?<![가-힣])' + w).test(clause))) return null;
  return { article, handed, quote: article.clause, off: topic, rows: offRows(i, d, topic, { kind: 'E', text: topic.off.text, url: citedUrl(i, d, lowerUrls(handed, d)), basis: handedBasis(handed, article, article.clause) + '. ' + topic.off.where }) };
}
// 이미 그렇게 적은 가정이 있으면 새로 적지 않고 이 줄만 고침
function offRows(i, d, topic, guess) {
  const twin = d.live.find((k) => k !== i && !isP(k) && topic.has.test(k.text) && topic.act.test(k.text)), rest = withoutTopic(i.text, topic);
  const row = twin ? [] : [Object.assign({ n: rest ? freshN(d, guess.text) : i.n }, guess)];
  if (!rest) return twin ? [JSON.parse(pasted(i, { removed: '#' + twin.n + ' 과 같은 물음' }))] : row;
  const decided = filled(i.decided) ? { decided: withoutTopic(i.decided, topic) || i.decided } : {};
  return [JSON.parse(pasted(i, Object.assign({ text: rest, notLaw: undefined }, decided)))].concat(row);
}
// 공휴일을 연차에서 뺄지 물으면서, 그날을 휴일로 정하는 조문은 받지 않은 것이면 { url: 받을 주소, said: 그 조를 가리킨 문장, rows: 끝내 못 받았을 때의 줄 }.
// 휴가를 정한 조문만 읽고 "거기에 공휴일이 없어 회사 정책" 이라며 물은 세션이 있음(271w). 조 번호는 받아 둔 시행령이 가리키면 그것을 쓰고, 없으면 연 법의 전체에서 찾게 함
const POINTS = /법\s*제(\d+)조(?:의(\d+))?(?:제\d+항)?[^"“\n]{0,12}["“][^"”\n]*(?:령|칙)으로\s*정하/;
function dayLaw(i, d) {
  const law = !d.noWeb && isP(i) && !isAnswered(i, d) && filled(i.text) ? lawWord(i, d) : null, word = law && mainWord(i, d), topic = law && topicOf(word);
  if (!law || !asksCount(i, topic) || i.text.indexOf(topic.off.find) < 0 || isBeyond(i, d) || handedDown(word, d)) return null;
  const rows = d.research.filter((r) => r.opened.some((s) => lawName(String(s)))), leave = (r) => topic.off.near.test([r.result].concat(r.opened.map((s) => savedText(d, String(s))), d.items.filter((k) => r.items.indexOf(k.n) >= 0).map((k) => k.text)).join(' '));
  const names = rows.filter((r) => r.items.indexOf(i.n) >= 0).concat(rows.filter(leave)).flatMap((r) => r.opened.map((s) => parentLaw(lawName(String(s))))).filter((name) => name && !topic.has.test(name)); // 공휴일의 목록만 정한 규정은 유급인지를 말하지 않음
  const found = names.map((name) => dayUrl(name, topic, d)).find(Boolean);
  if (!found) return null;
  const basis = '본문 확인 못 함. 그날을 휴일로 정하는 조문을 읽지 못해 묻지 않고 가정으로 옮김. ' + found.name + ' 에서 휴일을 정하는 조문을 확인';
  return Object.assign(found, { rows: offRows(i, d, topic, { kind: 'I', text: topic.off.follow, basis, oneFact: '법을 따름', hasAnswer: '법을 따름' }) });
}
// 그 법에서 휴일을 정하는 조문이 오는 주소. 법 전체나 그 조를 이미 읽었으면 null
function dayUrl(name, topic, d) {
  const pages = lawTexts(d.research, d).filter((p) => squeezed(parentLaw(lawName(p.url))) === squeezed(name)), acts = pages.filter((p) => lawName(p.url).indexOf('시행') < 0);
  if (acts.some((p) => articlesOf(p.text).length > 5 || (isArticleUrl(p.url) && !/[?&]joNo=\d/.test(p.url)))) return null;
  const said = pages.flatMap((p) => p.text.split(/\n|(?=[①-⑳])/)).find((s) => saysTopic(s, topic) && POINTS.test(s));
  if (!said) return { name, url: lawUrl(name), said: '' };
  const at = POINTS.exec(said), no = '제' + at[1] + '조' + (at[2] ? '의' + at[2] : '');
  return acts.some((p) => articlesOf(p.text).some((a) => a.no === no)) ? null : { name, url: articleUrl(name, at), said: said.trim() };
}
function sayDay(i, d, { url, said, rows }) {
  return '공휴일을 휴일로 정하는 조문을 아직 읽지 않음. ' + KEEP + '휴가를 정한 조문에 그 말이 없다는 것은 법이 정하지 않는다는 까닭이 아님. ' + (said ? '받아 둔 글이 그 조문을 가리킴: “' + cell(said).slice(0, 200) + '”. ' : '')
    + (savedText(d, url) ? '이미 받아 둔 ' + url + ' 을(를) 읽음' : '이 명령으로 받음: ' + again('fetch', [d.file, url]) + ' --find "' + topicOf(mainWord(i, d)).off.find + '"') + '. 그 주소를 이 번호의 research 줄 opened 에, 읽은 것을 result 에 적음. 그 조문이 그날을 유급으로 쉬게 하면 공휴일은 묻지 않고 그 조문의 E 로 적음. 이 법이 미치지 않으면(상시 4명 이하 사업장이나 근로자가 아닌 사람) result 에 그 까닭과 "여기에 들지 않음" 을 적음. '
    + '끝내 받지 못했으면 이 ' + (rows.length > 1 ? '두 줄' : '줄') + '로 바꾸고' + (rows.length > 1 ? ' 이 번호의 research 줄 items 에 ' + rows[1].n + ' 을(를) 더하고' : '') + ' 공휴일은 묻지 않음: ' + rows.map((r) => JSON.stringify(r)).join(', ');
}
// 까닭이나 조사 결과에 스스로 적은 "제N조는 휴가 서류를 3년 보존" 이 물음의 답인 것. 받아 둔 그 조에 값과 대상이 모두 있을 때만 봄
function toldAnswer(i, d) {
  if (onScreen(i) || !/기록|이력|내역|자료|서류/.test(i.text)) return null;
  const own = stems(i.text).filter((w) => !COMMON.test(w) && !RECORD.test(w) && !ASKS.test(w)), has = (s) => own.some((w) => s.indexOf(w) >= 0);
  const says = toldOf(i, d).split(/(?<=[.!?])\s+|\n/).filter((s) => RECORD.test(s) && has(s) && !/않|못|없|아님|아니|모르|(?:만|뿐)(?=[\s,.]|$)/.test(s));
  const found = says.map((said) => termIn(said, has, d)).find(Boolean), quoted = found && letters(found.value.text);
  if (!found || (pastTerm(i) && d.live.some((k) => k.kind === 'E' && letters(k.basis).indexOf(quoted) >= 0))) return null;
  const lines = Array.from(new Set([found.value, found.about])), basis = lines.map((l) => (lawName(l.url) + ' ' + l.no).trim() + ' “' + bareTitle(l.text) + '”').join(' ');
  return { quote: basis, rows: recordRows(i, d, found.term, citedUrl(i, d, lines.map((l) => l.url)), basis) };
}
// 그 말이 든 조의 글에서 값이 든 줄(value)과 대상이 든 줄(about)
function termIn(said, has, d) {
  const term = (TERM_VALUE.exec(said) || [''])[0].replace(/\s/g, ''), nos = (said.match(/제\s*\d+\s*조(?:의\s*\d+)?/g) || []).map((s) => s.replace(/\s/g, ''));
  const lines = lawTexts(d.research, d).flatMap(({ url, text }) => articlesOf(text).filter((a) => nos.indexOf(a.no) >= 0).flatMap((a) => clausesOf(a.text).map((s) => ({ url, no: a.no, text: s }))));
  const values = term ? lines.filter((l) => RECORD.test(l.text) && l.text.replace(/\s/g, '').indexOf(term) >= 0) : [], value = values.find((l) => has(l.text)) || values[0];
  const about = value && (has(value.text) ? value : lines.find((l) => has(l.text)));
  return about ? { term, value, about } : null;
}
// 읽은 조문이 이 물음의 답을 정하면 { rows: 바꿔 적을 줄, quote: 그 구절 }. 늘 받아 둔 글에 있는 줄만 근거로 씀
function lawAnswer(i, d) {
  if (!isP(i) || d.noWeb || !filled(i.text) || isAnswered(i, d)) return null;
  const law = lawWord(i, d);
  if (!law || !law.strong) return null;
  const word = mainWord(i, d), topic = topicOf(word), handed = handedDown(word, d), article = handed && lowerArticle(i, d, handed), answer = RECORD.test(word) ? keptAnswer : topic.off ? offAnswer : null;
  if (isExcused(i, d, answer === offAnswer)) return null;
  return (article && answer && answer(i, d, handed, article, topic)) || toldAnswer(i, d);
}
const NOT_IN = '의 그 구절을 그대로 옮기고 "여기에 들지 않음: <까닭>" 을 적음. 드는지 모른다는 것은 까닭이 아님(가정으로 적으면 사용자가 보고 고침)';
const ONLY_BEYOND = '(이 법이 미치지 않는 사업장이나 사람, 연차가 아닌 휴가를 물은 때뿐. 차감할지가 조문에 나오지 않는다는 것은 까닭이 아님. 주말이나 회사가 정한 휴무일은 이 줄과 따로 물음)';
function sayAnswer(i, d, { article, handed, quote, rows, off }) {
  const url = (rows.find((r) => r.kind === 'E') || {}).url, linked = !url || rowsOf(i, d).some((r) => r.opened.map(String).indexOf(url) >= 0);
  const fresh = rows.filter((r) => r.kind === 'E' && r.n !== i.n).map((r) => r.n), row = d.research.findIndex((r) => r.opened.map(String).indexOf(url) >= 0) + 1;
  return '"법이 정하지 않음" 이 아님. ' + (article ? handed.no + ' 이(가) 맡긴 것을 받아 둔 ' + handed.lower + ' ' + article.no + ' 이(가) 정함: “' + cell(quote) + '”' : '적은 조문이 답을 정함: ' + quote)
    + '. 법보다 더 두거나 달리 할지도 묻지 않음(사용자가 가정을 보고 고침). 법에 없거나 찾지 못했다고 적은 말이 있으면 고침' + (fresh.length || !linked ? '. research 의 ' + row + '번째 줄 items 에 ' + (fresh[0] || i.n) + ' 을(를) 더함' : '')
    + (off ? '. 이 조문이 이 물음의 답임. ' + off.off.why + '. 이 ' : '. 이 물음이 여기에 들면 이 ') + (rows.length > 1 ? '두 줄' : '줄') + '로 바꾸고 묻지 않음: ' + rows.map((r) => JSON.stringify(r)).join(', ') + '. 들지 않으면' + (off ? ONLY_BEYOND : '') + ' 이 번호의 research 줄 result 에 ' + (article ? article.no : '그 조문') + ' ' + NOT_IN;
}
// 이 대화에서 열어 본 법의 이름(빈칸 없이). 받지 못한 것도 셈. 고시는 이름이 법과 달라 '고시' 로만 적고, 이름을 주소에 적지 않고 연 것은 '?' 로 적어 어느 법이든 열어 본 것으로 봄. 기록이 없으면 null
const squeezed = (name) => name.replace(/\s/g, '');
function lawsTried(d, turn) {
  const raws = d.noWeb ? null : rawAddresses(process.env);
  const names = (url) => (isArticleUrl(url) && !/[?&]lsNm=/.test(url) ? ['?'] : [squeezed(lawName(url))]).concat(/고시|admrul|행정규칙/i.test(addressKey(url)) ? '고시' : []);
  if (raws) turn.laws = Array.from(new Set(turn.laws.concat(raws.concat(d.failed.map((s) => 'https://' + s.replace(/^https?:\/\//, ''))).flatMap(names).filter(Boolean))));
  return raws && turn.laws;
}
const isTried = (name, d) => !d.laws || [squeezed(name), '?', / 고시$/.test(name) ? '고시' : ''].some((s) => s && d.laws.indexOf(s) >= 0);
const unreadRecord = (i, d) => !d.noWeb && !isAnswered(i, d) && filled(i.text) && lawWord(i, d) !== null && lawWord(i, d).strong && RECORD.test(mainWord(i, d)) && unreadLower(i, d);
// 하위 법령을 여는 명령 하나. 고시는 이름이 법과 달라 먼저 찾아야 함
const openLower = (handed, word, file) => (handed.kind === '고시' ? '"' + handed.lower + ' ' + word + '" 을(를) 검색해 그 고시의 본문을 읽음: ' + again('fetch', [file, '<찾은 고시의 주소>'])
  : handed.lower + ' 에서 그 대목을 읽음: ' + again('fetch', [file, lawUrl(handed.lower)])) + ' --find "' + word + '"';
function sayLower(i, d, handed) {
  const article = handed.article;
  if (!article) {
    return (handed.untried ? '하위 법령을 연 자취가 없음(이름만 적은 것은 읽은 것이 아님). 열어 보기 전에는 사람에게 넘기지 않음. ' : '') + '읽은 조문이 "' + handed.word + '" 을(를) 하위 법령에 맡김: “' + cell(handed.said).slice(0, 200) + '”. ' + openLower(handed, handed.word, d.file) + '. 거기서 정하면 출처를 그 조문으로 해 E 로 고침. 정하지 않으면 읽은 것을, 열지 못했으면 "하위 법령을 확인하지 못함" 을 이 번호의 research 줄 result 에 적음';
  }
  return '"법이 정하지 않음" 이 아님. ' + handed.no + ' 이(가) 맡긴 것을 받아 둔 ' + handed.lower + ' ' + article.no + ' 이(가) 정함: “' + (article.row || cell(article.clause)).slice(0, 400) + '”. 이것이 물음에 답하면 묻지 않고 그 조문의 E 로 적음. 답하지 않으면 이 번호의 research 줄 result 에 ' + article.no + ' ' + NOT_IN;
}
// 처음 돌려보낼 때 하위 법령까지 함께 알려 왕복을 줄임. 이미 받은 것은 다시 받으라고 하지 않음
function lowerToo(i, d) {
  const lower = d.noWeb ? null : unreadLower(i, d);
  return lower && !lower.article && !lowerText(lower, d) ? '. 함께 할 것: ' + sayLower(i, d, lower) : '';
}
const parentLaw = (name) => name.replace(/\s*(?:시행령|시행규칙)$/, '');
// 그 문장이 맡긴 하위 법령의 갈래와 이름
function lowerOf(law, said) {
  const by = HANDED_DOWN.exec(unquoted(said))[1], kind = /^(?:대통령령|시행령)$/.test(by) ? '시행령' : !by || by === '고시' ? '고시' : '시행규칙';
  return { kind, lower: parentLaw(law) + ' ' + kind };
}
// 받아 둔 조문 가운데 그 말을 하위 법령이 정한다고 한 항. 개인정보처럼 넓은 말과 꾸미는 말은 보지 않음
function handedDown(word, d) {
  const topic = topicOf(word);
  if (topic.loose || topic.wide) return null;
  for (const url of d.research.flatMap((r) => r.opened).map(String).filter((s) => LAW_PAGE.test(addressKey(s)))) {
    const said = savedText(d, url).split(/\n|(?=[①-⑳])/).find((s) => saysTopic(s, topic) && handsDown(s));
    if (lawName(url) && said) return Object.assign(lowerOf(lawName(url), said), { word: topic.has.exec(said)[0], said: said.trim(), url, no: (articlesOf(savedText(d, url)).find((a) => a.text.indexOf(said.trim()) >= 0) || {}).no });
  }
  return null;
}
// "제60조에 소멸 조항이 없음", "법이 정하지 않음" 에서 없다고 한 것의 이름. 조문이나 조항처럼 어느 말에나 붙는 낱말은 건너뜀
const DENIES = /(?:정하|말하|다루|규정하|명시하|언급하|나오|보이)지(?:는|도)?\s*않|없(?=[음다고어었으습]|$)|찾지(?:는|도)?\s*못|못\s*찾/g;
const CLAUSE = /(?:[하되이있읽]고|[하되이]며|지만|으나|는데)[\s,]/, JOSA = /(?<=..)(?:에서는|에서|에는|에도|으로|은|는|이|가|을|를|도|의|에|로)$/;
const VAGUE = /^(?:.|제?\d.*|조항|조문|본문|사본|규정|규칙|기준|내용|언급|대목|표시|표기|명시|자체|직접|관한|대한|정하는|정한|법령|하위|법률|해당|문구|여부|따로|별도|어디|사항)$|(?<!방)법$|시행령$|시행규칙$/;
const SOFT = /^(?:방식|방법|처리|계산|기간|기한|시점|일수|횟수)$/;
// { key: 물음에 있어야 할 낱말, name: 조문에서 찾을 말, mates: 그 문장에 함께 있어야 할 말 }. "휴가 일수 계산" 이나 "시간 단위 휴가" 가 없다는 말은 휴가가 없다는 말이 아님
function deniedName(part) {
  const last = part.slice(-24), at = last.search(EXPIRY.has); // "소멸 임박 알림" 이 없다는 말은 소멸이 없다는 말이 아님
  if (at >= 0 && !FEATURE.test(last.slice(at))) return { key: EXPIRY.has, name: EXPIRY.has, mates: [] };
  const raw = part.split(/[^\p{L}\p{N}]+/u).filter(Boolean), words = raw.map((w) => w.replace(JOSA, '').replace(/(?<=..)(?:조항|규정|기준|규칙)$/, '')).filter((w) => w && !VAGUE.test(w));
  const from = words.map((w) => SOFT.test(w)).lastIndexOf(false);
  if (from < 0) return null;
  const before = words.slice(0, from), mates = before.slice(before.map((w) => raw.indexOf(w) >= 0).lastIndexOf(false) + 1);
  return { key: new RegExp(words[from]), name: new RegExp(words.slice(from).join('\\p{L}{0,2}\\s*'), 'u'), mates };
}
// no 는 없다고 한 조, law 는 없다고 한 하위 법령. 조를 말하지 않고 "시행령에서 찾지 못함" 이라 했으면 앞의 조가 아니라 시행령을 봄
function deniedIn(text) {
  const no = (s) => (/제\s*\d+\s*조(?:의\s*\d+)?/.exec(s) || [''])[0].replace(/\s/g, '');
  return String(text || '').split(/(?<=[.!?])\s+|\n/).flatMap((said) => Array.from(said.matchAll(DENIES)).flatMap((m) => {
    const clause = said.slice(0, m.index).split(CLAUSE).pop(), law = (/시행령|시행규칙/.exec(clause) || [''])[0];
    return clause.split(/[,·ㆍ]|(?:과|와)\s|\s및\s/).map(deniedName).filter(Boolean).map((c) => Object.assign(c, { law, no: no(clause) || (law ? '' : no(said)) }));
  }));
}
// 받아 둔 법의 글 [{ url, text }]. 조문이 오지 않은 쪽은 받은 것이 아님
const lawTexts = (rows, d) => rows.flatMap((r) => openedOf(r, d)).filter((s) => LAW_PAGE.test(addressKey(s))).map((url) => ({ url, text: savedText(d, url) })).filter((p) => p.text && (!isArticleUrl(p.url) || /\[시행|제\d+조/.test(p.text)));
// 맡긴 말을 받은 하위 법령의 항. "휴일근로" 처럼 같은 글자가 든 다른 문장보다 먼저 봄
function takenIn(word, i, d) {
  const handed = word && handedDown(word, d), article = handed && lowerArticle(i, d, handed);
  return article ? { url: lowerUrls(handed, d)[1] || lawUrl(handed.lower), said: article.clause } : null;
}
// 받아 둔 글에서 그 이름을 말하는 첫 문장. 없다고 한 조가 있으면 그 조만, 법 전체를 받았으면 물음의 다른 낱말도 든 문장만 봄
function saidInLaw({ key, name, mates, no, law }, i, d) {
  const rows = rowsOf(i, d), taken = no ? null : takenIn((key.exec(wordsOf(i)) || [])[0], i, d);
  if (taken && saysTopic(taken.said, { has: name }) && mates.every((w) => taken.said.indexOf(w) >= 0)) return { ...taken, word: name.exec(taken.said)[0] };
  const others = stems(i.text).map((w) => (w === '연차' ? '휴가' : w)).filter((w) => !name.test(w) && !VAGUE.test(w) && !SOFT.test(w));
  for (const { url, text } of lawTexts(rows.length ? rows : d.research, d).filter((p) => !law || lawName(p.url).indexOf(law) >= 0)) {
    const all = articlesOf(text), named = all.filter((a) => a.no === no).map((a) => a.text).join('\n');
    if (no && all.length && !named) continue;
    const said = (named || text).split(/\n|(?=[①-⑳])|(?<=[.!?])\s+/).find((s) => saysTopic(s, { has: name }) && mates.every((w) => s.indexOf(w) >= 0) && !/^\s*제\d+조(?:의\d+)?\([^)]*\)\s*$/.test(s) && (named || all.length < 6 || others.some((w) => s.indexOf(w) >= 0)));
    if (said) return { url, said: said.trim(), word: name.exec(said)[0] };
  }
  return null;
}
// 그 문장을 읽고 적은 말인지. "대통령령으로 정하는" 은 맡긴 조문에도 있어 세지 않음. 물음에 없는 그 문장의 낱말이 둘은 있어야 함
const hasRead = (said, i, d) => tells(rowsOf(i, d).map((r) => r.result).concat(i.notLaw || '', i.basis || '').join(' '), said, i);
function tells(text, said, i) {
  const told = stems(text), own = stems(i.text), words = Array.from(new Set(stems(said.replace(HANDED_DOWN, '')))).filter((w) => !/^제?\d/.test(w) && own.indexOf(w) < 0 && !VAGUE.test(w) && !SOFT.test(w) && !EXPIRY.has.test(w));
  return words.filter((w) => told.indexOf(w) >= 0).length >= Math.min(2, words.length);
}
// 물음의 것을 법에 없다고 적었는데 받아 둔 조문에 있으면 그 문장. 제60조의 앞부분만 보고 "소멸 조항 없음" 이라 적어, 제7항이 정한 것을 사용자에게 물은 세션이 있음.
// 연차의 소멸은 없다고 적지 않고 까닭만 적어도 봄
function overlooked(i, d) {
  if (isAnswered(i, d) || !filled(i.text)) return null;
  const asked = wordsOf(i), word = lawWord(i, d) && mainWord(i, d), claims = rowsOf(i, d).map((r) => r.result).concat(i.notLaw || '').flatMap(deniedIn).filter((c) => c.key.test(asked) && !RECORD.test(c.key.source));
  if (word && isP(i) && filled(i.notLaw) && topicOf(word) === EXPIRY) claims.push({ key: EXPIRY.has, name: EXPIRY.has, mates: [], no: '' });
  return claims.map((c) => saidInLaw(c, i, d)).find((s) => s && !hasRead(s.said, i, d)) || null;
}
// 받아 둔 글이 없어, 없다는 말을 견줄 수 없는 조사 줄
const cannotDeny = (r, d) => isLawRow(r, d) && !admits(r) && !lawTexts([r], d).length && deniedIn(r.result).some((c) => d.items.some((i) => r.items.indexOf(i.n) >= 0 && c.key.test(wordsOf(i))));
// 읽었다고 적은 조문인데 받아 둔 글이 없어, 없다는 말이나 인용을 견줄 수 없는 것. lfm 의 fetch 로 받은 제60조를 lfm 의 clean 이 지워, 빠진 조문을 알아보지 못한 세션이 있음(271w).
// 이미 받으려다 못 받은 주소는 다시 청하지 않음
function checkKept(d) {
  if (d.noWeb || d.unopened || !FOLDER.test(path.basename(path.dirname(d.file)))) return [];
  const cited = d.live.filter((i) => i.kind === 'E' && i.url).map((i) => addressKey(String(i.url)));
  const urls = d.research.filter((r) => !admits(r)).flatMap((r) => openedOf(r, d).filter((s) => cannotDeny(r, d) || cited.indexOf(addressKey(s)) >= 0));
  const lost = Array.from(new Set(urls)).filter((s) => isArticleUrl(s) && !savedText(d, s) && list(d.failed).indexOf(addressKey(s)) < 0);
  return lost.length ? ['읽었다고 적은 조문 ' + lost.length + '곳의 글이 이 인터뷰의 폴더에 없어 인용과 "없음" 을 견주지 못함(' + lost.map((s) => (lawName(s) + ' joNo=' + ((/joNo=(\d+)/.exec(s) || [])[1] || '전체')).trim()).join(', ') + '). lfm 으로 받은 글은 lfm 의 clean 이 지움. 고쳐 적지 않고 이 명령만 돌림: ' + again('fetch', [d.file].concat(lost))] : [];
}
// 받아 둔 조문에 있는 것을 "찾지 못함" 이라 적은 채 나가는 조사 줄에 붙일 그 문장
function foundFor(r, d) {
  const rows = d.items.filter((i) => r.items.indexOf(i.n) >= 0 && filled(i.text));
  for (const c of deniedIn(r.result).filter((one) => !RECORD.test(one.key.source))) {
    const said = rows.filter((i) => c.key.test(wordsOf(i))).map((i) => ({ i, said: (saidInLaw(c, i, d) || {}).said })).find((x) => x.said && !tells(r.result, x.said, x.i));
    if (said) return ' (받아 둔 글에 이 문장이 있음: “' + cell(said.said).slice(0, 300) + '”)';
  }
  return '';
}
function sayOverlooked(i, d, { url, said, word }) {
  const line = letters(said), told = d.live.find((o) => o !== i && o.kind === 'E' && quotesIn(o).some((q) => line.indexOf(q) >= 0 || q.indexOf(line) >= 0)), row = told ? null : { n: i.n, kind: 'E', text: '<이 문장이 정하는 것 하나>', url, basis: '“' + cell(said) + '”' };
  return '받아 둔 조문에 "' + word + '" 을(를) 말하는 문장이 있음: “' + cell(said).slice(0, 400) + '”. 이 번호의 result 와 notLaw 에서 법에 없거나 법이 정하지 않는다고 한 말을 고침. 이 문장이 물음에 답하면 묻지 않고 ' + (told ? '이 줄로 바꿈(그 문장은 이미 #' + told.n + ' "' + cell(told.text) + '" 에 가정으로 있어 새 가정을 더하지 않음): ' + pasted(i, { removed: '#' + told.n + ' 과 같은 물음' }) : '이 줄로 바꿈: ' + JSON.stringify(row))
    + '. 답하지 않으면 이 문장을 result 에 옮기고, 그래도 사람이 고를 일인 까닭을 notLaw 에 적음';
}
// "고른 날짜에 포함되지 않으면 차감하지 않음" 은 고른 기간 안의 공휴일을 차감한다는 뜻으로도 읽힘. 이 글과 "공휴일 차감 안 함" 이라는 요약이 함께 나간 세션이 있음
const isTwoWays = (i) => isP(i) && filled(i.decided) && asksCount(i, topicOf((LAW.exec(i.text) || [i.text])[0])) && /(?:않|아니|없)(?:으면|는\s*한|을\s*때)[^.]{0,30}않/.test(i.decided);
function checkLaw(i, d) {
  const found = lawWord(i, d), answer = lawAnswer(i, d), day = answer ? null : dayLaw(i, d), missed = i.kind === 'E' ? null : overlooked(i, d);
  if (answer) return [sayAnswer(i, d, answer)];
  if (day) return [sayDay(i, d, day)];
  if (isTwoWays(i)) return ['정한 내용 "' + cell(i.decided) + '" 은(는) 신청한 기간 안의 그날을 차감하는지 두 가지로 읽힘. "공휴일은 연차에서 차감하지 않음" 이나 "차감함" 가운데 하나로 적음(유급휴일이면 차감하지 않음)'];
  if (missed) return [sayOverlooked(i, d, missed)];
  if (!found) return [];
  if (d.unopened) return filled(i.notLaw) && !UNCHECKED.test(i.notLaw) ? [] : ['법이나 규정이 정할 수 있는 말("' + found.word + '")이 있음. ' + KEEP + CLOSED_LAW + (isP(i) ? '. 사람이 고를 것이면 이 줄을 이렇게 바꿈: ' + pasted(i, { notLaw: WHY_NOT_LAW }) : '. 법이 정하지 않으면 notLaw 에 그렇게 본 까닭을 적음')];
  // 법은 이미 받았고 번호만 잇지 않았으면, 같은 법을 다시 받으라고 하지 않고 맡긴 곳으로 보냄
  const near = !rowsOf(i, d).length && RECORD.test(mainWord(i, d)) ? lowerToo(i, d) : '';
  if (!d.noWeb && unreadTerm(i, d)) return near ? ['법이나 규정이 정할 수 있는 말("' + found.word + '")이 있음. ' + KEEP + '그 법을 읽은 research 줄의 items 에 ' + i.n + ' 을(를) 더하고 읽은 것을 result 에 적음' + near] : checkTerm(i, d, found.word);
  const lower = found.strong && filled(i.notLaw) ? unreadRecord(i, d) : null;
  if (lower) return [sayLower(i, d, lower)];
  const seen = !found.strong || d.noWeb || rowsOf(i, d).length > 0;
  if (filled(i.notLaw) && (UNCHECKED.test(i.notLaw) || (found.strong && LEGAL_CALL.test(i.notLaw) && !hasLower(i, d)))) {
    return ['notLaw 의 "' + cell(i.notLaw) + '": 확인하지 못했다는 것은 법이 정하지 않는다는 까닭이 아님. "' + topicWord(found.word) + '" 을(를) 정하는 조문을 열어 읽고(' + KOREAN_LAW + ') 읽은 것으로 고침. 끝내 못 읽었으면 I 로 적음(text "<항목> = <법령 이름>의 <규칙>이 정하는 값을 따름", basis "본문 확인 못 함. <확인할 자리>")'];
  }
  if (filled(i.notLaw) && seen) return found.strong ? checkLawRows(i, d) : [];
  if (filled(i.notLaw)) {
    return ['법이나 규정이 정할 수 있는 말("' + found.word + '")이 있는데 research 에 이 번호로 연 자리가 없음. ' + KEEP + '그 법을 이미 열었으면 그 조사 줄의 items 에 이 번호를 더하고, 아니면 지금 열어 적음(' + KOREAN_LAW + ')' + lowerToo(i, d)];
  }
  const keep = isP(i) ? keepChoice(i, d, found.strong) : '';
  return ['법이나 규정이 정할 수 있는 말("' + found.word + '")이 있음. ' + keep + '법이 정하면 출처를 열어 E 로(' + KOREAN_LAW + '), 본문을 못 읽었으면 I 로 적음(text "<항목> = <법령 이름>의 <규칙>이 정하는 값을 따름", basis "본문 확인 못 함. <확인할 자리>")'
    + (keep ? '' : '. 법이 정하지 않으면 notLaw 에 그렇게 본 까닭을 적' + (found.strong ? '고, research 에 이 번호로 연 자리를 적음' : '음')) + (found.strong ? lowerToo(i, d) : '')];
}

// ---------- 검사: 전체 ----------

// ---------- 검사: 돌려보낸 말이 지워졌는가 ----------

// 뜻이 같은 낱말의 묶음. act 가 있으면 가정(E, I)은 그 말을 어떻게 할지도 말해야 함("공휴일 = 규정이 정하는 날" 은 뺄지를 정하지 않음).
// off 는 맡긴 조문이 when 을 말할 때 옮겨 적을 가정. loose 는 꾸미는 말이라, 그 줄이 가정으로 바뀌어 답이 적히면 없어도 됨. wide 는 그 법의 거의 모든 조문에 나오는 말
const EXPIRY = { has: /소멸|(?:사용|유효)\s*기한|유효\s*기간|언제까지/ };
const TOPICS = [
  { has: /공휴일|휴일|쉬는\s*날/, act: /빼|뺄|뺀|뺌|제외|포함|차감|산입/, off: { when: /유급/, near: /휴가|연차/, find: '휴일', text: '공휴일은 연차에서 차감하지 않음(유급휴일이라 그날에는 연차를 쓰지 않음)', why: '공휴일은 이미 유급휴일이라 휴가를 쓸 근로일이 아니므로 연차에서 빼지 않음', where: '상시 5명 이상 사업장 기준', follow: '공휴일을 연차에서 차감할지 = 법령이 정하는 값을 따름(유급휴일로 정한 날이면 차감하지 않음)' } }, { has: /보관|보존|파기|삭제/ }, EXPIRY, { has: /개인정보/, wide: true }, { has: /세금|세율/ }, { has: /환불/ }, { has: /연차/ },
  { has: /최소|최대|한도|상한|하한|제한|이상|이하|이내/, loose: true }, { has: /(?<!방)법|규정|시행령|의무/, loose: true }
];
const topicOf = (word) => TOPICS.find((t) => t.has.test(word)) || { has: new RegExp(word.replace(/[^\p{L}\p{N}\s]/gu, '.')) };
const topicWord = (word) => (topicOf(word).has.exec(word) || [word])[0];
const stems = (s) => String(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).map((w) => w.slice(0, 2).toLowerCase());
const wordsOf = (i) => [i.text, i.decided].filter(filled).join(' ');
// 낱말의 절반이 넘게 남아 있으면 말을 바꿔 적은 것으로 봄
function stillSaid(part, text) {
  const all = stems(part), low = text.toLowerCase();
  return !all.length || all.filter((w) => low.indexOf(w) >= 0).length * 2 >= all.length;
}
// 한 줄에 없으면, 걸린 그 줄과 그 뒤에 새 번호로 생긴 줄(나눠 적은 줄)을 모아 낱말이 모두 있는지 봄. 돌려주는 것은 거기 없는 낱말.
// 걸릴 때 이미 있던 다른 줄(had)의 낱말은 우연히 같은 것일 수 있어 세지 않음. "=" 앞의 이름표는 나누며 바뀌므로 보지 않고, 영문과 숫자는 통째로 견줌
const WORD = /\p{Script=Hangul}{2,}|\p{Script=Latin}+|\d+/gu;
const wordsIn = (s) => Array.from(new Set(s.toLowerCase().match(WORD) || []));
const valueOf = (k) => { const value = k.word.split(/\s=\s/).pop(); return wordsIn(value).length ? value : k.word; };
function notIn(words, said) {
  const text = said.toLowerCase(), names = wordsIn(text);
  return words.filter((w) => (/^\p{Script=Hangul}/u.test(w) ? text.indexOf(w.slice(0, 2)) < 0 : names.indexOf(w) < 0));
}
const rowsFor = (k, d) => d.items.filter((i) => i.n === k.n || (k.had && k.had.indexOf(i.n) < 0));
const notSplit = (k, d) => notIn(wordsIn(valueOf(k)), rowsFor(k, d).map(wordsOf).join('\n'));
// 물음의 꼴만 나르는 말. "둘이면 몇 시간/일 후인가" 에서 묻는 것은 "시간" 뿐임
const ASKING = /^(?:어떤|어느|어떻|어디|무엇|무슨|얼마|언제|누구|누가)|(?:다|이|라|으|하)면$|^\p{Script=Hangul}(?:인|일|는|을)?(?:가|까|나)요?$/u;
// 물음 하나를 나눠 적은 P 들. 앞의 물음과 낱말이 둘 이상 겹치는 줄만 봄
const apartRows = (k, d) => rowsFor(k, d).filter((i) => isP(i) && !filled(i.removed) && nouns(k.item.text).filter((w) => wordsOf(i).toLowerCase().indexOf(w) >= 0).length > 1);
// 나누면 이어 묻는 꼴은 사라지고 묻는 것만 남음. "대리 승인자 지정과 넘김 시한을 둘 것인가? 둘이면 몇 시간/일 후인가?" 를 두 줄로 나눈 것을
// 말을 지운 것으로 보고, 합친 물음을 새 번호로 또 물은 세션이 있음. "시간 단위 휴가" 처럼 다른 물음의 같은 말은 세지 않게, 그 말 밖의 낱말도 둘 이상 겹치는 줄에서만 찾음
function askedApart(k, d) {
  const words = wordsIn(k.word).filter((w) => !ASKING.test(w)), mine = stems(k.word), rest = nouns(k.item.text).filter((w) => mine.indexOf(w) < 0);
  const near = (i) => rest.filter((w) => wordsOf(i).toLowerCase().indexOf(w) >= 0).length > 1;
  return isP(k.item) && words.length > 0 && apartRows(k, d).some((i) => near(i) && notIn(words, wordsOf(i)).length * 2 <= words.length);
}
// 앞의 물음을 둘 이상의 줄이 나눠 묻고 있으면 그 번호들
function dividedTo(k, d) {
  const rows = k.type === 'law' ? [] : apartRows(k, d);
  return rows.length > 1 && share(k.item.text, rows.map(wordsOf).join(' ')) >= 0.6 ? rows.map((i) => i.n) : [];
}
// 가정(E)에도, 받아 둔 원문의 그 문장에도 있는데 인용에는 빠진 말. "1년 미만 또는 출근율 80% 미만" 을 뺀 인용과 견주고 가정에서 그 조건을 지운 세션이 있음
const bare = (s) => s.replace(/[\s"“”'‘’]/g, '');
function leftOut(i, d) {
  const quotes = Array.from(String(i.basis).matchAll(QUOTES)).flatMap((m) => m.slice(1).find(Boolean).split(/\.{3,}|…/)).map(bare).filter((q) => q.length > 5);
  const lines = [i.url].concat(d.research.flatMap((r) => r.opened)).flatMap((url) => savedText(d, String(url)).split(/\n|(?=[①-⑳])|(?<=[.!?])\s+/));
  const said = Array.from(new Set(lines.filter((s) => quotes.some((q) => bare(s).indexOf(q) >= 0)))).join(' '), own = wordsIn(i.text), absent = notIn(own, said);
  return { said: said.trim(), words: said ? notIn(own.filter((w) => absent.indexOf(w) < 0), i.basis) : [] };
}
// 인용의 … 로 줄인 대목 가운데 대상이나 조건을 가르는 말이 든 것. 제60조 제7항의 "1년간 … 행사하지" 에서 1년 미만 근로자의 기간을 정한 괄호가 빠진 세션이 있음. 받아 둔 글에서만 찾음
const DIVIDES = /\((?!이하|법률|개정)[^)]{6,}|다만|또는|제외|한정|한하|미만|초과|이상|이하|경우|\b(?:unless|except|only|if|provided)\b/i;
function gapsIn(page, a, b) {
  const at = [], text = Array.from(page, (c, k) => (bare(c) ? (at.push(k), c) : '')).join(''), end = text.indexOf(b), start = end < 0 ? -1 : text.lastIndexOf(a, end - a.length);
  const gap = start < 0 ? '' : page.slice(at[start + a.length - 1] + 1, at[end]).trim();
  return gap.length <= CUT_MAX && !/\n/.test(gap) && DIVIDES.test(gap) ? [gap] : [];
}
const CUT_MAX = 300;
function cutOut(i, d) {
  if (i.kind !== 'E') return [];
  const quotes = Array.from(String(i.basis).matchAll(QUOTES), (m) => m.slice(1).find(Boolean).split(/\.{3,}|…/).map(bare)).filter((q) => q.length > 1), page = quotes.length ? savedText(d, String(i.url)) : '';
  return page ? Array.from(new Set(quotes.flatMap((q) => q.slice(1).flatMap((b, k) => (q[k] && b ? gapsIn(page, q[k], b) : []))))).filter((gap) => notIn(wordsIn(gap), i.basis + ' ' + i.text).length) : [];
}
// "주말과 공휴일" 을 묻고 주말만 정한 것
function halfDecided(i, topic) {
  if (!filled(i.decided) || topic.has.test(i.decided) || /모두|둘\s*다|전부/.test(i.decided)) return false;
  const near = i.text.split(topic.has), mates = [/([\p{L}\p{N}]{2,}?)(?:과|와|이나|나|및|,)\s*$/u.exec(near[0]), /^(?:과|와|이나|나|\s*및|,)\s*([\p{L}\p{N}]{2,}?)(?:은|는|이|가|을|를|도|의)?(?![\p{L}\p{N}])/u.exec(near[1] || '')];
  return mates.some((m) => m && i.decided.indexOf(m[1]) >= 0);
}
function carries(i, k) {
  const topic = topicOf(k.word), was = wordsOf(k.item), same = i.n === k.n;
  // 다른 줄과 같은 물음이라고 뺀 줄의 말은 그 다른 줄에 있어야 함
  if (filled(i.removed)) return !sameAs(i) && (same || topic.has.test(wordsOf(i)));
  if (!topic.has.test(wordsOf(i))) return Boolean(topic.loose) && same && !isP(i);
  if (isP(i)) return !halfDecided(i, topic) && (!same || !filled(i.decided) || topic.has.test(k.item.text) || topic.has.test(i.decided));
  return topic.act && topic.act.test(was) ? topic.act.test(wordsOf(i)) : same || stems(was).some((w) => !topic.has.test(w) && wordsOf(i).toLowerCase().indexOf(w) >= 0);
}
// 한 번 돌려보낸 말이 파일에 남아 있는지
const STAYS = {
  law: (k, d) => d.items.some((i) => carries(i, k)),
  row: (k, d) => d.items.some((i) => i.n === k.n || letters(i.text) === letters(k.item.text)),
  // 본문을 못 읽은 법은 값을 적지 않고 "... 을 따름" 으로 바꾸라고 하므로, 그렇게 바꾼 것은 지운 것이 아님
  part: (k, d) => d.items.some((i) => (i.n === k.n && (filled(i.removed) || (!isP(i) && /따름/.test(i.text)))) || stillSaid(k.word, wordsOf(i))) || !notSplit(k, d).length || askedApart(k, d),
  // 사용자가 하지 않은 말은 지우는 것이 고친 것임
  said: (k, d) => !isSpoken(k.word, d) || stillSaid(k.word, d.replies.concat(d.confirmed || '').join(' ')),
  // 인용을 넓혔거나 새 번호로 옮긴 것은 지운 것이 아님
  bound: (k, d) => !d.items.some((i) => i.n === k.n && i.kind === 'E' && !filled(i.removed)) || !goneBounds(k, d).length,
  decided: (k, d) => !goneDecided(k, d).length,
  practice: (k, d) => !hasRows(d) || list(d.masters).some((r) => isObject(r) && r.m === k.word)
};
// 정한 내용에서 뜻을 나르는 낱말
const contentIn = (s) => wordsIn(s).filter((w) => !/^(?:없|있|않)/.test(w));
// 여러 항목에 두루 나오는 말("승인", "직원")은 어느 구절에서 온 것인지 말해 주지 않음
const isRare = (w, n, d) => d.live.filter((i) => i.n !== n && !notIn([w], wordsOf(i)).length).length <= 2;
// 짝을 견준 뒤 고치며 정한 내용에서 사라졌는데, 사용자의 글이나 사용자가 답한 다른 항목에는 있는 말. 새 번호로 옮긴 말은 아님
function goneDecided(k, d) {
  const now = d.live.find((i) => i.n === k.n);
  if (!now || !isP(now) || !filled(now.decided)) return [];
  const said = d.replies.join('\n'), others = d.live.filter((i) => i.n !== k.n && i.how === HOW[0]).map((i) => i.decided || '').join('\n');
  return notIn(contentIn(k.item.decided), rowsFor(k, d).map(wordsOf).join('\n')).filter((w) => !notIn([w], said).length || (isRare(w, k.n, d) && !notIn([w], others).length));
}
function sayDecided(k, d) {
  const words = goneDecided(k, d), said = d.heard.filter((r) => r.items.length && r.items.indexOf(k.n) < 0 && notIn(words, r.said).length < words.length);
  const rows = d.live.filter((i) => i.n !== k.n && isP(i) && filled(i.decided) && notIn(words, i.decided).length < words.length);
  return '#' + k.n + ' 의 정한 내용에서 ' + words.map((w) => '"' + w + '"').join(', ') + ' 이(가) 사라짐. 앞의 내용은 "' + cell(k.item.decided) + '". 그 말이 있는 곳: ' + said.map((r) => '사용자의 말 "' + cell(r.said) + '"').concat(rows.map((i) => ref(i.n) + ' "' + cell(i.decided) + '"')).join(', ')
    + '. 사용자가 한 말이거나 그 항목과 어긋나면 되살림' + (said.length ? '. ' + said.map((r) => linkTo(r, [k.n])).join('. ') : '') + '. 말만 다듬었거나 사용자가 새로 뺀 것이면 그대로 둠(한 번만 알림)';
}
// 정하는 줄이 없어진 말. 번호가 다른 물음의 것이 되었으면 그 번호로 되돌리지 않고 새 번호로 더하게 함. 보낸 적 없는 초안의 번호로 되돌리라고 해
// "승인 응답 기한 48시간" 이 공휴일 물음의 답으로, "팀장 1명이 승인" 이 보관 기간의 답으로 나간 세션이 있음. 되돌린 줄에서 이어 걸릴 것도 함께 알림
function lostLaw(k, d) {
  const now = d.items.find((i) => i.n === k.n), open = k.astray || !now || !filled(now.decided), topic = topicOf(k.word);
  const closed = open ? {} : { decided: filled(k.item.decided) && topic.has.test(k.item.decided) ? k.item.decided : '<"' + k.word + '" 까지 정한 내용>', how: now.how };
  const row = Object.assign({}, k.item, k.astray ? { n: freshN(d, k.item.text) } : {}, closed), unread = !d.noWeb && isP(row) && unreadTerm(row, d);
  const line = pasted(row, unread || filled(row.notLaw) ? {} : { notLaw: WHY_NOT_LAW });
  const more = unread ? '. 되돌린 줄에 할 일: ' + sayUnread(row, d) : isP(row) && !d.noWeb && LAW.test(k.word) && !rowsOf(row, d).length ? linkSay(row, d, k.word) : '';
  const head = k.astray ? '앞 초안의 물음 "' + cell(k.item.text) + '" 이(가) 번호를 다시 매기며 빠져, "' + k.word + '" 을(를) 정하는 줄이 없음. #' + k.n + ' 은(는) 이제 다른 물음이므로 그대로 두고, 이 줄을 새로 더함: '
    : '#' + k.n + ' 의 "' + k.word + '" 을(를) 정하는 줄이 없음. 앞의 글은 "' + cell(k.item.text) + '"' + (filled(k.item.decided) ? ', 정한 내용은 "' + cell(k.item.decided) + '"' : '') + '. 말을 지우는 것은 고친 것이 아님. 이 줄로 되돌림: ';
  return head + line + '. ' + OUT + more;
}
const goneBounds = (k, d) => notIn(k.words, rowsFor(k, d).map((i) => wordsOf(i) + ' ' + (i.basis || '')).join('\n'));
const OUT = '요청 범위 밖이면 그 말이 든 줄에 "removed": "<까닭>" 을 적음';
function lostSay(k, d) {
  if (k.type === 'law') return lostLaw(k, d);
  if (k.type === 'said') return 'replies 에서 사용자의 말 "' + k.word + '" 이(가) 사라짐. ' + (d.words ? '사용자가 보낸 글을 그대로 되살리고 heard 에 이음' : '사용자가 보낸 글에 있던 문장이면 그대로 되살리고 heard 에 이음. 없던 문장이면 되살리지 않고 replies 를 사용자가 보낸 글 전체로 바꿔 적음');
  if (k.type === 'bound') {
    return '#' + k.n + ' 에서 원문에도 있는 말 ' + goneBounds(k, d).map((w) => '"' + w + '"').join(', ') + ' 이(가) 사라짐. 앞의 글은 "' + cell(k.item.text) + '", 원문은 “' + cell(k.said).slice(0, 300) + '”. 대상이나 조건이면 가정에 되살리고 basis 의 인용을 그 대목까지 넓힘. 아니면 그대로 둠(한 번만 알림)';
  }
  if (k.type === 'decided') return sayDecided(k, d);
  if (k.type === 'practice') return 'masters 에서 ' + k.word + ' 이(가) 사라짐. 줄을 되살리고, 쓰지 않으면 verdict "제외" 와 까닭(note)을 적음';
  if (k.type === 'row') return '#' + k.n + ' 이(가) 사라짐: "' + cell(k.item.text) + '". 줄을 되살려 고침. 요청 범위 밖이면 removed 에 까닭을 적음';
  const gone = notSplit(k, d), some = gone.length < wordsIn(valueOf(k)).length;
  return (k.astray ? '앞 초안의 "' : '#' + k.n + ' 의 "') + cell(k.word) + '" ' + (some ? '가운데 ' + gone.map((w) => '"' + w + '"').join(', ') + ' 이(가) 나눠 적은 줄에 없음. 나머지는 그대로 두고 그 말이 든 사실만 새 번호로 더함. ' : '이(가) 어느 줄에도 없음. 지우지 않고 새 번호로 나눠 적음. ') + OUT;
}
const PIECES = /[,，]\s+|,(?=\D)|\s\+\s|;\s*|\?\s*|(?<=[가-힣])\.\s+|(?:하고|되고|이고|하며|되며|이며)\s+/;
// "법정 공휴일" 은 꾸미는 말보다 공휴일을 봄
function mainWord(i, d) {
  const all = [LAW, LAPSE, MAYBE_LAW].flatMap((re) => Array.from(wordsOf(i).matchAll(new RegExp(re.source, 'g')))).map((m) => m[0]), first = lawWord(i, d).word;
  return [first].concat(all).find((w) => !topicOf(w).loose) || first;
}
// 빗금은 그것밖에 나눌 자리가 없을 때만 봄. 나눈 조각이 작을수록 낱말 절반으로 지나기 쉬움
const pieces = (text) => [PIECES, SLASHED].map((re) => text.split(re).filter((s) => stems(s).length)).find((all) => all.length > 1) || [];
// 이번에 걸린 말. 다음 실행부터 남아 있는지 봄
function caught(d, each) {
  const rows = d.live.filter((i) => Number.isInteger(i.n) && filled(i.text) && each.some((f) => f.n === i.n)), lean = (i) => ({ n: i.n, kind: i.kind, text: i.text, decided: i.decided, how: i.how, notLaw: i.notLaw, was: i.was });
  const many = (i) => !filled(i.oneFact) && (isP(i) ? isOpen(i) && i.text.split('?').length > 2 : manyFacts(i.text));
  const bad = list(d.masters).filter((r) => isObject(r) && filled(r.m));
  return rows.map((i) => ({ type: 'row', n: i.n, word: '', item: lean(i) })).concat(
    rows.filter((i) => lawWord(i, d) && checkLaw(i, d).length).map((i) => ({ type: 'law', n: i.n, word: mainWord(i, d), item: lean(i) })),
    rows.filter(many).flatMap((i) => pieces(i.text).map((word) => ({ type: 'part', n: i.n, word, item: lean(i), had: d.items.map((o) => o.n) }))),
    // 기록이 없으면 confirmed 의 문장이 사용자의 글인지 알 수 없어 기억하지 않음
    (d.words ? spoken(d) : d.replies.flatMap(split)).filter((s) => d.heard.length && !isHeard(s, d.heard)).map((word) => ({ type: 'said', word })),
    checkMasters(d, true).length ? bad.map((r) => ({ type: 'practice', word: r.m })) : []);
}
// 번호를 다시 매기면, 걸릴 때 이미 있던 줄(had)도 글을 따라감. 앞의 번호로 견줘, 나눠 적은 새 줄을 있던 줄로 보고 "나눠 적은 줄에 없음" 이라고 한 세션이 있음
function followHad(turn, rows) {
  const home = (o) => rows.find((i) => letters(i.text) === letters(o.text)) || rows.find((i) => alike(i.text, o.text)) || rows.find((i) => i.n === o.n && share(o.text, i.text) > 0);
  turn.kept.filter((k) => list(k.had).length).forEach((k) => {
    const was = turn.drafted.filter((o) => k.had.indexOf(o.n) >= 0 && letters(o.text) !== letters(k.item.text));
    k.had = was.map(home).filter(Boolean).map((i) => i.n).concat(k.had.filter((n) => !rows.some((i) => i.n === n)));
  });
}
// 보내기 전에 번호를 다시 매기면 기억한 말도 그 물음을 따라감. 물음이 없어지고 번호만 다른 물음의 것이 되었으면 astray 를 적음.
// drafted 는 바로 앞 초안의 줄. 그 번호의 글이 앞 초안에서 다른 번호였으면 다시 매긴 것임. 보낸 번호는 그대로 둠
function followRows(turn, d) {
  const moved = (i) => turn.drafted.some((o) => o.n !== i.n && letters(o.text) === letters(i.text)), other = (k, i) => !alike(k.item.text, i.text) && (moved(i) || share(k.item.text, i.text) === 0);
  turn.kept.filter((k) => ['row', 'law', 'part'].indexOf(k.type) >= 0 && !alike((sentAs(d, k.n) || { text: '' }).text, k.item.text)).forEach((k) => {
    const rows = d.items.filter((i) => Number.isInteger(i.n) && filled(i.text)), at = rows.find((i) => i.n === k.n);
    const home = rows.find((i) => letters(i.text) === letters(k.item.text)) || (k.astray || (at && other(k, at)) ? rows.find((i) => alike(i.text, k.item.text)) : at);
    if (home) k.item.n = k.n = home.n;
    k.astray = !home && Boolean(at) || undefined;
  });
  followHad(turn, d.items.filter((i) => Number.isInteger(i.n) && filled(i.text)));
  turn.kept = turn.kept.filter((k, at, all) => all.findIndex((o) => keptKey(o) === keptKey(k)) === at);
  turn.drafted = d.items.filter((i) => filled(i.text)).map((i) => ({ n: i.n, text: i.text }));
}
const keptKey = (k) => [k.type, k.n, k.type === 'law' ? String(topicOf(k.word).has) : k.word].join(' ');
function keepWords(turn, d, each) {
  const had = turn.kept.map(keptKey);
  turn.kept = turn.kept.concat(caught(d, each).filter((k) => had.indexOf(keptKey(k)) < 0));
}
// 짝을 견주게 하며 보인 가정에서, 인용에 빠진 말. 다음 실행부터 지워졌는지 봄
function keepBounds(turn, d) {
  const rows = d.live.filter((i) => i.kind === 'E').map((i) => Object.assign({ type: 'bound', n: i.n, word: '', item: { n: i.n, text: i.text }, had: d.items.map((o) => o.n) }, leftOut(i, d)));
  turn.kept = turn.kept.filter((k) => k.type !== 'bound').concat(rows.filter((k) => k.words.length));
}
// 짝을 견주게 하며 보인, 사용자가 답한 내용. 다음 실행부터 사라진 말이 있는지 봄
function keepDecided(turn, d) {
  const rows = d.live.filter((i) => isP(i) && i.how === HOW[0] && filled(i.decided)).map((i) => ({ type: 'decided', n: i.n, word: '', item: { n: i.n, text: i.text, decided: i.decided }, had: d.items.map((o) => o.n) }));
  turn.kept = turn.kept.filter((k) => k.type !== 'decided').concat(rows);
}
const ONCE = ['bound', 'decided']; // 한 번만 알리는 것
function lostWords(turn, d) {
  const lost = turn.kept.filter((k) => !STAYS[k.type](k, d)), gone = (k) => k.type === 'row' && lost.some((o) => o.type === 'law' && o.n === k.n);
  return lost.filter((k, at) => !gone(k) && !(k.type === 'part' && lost.some((o) => o.type !== 'part' && o.n === k.n)) && !(k.type === 'law' && lost.some((o, to) => isTwice(k, o) && (k.astray ? !o.astray || to > at : !o.astray && to > at))));
}
// 같은 말이 같은 물음의 두 번호에서 빠졌으면 하나만 알림. 하나를 되돌리면 둘 다 풀림
const isTwice = (k, o) => o !== k && o.type === 'law' && keptKey(Object.assign({}, o, { n: k.n })) === keptKey(k) && Math.max(share(k.item.text, wordsOf(o.item)), share(o.item.text, wordsOf(k.item))) >= 0.6;
// ---------- 보낸 번호 ----------

// 두 글이 같은 물음인지는 낱말의 앞 두 글자로 어림함. 묻는 말은 세지 않음
const ASKS = /^(?:어떻|어떤|어느|무엇|얼마|언제|누구|것인)$/;
const nouns = (s) => Array.from(new Set(stems(s))).filter((w) => !ASKS.test(w));
function share(a, b) {
  const all = nouns(a), low = b.toLowerCase();
  return all.length ? all.filter((w) => low.indexOf(w) >= 0).length / all.length : 0;
}
const alike = (a, b) => letters(a) === letters(b) || Math.min(share(a, b), share(b, a)) >= 0.6;
const nextN = (d) => Math.max(0, ...d.items.concat(d.sent).map((i) => Number(i.n) || 0)) + 1;
const sentAs = (d, n) => d.sent.find((s) => s.n === n);
const missingSent = (d) => d.sent.filter((s) => !d.items.some((i) => i.n === s.n));
// 물음은 다른 것으로 바뀌었는데 정한 내용은 보낸 물음의 것인 줄
const keepsAnswer = (was, i) => filled(i.decided) && share(was.text, i.text) === 0 && share(i.decided, i.text) === 0 && share(i.decided, was.text) > 0;
// 보낸 번호에 다른 글이 적힌 줄. 앞의 글과 겹치는 낱말이 하나도 없거나, 앞의 글이 다른 번호로 옮겨 간 것.
// 말을 다듬거나 물음을 좁힌 것과, 사용자가 고쳐 준 가정(P 로 바꾸고 said 를 적음)은 아님
function isReused(i, d) {
  const was = sentAs(d, i.n);
  if (!was || !filled(i.text) || alike(was.text, i.text)) return false;
  const left = d.items.some((o) => o.n !== i.n && letters(o.text || '') === letters(was.text) && letters((sentAs(d, o.n) || { text: '' }).text) !== letters(was.text)), told = !isP(was) && isP(i) && filled(i.said);
  return left || (!told && nouns(was.text).length > 0 && (share(wordsOf(was), wordsOf(i)) === 0 || keepsAnswer(was, i)));
}
// 옮겨 갈 줄마다 그 번호. 같은 글을 보낸 번호가 비어 있으면 그 번호, 아니면 새 번호. 보낸 글을 보낸 적 없는 번호로 옮겨 적은 줄도 제 번호로 되돌림
function newHomes(d) {
  const reused = d.items.filter((i) => isReused(i, d)), same = (s, i) => letters(s.text) === letters(i.text || ''), free = (s) => !d.items.some((o) => o.n === s.n && reused.indexOf(o) < 0);
  const rows = d.items.filter((i) => reused.indexOf(i) >= 0 || (!sentAs(d, i.n) && d.sent.some((s) => same(s, i) && free(s)))), used = d.items.filter((i) => rows.indexOf(i) < 0).map((i) => i.n);
  let fresh = nextN(d);
  return rows.map((i) => {
    const open = d.sent.filter((s) => used.indexOf(s.n) < 0), was = open.find((s) => same(s, i)) || open.find((s) => alike(s.text, i.text)), to = was ? was.n : fresh++;
    used.push(to);
    return { i, from: i.n, to };
  });
}
const AS_SENT = (s) => pasted(s, { stuck: undefined });
const SAME = /#(\d+)[^#]{0,8}같은\s*(?:물음|질문|항목|줄|것|뜻|내용)/;
const sameAs = (i) => Number((SAME.exec(i.removed || '') || [])[1]) || 0;
// 가리킨 줄도 다른 줄과 같다고 뺐으면 그 줄까지 따라간 번호
function homeOf(i, d) {
  let n = sameAs(i);
  for (let step = 0; step < d.items.length; step++) n = sameAs(d.items.find((o) => o.n === n) || {}) || n;
  return n;
}
function goneSay(d) {
  const homes = newHomes(d).map((h) => h.to);
  return missingSent(d).filter((s) => homes.indexOf(s.n) < 0).map((s) => '사용자에게 보낸 #' + s.n + ' 이(가) 사라짐. 이 줄을 되살림: ' + AS_SENT(s) + '. 다른 줄과 같은 물음이면 이 줄에 "removed": "#<그 번호> 과 같은 물음" 을, 요청 범위 밖이면 removed 에 까닭을 적음');
}
function reusedSay(d) {
  const homes = newHomes(d);
  return homes.map(({ i, from, to }) => {
    const was = sentAs(d, from), move = '. 지금의 글 "' + cell(i.text) + '" 은(는) #' + to + ' (으)로 옮기고 heard, research, masters 의 번호도 맞춤' + (was && keepsAnswer(was, i) ? '. 정한 내용 "' + cell(i.decided) + '" 은(는) 앞의 물음의 답이라 옮기지 않고 #' + from + ' 에 둠' : '');
    if (!was) return '#' + from + ' 의 글은 #' + to + ' 으로 사용자에게 보낸 것임' + move;
    return '#' + from + ' 은(는) 다른 글로 사용자에게 보낸 번호임. 한 번 보낸 번호는 다시 쓰지 않음' + move
      + (homes.some((h) => h.to === from) ? '' : '. #' + from + ' 은(는) 이 줄로 되살림(답을 받았으면 decided 와 how 를 적음): ' + AS_SENT(was));
  });
}
function checkSent(d) {
  const ns = d.live.map((i) => i.n), astray = d.items.filter((i) => sameAs(i) && ns.indexOf(homeOf(i, d)) < 0);
  return goneSay(d).concat(reusedSay(d), astray.map((i) => '#' + i.n + ' 의 removed 가 가리키는 #' + sameAs(i) + ' 이(가) 남은 항목에 없음. 같은 물음이 남아 있는 번호를 적거나 줄을 되살림'));
}
// 끝까지 고치지 않으면 스크립트가 보낸 번호를 되살려 냄
function restoreSent(d) {
  const fixed = goneSay(d).concat(reusedSay(d)), homes = newHomes(d), moved = (n) => (homes.find((h) => h.from === n) || { to: n }).to;
  homes.filter((h) => sentAs(d, h.from) && keepsAnswer(sentAs(d, h.from), h.i)).forEach((h) => { ['decided', 'how', 'said'].forEach((k) => { delete h.i[k]; }); });
  homes.forEach((h) => { h.i.n = h.to; });
  if (homes.length) d.heard.concat(d.research, list(d.masters)).filter((r) => isObject(r) && r.items !== undefined).forEach((r) => { r.items = list(r.items).map(moved); });
  const back = missingSent(d).map((s) => Object.assign({}, s, isOpen(s) && !filled(s.stuck) ? { stuck: '앞에서 물은 줄이 항목 파일에서 빠져 되살림' } : {}));
  d.items.push(...back);
  d.live.push(...back.filter((i) => !filled(i.removed)));
  d.unsure = d.unsure.map(moved);
  d.wrong = d.wrong.filter((s) => fixed.indexOf(s) < 0).map((s) => s.replace(/^#(\d+) /, (m, n) => '#' + moved(Number(n)) + ' '));
  d.revived = back.map((i) => i.n);
  d.mended = homes.map((h) => h.i).concat(back);
}
// 앞에서 정한 답이 있고 사용자가 나머지를 맡겼거나 그것이 사용자의 답이면, 다시 묻지 않고 그 답으로 닫음. 법으로 확인한 것은 아니므로 그렇게 적음.
// 맡긴 뒤에도 "앞에서 적은 답" 이 있는 물음을 새 번호로 올려 답하라고 한 세션이 있음
const DELEGATED = /추천(?:하는|한|해\s*준)?\s*(?:대로|으로|값)|알아서|맡[기길겨]|임의로/;
const isDelegated = (d) => spoken(d).some((s) => DELEGATED.test(s) && !/않|말[고아]|지\s*마/.test(s));
function settled(k, d) {
  const was = k.item, mine = (i) => isP(i) && i.how !== HOW[0] && (!filled(i.decided) || !notIn(contentIn(i.decided), was.decided).length);
  if (!isP(was) || !filled(was.decided) || !(was.how === HOW[0] || isDelegated(d))) return false;
  const more = { text: was.text, decided: was.decided, how: was.how, stuck: undefined };
  const row = d.live.find((i) => !k.astray && i.n === k.n && mine(i)) || d.live.find((i) => mine(i) && alike(i.text, was.text)) || { n: nextN(d), kind: 'P' };
  if (d.items.indexOf(row) < 0) [d.items, d.live].forEach((all) => all.push(row));
  mend(d, row, more);
  d.unsure.push(row.n);
  d.wrong = d.wrong.filter((s) => s !== d.says.get(k)).concat('#' + row.n + ' 에서 빠진 ' + (k.word ? '"' + k.word + '" 을(를)' : '줄을') + ' 앞에서 정한 내용으로 되살림(법으로 확인한 것은 아님)');
  return true;
}
// 끝까지 되살리지 않은 말은 열린 물음으로 글에 올려, 정하지 못한 것이 셈에 들게 함.
// 같은 물음이 열려 있거나 여러 줄이 나눠 묻고 있으면 새로 만들지 않음. "공휴일" 하나로 겹친 물음 셋이 나간 세션이 있음.
// 물음이 글에 있으므로 "어느 줄에도 없음" 은 거둠. 바로 위에 되살린 물음이 있는데 없다고 한 세션이 있음
function reopen(d) {
  const asks = d.lost.filter((k) => k.item && (k.type === 'law' || isP(k.item))), textOf = (k) => k.item.text + (filled(k.item.decided) ? ' (앞에서 적은 답: "' + k.item.decided + '")' : '');
  const why = (k) => '#' + k.n + ' 을(를) 고치며 ' + (k.word ? '"' + k.word + '" 이(가)' : '줄이') + ' 빠져 정하지 못함';
  const own = (k) => isP(k.item) && d.live.find((i) => i.n === k.n && isOpen(i) && share(i.text, k.item.text) === 1);
  // 제 번호의 물음에서 말만 빠졌으면 앞의 글로 되돌림
  const left = asks.filter((k) => !settled(k, d)), apart = d.apart = left.filter((k) => dividedTo(k, d).length);
  d.wrong = d.wrong.filter((s) => !left.some((k) => d.says.get(k) === s)).concat(apart.map((k) => '앞 초안의 "' + cell(k.word || k.item.text) + '" 은(는) ' + refs(dividedTo(k, d)) + ' 에 나눠 물음(그 말이 그대로 든 줄은 없음)'));
  const rest = left.filter((k) => apart.indexOf(k) < 0).filter((k) => { const row = own(k); if (row) mend(d, row, { text: textOf(k), stuck: why(k) }); return !row; });
  rest.forEach((k) => {
    const same = d.live.find((i) => isOpen(i) && alike(k.item.text, i.text));
    if (same && share(k.item.text, same.text) === 1 && (!k.word || topicOf(k.word).has.test(same.text))) return;
    if (same) return mend(d, same, { text: same.text + ' (함께 정할 것: #' + k.n + ' "' + textOf(k) + '")', stuck: why(k) });
    const row = { n: nextN(d), kind: 'P', text: textOf(k), stuck: why(k) };
    d.items.push(row);
    d.live.push(row);
    d.mended.push(row);
  });
}
// 낱말이 모두 같은 물음이 두 번호에 있고 하나라도 열려 있는 것. [뺄 줄, 남길 줄]. "주말을 뺄지" 와 "공휴일을 뺄지" 처럼 낱말 하나가 다르면 다른 물음임
const askKey = (s) => Array.from(new Set(s.replace(/\s*\(앞에서 적은 답:[^]*$/, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(JOSA, '')))).sort().join(' ');
function twins(d) {
  const rows = d.live.filter((i) => isP(i) && filled(i.text) && Number.isInteger(i.n) && !misfit(i, d) && !isReused(i, d)), keep = (i) => rows.find((o) => o !== i && askKey(o.text) === askKey(i.text) && (!isOpen(o) || (isOpen(i) && o.n < i.n)));
  return rows.filter(isOpen).map((i) => [i, keep(i)]).filter((pair) => pair[1]);
}
// 같은 자리의 같은 구절로 같은 사실을 적은 가정. [뺄 줄, 남길 줄]. 한 구절에서 다른 사실을 옮긴 줄(15일, 출근율 80%)은 수가 다르거나 한쪽 글이 다른 쪽에 다 들지 않음.
// 보낸 #20 을 지키려고 연차 소멸을 #18 과 #29 로 두 번 센 세션이 있음(270r)
const quotesIn = (i) => Array.from(String(i.basis).matchAll(QUOTES)).flatMap((m) => m.slice(1).find(Boolean).split(/\.{3,}|…|(?<=[.!?])\s+/)).map(letters).filter((q) => q.length >= QUOTE_MIN);
const isWithin = (some, all) => some.length > 0 && some.every((q) => all.some((one) => one.indexOf(q) >= 0));
const sourceOf = (i) => lawName(String(i.url)) || addressKey(String(i.url));
// 조문의 번호는 사실이 아니고, 연차와 휴가는 같은 말로 봄
const plainFact = (i) => i.text.replace(/제?\s*\d+\s*조(?:의\s*\d+)?|제\s*\d+\s*항|[①-⑳]/g, ' ').replace(/연차(?:\s*(?:유급\s*)?휴가)?/g, '휴가').toLowerCase();
const factOf = (text) => ({ words: nouns(text).filter((w) => !/^(?:않|아니|없|못|따른|따라|관한|대한)/.test(w)), numbers: (text.match(/\d+/g) || []).sort().join(), denies: (text.match(/않|아니|없|못/g) || []).length });
function saysLess(i, o) {
  const low = plainFact(o), a = factOf(plainFact(i)), b = factOf(low);
  return a.words.length > 1 && a.numbers === b.numbers && a.denies === b.denies && a.words.every((w) => low.indexOf(w) >= 0);
}
function twinFacts(d) {
  const rows = d.live.filter((i) => i.kind === 'E' && filled(i.text) && filled(i.url) && Number.isInteger(i.n)), gone = [];
  const same = (i, o) => sourceOf(i) === sourceOf(o) && (isWithin(quotesIn(i), quotesIn(o)) || isWithin(quotesIn(o), quotesIn(i)));
  const pairs = rows.slice().reverse().flatMap((i) => {
    const o = rows.find((k) => k !== i && gone.indexOf(k) < 0 && same(i, k) && saysLess(i, k) && (k.n < i.n || !saysLess(k, i)));
    if (o) gone.push(i);
    return o ? [[i, o]] : [];
  });
  const kept = (o) => { const next = pairs.find(([i]) => i === o); return next ? kept(next[1]) : o; };
  return pairs.map(([i, o]) => [i, kept(o)]);
}
const sayTwinFact = ([i, o]) => '#' + i.n + ' 은(는) #' + o.n + ' "' + cell(o.text) + '" 과 같은 구절로 같은 사실을 적은 가정임. 두 번 세지 않으므로 이 줄을 이렇게 바꿈: ' + pasted(i, { removed: '#' + o.n + ' 과 같은 내용' });
const sayTwin = ([i, o]) => '#' + i.n + ' 은(는) #' + o.n + ' 과 같은 물음임' + (isOpen(o) ? '' : '(이미 "' + cell(o.decided) + '" (으)로 정함)') + '. 같은 것을 두 번 묻지 않으므로 이 줄을 이렇게 바꿈: ' + pasted(i, { removed: '#' + o.n + ' 과 같은 물음' });
function mergeTwins(d) {
  twins(d).concat(twinFacts(d)).forEach(([i, o]) => {
    mend(d, i, { removed: '#' + o.n + ' 과 같은 ' + (isP(i) ? '물음' : '내용') });
    d.wrong = d.wrong.filter((s) => s.indexOf('#' + i.n + ' ') !== 0);
  });
  d.live = d.items.filter((i) => !filled(i.removed));
}
// 기간을 묻는 줄에 다른 번호의 답을 적은 것이면 그 번호의 줄. "승인 이력의 보관 기간은?" 이 "팀장 1명이 승인" 으로 확정된 세션이 있음.
// 물음과 겹치는 낱말이 있는지로는 가르지 못함. 이 답은 "승인" 이 겹치고, "알림 채널은?" 의 "메일만" 같은 맞는 답은 하나도 겹치지 않음
const SAYS_TERM = /\d+\s*(?:년|개월|달|일|주|분기|시간)|(?:한|두|세|반)\s*(?:년|달|해)|기간|기한|시점|언제|까지|동안|즉시|바로|영구|무기한|계속|보관|보존|파기|삭제|지우|지운|남기|법|규정|규칙|정책|정하|정함|정한|따[르름라]|기본|그대로|같|않|없|안\s/;
function misfit(i, d) {
  if (!isP(i) || !filled(i.decided) || !asksTerm(i) || SAYS_TERM.test(i.decided)) return null;
  const near = (o) => share(i.decided, wordsOf(o)), best = d.live.filter((o) => o !== i && isP(o)).sort((a, b) => near(b) - near(a))[0];
  return best && near(best) >= 0.6 ? best : null;
}
function checkFit(i, d) {
  const from = misfit(i, d), was = sentAs(d, i.n);
  return from ? ['정한 내용 "' + cell(i.decided) + '" 은(는) 물음 "' + cell(i.text) + '" 의 답이 아니고 #' + from.n + ' "' + cell(from.text) + '" 의 말임. 번호를 다시 봄. decided 와 how 를 지우고 heard 에서 그 말의 items 에 이 번호를 뺌'
    + (was && !isP(was) ? '. 사용자에게는 가정으로 보낸 번호이므로 이 줄로 되돌림: ' + AS_SENT(was) : '. 사용자가 그 기간을 말했으면 그 말대로 적음')] : [];
}
// 끝까지 고치지 않으면 맞지 않는 답을 확정 글에 싣지 않음
function clearMisfits(d) {
  const rows = d.live.filter((i) => misfit(i, d));
  rows.forEach((i) => {
    ['decided', 'how', 'said'].forEach((k) => { delete i[k]; });
    d.heard.filter((r) => r.items.indexOf(i.n) >= 0).forEach((r) => { r.items = r.items.filter((n) => n !== i.n); r.note = r.note || (r.items.length ? undefined : '맞지 않는 번호에 이어 있어 뺌'); });
  });
  return rows;
}
function mend(d, row, more) {
  Object.assign(row, more);
  if (d.mended.indexOf(row) < 0) d.mended.push(row);
}
function checkNumbers(d, record) {
  const out = [], ns = d.items.map((i) => i.n);
  const twice = ns.filter((n, at) => ns.indexOf(n) !== at);
  if (twice.length) out.push('번호가 겹침: ' + refs(twice) + '. 항목마다 번호와 kind 는 하나임');
  const gone = (record ? record.first : []).filter((n) => ns.indexOf(n) < 0 && !sentAs(d, n));
  if (gone.length) out.push('처음에 센 ' + refs(gone) + ' 이(가) 사라짐. 줄을 되살리고, 요청 범위 밖이면 removed 에 까닭을 적음');
  const odd = Object.keys(d.raw).filter((k) => TOP.indexOf(k) < 0);
  if (d.twice.length) out.push(d.twice.join(', ') + ' 이(가) 파일에 두 번 적혀 있어 뒤의 것만 읽힘. 하나만 남김');
  if (odd.length) out.push('모르는 이름 ' + odd.join(', ') + '. 쓸 수 있는 이름: ' + TOP.join(', '));
  if (!d.live.length) out.push('남은 항목이 없음');
  return out.concat(checkSent(d), twins(d).map(sayTwin), twinFacts(d).map(sayTwinFact));
}
// 웹을 열지 못했거나 조사를 껐거나 lfm 이 없으면 부를 수 없으므로 까닭 한 문장으로 지나감
const canCallLfm = (d) => !d.noWeb && Boolean(LFM_DOC);
// failed 의 "본문을 읽은 그룹은 OWASP 1곳뿐" 이 말하는 수. 수를 말하지 않으면 null. 뒤에 더 연 곳을 opened 에만 더해 한 글 안에서 어긋난 세션이 있음
const READ_BODY = /본문[^.\n]{0,6}(?:받|읽|확인)|읽음|읽었/;
const COUNTS = { 한: 1, 두: 2, 세: 3, 네: 4 };
const READ_SPOT = '(\\d+|[한두세네])\\s*(?:개\\s*)?(?:곳|그룹|군데|사이트)', JOINED = new RegExp('(?:' + READ_SPOT + '\\s*(?:과|와|및)\\s[^.\\n\\d]{0,20}?)+' + READ_SPOT + '\\s*(?:뿐|만|밖에)');
function saidRead(why) {
  // "W3C 1개 그룹과 법령 1곳뿐" 은 2. 뒤의 1 만 읽어, 바르게 고친 까닭을 세 번 돌려보낸 세션이 있음(271w)
  const joined = JOINED.exec(why);
  if (joined) return Array.from(joined[0].matchAll(new RegExp(READ_SPOT, 'g'))).reduce((sum, m) => sum + (COUNTS[m[1]] || Number(m[1])), 0);
  const only = /(?:본문|읽|받)[^.\n]*?(\d+|[한두세네])\s*(?:곳|그룹|군데)\s*(?:뿐|만|밖에)|(?:^|[^\d])(\d+|[한두세네])\s*(?:곳|그룹|군데)\s*만\s*(?:본문|읽|받)/.exec(why), n = only && (only[1] || only[2]);
  if (n) return COUNTS[n] || Number(n);
  return /(?:하나도|한\s*(?:곳|그룹|군데)도)[^.\n]{0,20}(?:못|없)/.test(why) ? 0 : null;
}
// 열었거나 읽었다고 말한 곳의 수. "3곳 열어 읽지 못함" 은 3. 목표에 못 미쳤다는 말("3곳이 되지 않음", "3곳 읽지 못함", "3곳 가운데 1곳만 읽음")의 3 은 연 수가 아님. 말하지 않으면 0
const SAID_OPENED = /(\d+|[한두세네]|다섯|여섯)\s*(?:개\s*)?(?:곳|그룹|군데|사이트)(?:(?!\d|[한두세네]\s*곳|못|않|미만|미달|안\s)[^.\n]){0,15}?(?:열어(?!\s*보지)|열었|열고|읽었|읽고|읽음|읽어|확인했|확인함|받았|받음)/g;
const saidOpened = (text) => Math.max(0, ...Array.from(String(text || '').replace(/\([^)]*\)/g, '').matchAll(SAID_OPENED), (m) => Number(m[1]) || Object.assign({ 다섯: 5, 여섯: 6 }, COUNTS)[m[1]]));
// 이 대화에서 연 쪽 가운데 항목 조사에 쓴 법령을 뺀 것. 전문가 그룹의 쪽은 많아야 이만큼임. 새 세션에서 이어 가도 수가 줄지 않게 앞의 실행에서 본 것(turn.pages)도 셈. 기록이 없으면 null
function groupPages(d, turn) {
  if (!d.visited) return null;
  const own = d.research.flatMap((r) => r.opened).map(visitKey);
  turn.pages = Array.from(new Set(turn.pages.concat(d.visited)));
  return turn.pages.filter((k) => !(own.indexOf(k) >= 0 && LAW_PAGE.test(k)));
}
// "요구사항을 마치기 전에 더 조사함" 이라고 보낸 뒤로 연 것이 없으면 그 사실. 더 열지 않고 관행만 적어, 마치지 못했다는 말이 없는 확정 글이 나간 세션이 있음.
// turn.promised 는 그렇게 보낸 때까지 연 쪽(법령 제외)의 수. 기록이 없는 실행은 셀 수 없어 말하지 않음
function owedSay(d, turn) {
  return turn.promised === null || !hasRows(d) || !d.visited || d.groups.length > turn.promised ? '' : '앞의 글에서 더 조사한다고 했으나 그 뒤로 연 쪽이 없음(이 대화의 기록에서 셈). 위의 관행은 마치지 못한 조사에서 나온 것임';
}
// 까닭의 문장이 기록보다 많이 열었다고 하거나, 한 곳도 열지 않고 열어 봤는데 못 읽었다고 하는지. "3곳, 3곳부터" 라는 안내를 받고 열지 않은 채 "3곳 열어 읽지 못함" 으로 고쳐 적은 세션이 있음
function overOpened(s, d) {
  if (!d.groups) return false;
  const told = isFailed(d.masters) ? list(d.masters.opened).filter((r) => isObject(r) && inLog(d.visited, String(r.url))).map((r) => visitKey(r.url)) : [];
  if (saidOpened(s) > new Set(d.groups.concat(told)).size) return true;
  return !d.groups.length && (CLAIMS_TRIED.test(s) || /받지\s*못/.test(s)) && !/열지(?:는)?\s*않/.test(s) && (!LAW_PAGE.test(s) || /그룹|전문가|1차/.test(s));
}
const NOT_OPENED = '전문가 그룹의 쪽을 열지 않음(이 대화의 기록에서 셈. 항목 조사에 쓴 법령은 세지 않음)';
const isOver = (d, why) => String(why || '').split(/(?<=\.)\s+/).some((s) => overOpened(s, d));
// 틀린 문장만 기록에서 센 사실로 바꾼 까닭
function honest(d, why) {
  if (!isOver(d, why)) return why;
  return [d.groups.length ? '이 대화에서 연 쪽은 법령을 빼고 ' + d.groups.length + '곳임(기록에서 셈)' : NOT_OPENED].concat(String(why).split(/(?<=\.)\s+/).filter((s) => !overOpened(s, d)).map((s) => s.replace(/\.$/, ''))).join('. ');
}
const isFailed = (m) => isObject(m) && ('failed' in m || 'opened' in m);
const wroteRows = (d) => !isFailed(d.masters) && !filled(d.masters) && list(d.masters).length > 0;
const hasRows = (d) => wroteRows(d) && !d.unproved; // unproved: lfm 이 결과를 낸 자취가 없는데 적힌 M-n
// 까닭이 말한 본문을 읽은 곳의 수가 opened 보다 적으면 { claimed, sites, fixed: 그 문장을 센 수로 바꾼 까닭 }. 항목 조사에 쓴 법령은 그룹이 아니라 세지 않음
function lessRead(d) {
  const claimed = saidRead(d.masters.failed), own = d.research.flatMap((r) => r.opened).map((s) => addressKey(String(s)));
  const read = list(d.masters.opened).filter((r) => isObject(r) && isAddress(r.url || '') && READ_BODY.test(r.result) && !ADMITS.test(r.result)).map((r) => String(r.url));
  const sites = openedHosts([{ opened: read.filter((s) => !(LAW_PAGE.test(addressKey(s)) && own.indexOf(addressKey(s)) >= 0)) }]);
  if (claimed === null || claimed >= sites.length) return null;
  const kept = String(d.masters.failed).split(/(?<=\.)\s+/).filter((s) => saidRead(s) === null).map((s) => s.replace(/\.$/, ''));
  return { claimed, sites, fixed: ['본문을 받은 곳은 ' + sites.length + '곳임(' + sites.join(', ') + ')'].concat(kept).join('. ') };
}
// 끝까지 고치지 않은 수는 센 것으로 바꿔 냄
function recount(d) {
  const under = isFailed(d.masters) && filled(d.masters.failed) ? lessRead(d) : null;
  if (!under) return;
  d.wrong = d.wrong.filter((s) => s.indexOf(LESS_READ) !== 0);
  d.masters.failed = under.fixed;
  d.recounted = true;
}
const LESS_READ = 'masters 의 failed 는 본문을 읽은 곳이 ';
function checkFailedLfm(d) {
  if (!filled(d.masters.failed)) return ['masters 의 failed(결과를 내지 못한 까닭)가 비어 있음'];
  const under = lessRead(d);
  if (under) return [LESS_READ + under.claimed + '곳이라 하고 opened 에는 본문을 받은 사이트가 ' + under.sites.length + '곳임(' + under.sites.join(', ') + '). opened 는 그대로 두고 failed 의 값만 이것으로 바꿈: ' + JSON.stringify(under.fixed)];
  if (!canCallLfm(d) || list(d.masters.opened).every((r) => isObject(r) && isAddress(r.url || '') && filled(r.result))) return [];
  return ['masters 의 opened 는 줄마다 {"url": "<lfm 이 연 주소 하나>", "result": "<받은 것>"}'];
}
// 항목 하나는 한 사실이라 서로 다른 관행 둘을 말하는 일이 드묾. 두 관행이 같은 번호를 달고 나간 세션이 있음
// 가정(E, I)이면 note 로는 지나가지 못함. "13번의 앞부분", "13번의 뒷부분" 이라고 적은 것은 한 줄에 사실이 여럿이라는 뜻이고, 그 줄이 그대로 나간 세션이 있음
function sharedItem(rows, d) {
  const whole = (n) => d.items.some((i) => i.n === n && filled(i.oneFact)), guess = (n) => d.items.some((i) => i.n === n && !isP(i));
  const using = (n, noted) => rows.filter((r) => filled(r.note) === noted && list(r.items).indexOf(n) >= 0).map((r) => r.m);
  const ns = Array.from(new Set(rows.flatMap((r) => list(r.items)))).filter((n) => !whole(n));
  const split = '사실마다 새 번호로 나누고 M-n 의 items 를 그 번호로 고침. 정말 한 사실이면 그 줄의 oneFact 에 까닭을 적음';
  return ns.filter((n) => using(n, false).length > 1)
    .map((n) => 'masters 의 ' + using(n, false).join(', ') + ' 이(가) 모두 #' + n + ' 에 반영됐다고 함. #' + n + ' 이 말하지 않는 관행은 그것을 말하는 항목을 새 번호로 더해 그 번호를 적거나, items 를 비우고 note 에 까닭을 적음. '
      + (guess(n) ? '정말 둘 다 말하면 한 줄에 사실이 여럿이므로 ' + split : '정말 둘 다 말하면 note 에 어느 말인지 적음'))
    .concat(ns.filter((n) => guess(n) && using(n, true).length > 1).map((n) => '#' + n + ' 한 줄에 서로 다른 관행 ' + using(n, true).join(', ') + ' 이(가) 반영됐다고 함. 한 줄에 사실이 여럿이므로 ' + split));
}
// 관행의 출처로 적은 주소 가운데 연 기록이 없는 것
const neverOpened = (r, d) => (d.visited ? ([r.practice, r.note].join(' ').match(/https?:\/\/[^\s"'`<>()\]|,]+/g) || []).filter((url) => !inLog(d.visited, url.replace(/[.;:]+$/, '')) && !isSaved(d, url)) : []);
// 반영했다고 적은 번호가 그 관행을 하지 않기로 정한 것. "단계적으로 확대" 를 "단계적 출시 없이 일괄 출시" 로 정한 #23 에 반영했다고 적은 글이 나간 세션이 있음.
// 하지 않는다는 말 바로 앞의 낱말 둘 가운데 하나가 관행의 말일 때만 봄. 줄이거나 하지 말라는 관행과, 고쳐 쓴 까닭을 note 에 적은 조정은 아님
const REFUSES = /((?:[\p{L}\p{N}]+\s+)?[\p{L}\p{N}]+?)(?:(?:은|는|이|가|을|를|도)?\s+(?:없이|없음|안\s*(?:함|두|쓰|하)|제외|생략)|(?:은|는|을|를|도)?\s*(?:하|두|쓰|나누|받)지\s*않)/gu, REDUCES = /줄[이인임여]|최소|피하|피함|없[이앰애]|않|금지|생략|제거/;
function refusing(r, d) {
  if (!isObject(r) || ['적용', '조정'].indexOf(r.verdict) < 0 || REDUCES.test(r.practice || '') || (r.verdict === '조정' && filled(r.note))) return [];
  const own = stems(r.practice || ''), said = (i) => String(isP(i) ? i.decided || '' : i.text);
  const denies = (i) => Array.from(said(i).matchAll(REFUSES)).some((m) => { const words = stems(m[1]); return words.filter((w) => own.indexOf(w) >= 0).length * 2 >= Math.max(1, words.length); });
  return d.live.filter((i) => list(r.items).indexOf(i.n) >= 0 && filled(i.text) && denies(i)).map((i) => ({ n: i.n, said: cell(said(i)) }));
}
function sayRefusing(r, d) {
  const rows = refusing(r, d), left = list(r.items).filter((n) => !rows.some((x) => x.n === n)), what = rows.map((x) => '#' + x.n + ' "' + x.said + '"').join(', ');
  return rows.length ? ['masters 의 ' + r.m + ': "' + r.verdict + '" 이고 반영했다고 적었으나 ' + what + ' 은(는) 그 관행을 하지 않는다는 말임. 하지 않기로 했으면 이 줄을 이렇게 바꿈: '
    + JSON.stringify(Object.assign({}, r, left.length ? { items: left } : { verdict: '제외', items: [], note: rows.map((x) => '#' + x.n + ' 에서 "' + x.said + '" (으)로 정함').join(', ') })) + '. 고쳐서 쓰는 것이면 verdict 를 "조정" 으로 두고 무엇을 고쳤는지 note 에 적음'] : [];
}
// 파일을 고치면 되는 잘못만 봄. 조사가 모자란 것은 lfmLack 이 봄
function checkMasters(d, final) {
  if (isFailed(d.masters)) return checkFailedLfm(d);
  if (filled(d.masters) || d.unproved) return [];
  const rows = list(d.masters);
  if (!rows.length) return final && !canCallLfm(d) ? ['masters 가 비어 있음. 조사하지 못한 까닭을 문장으로 적음'] : [];
  if (rows.some(isFailed)) return ['masters 에 M-n 줄과 failed 를 함께 적지 않음. lfm 의 결과가 있으면 failed 줄을 지움'];
  const known = d.items.map((i) => i.n);
  const lost = rows.filter(isObject).flatMap((r) => list(r.items).filter((n) => known.indexOf(n) < 0).map((n) => 'masters 의 ' + r.m + ': 항목에 없는 번호 ' + n)
    .concat(neverOpened(r, d).map((url) => 'masters 의 ' + r.m + ': ' + url + ' 은(는) 세션 기록에 연 자취가 없음. 지금 열어 그 관행이 적힌 대목을 읽거나 그 줄을 지움'), sayRefusing(r, d)));
  return lost.concat(sharedItem(rows.filter(isObject), d), rows.filter((r) => !isObject(r) || !filled(r.m) || VERDICTS.indexOf(r.verdict) < 0 || !(list(r.items).length || filled(r.note)))
    .map((r) => 'masters 의 ' + ((r && r.m) || '이름 없는 줄') + ': ' + (r && VERDICTS.indexOf(r.verdict) >= 0 && filled(r.m) ? 'items(반영한 번호)와 note(까닭)가 모두 비어 있음' : 'm(M-n)이나 verdict(적용, 조정, 제외 가운데 하나)가 없거나 틀림') + '. 반영한 번호를 items 에, 반영한 항목이 없으면 까닭을 note 에 적음'));
}
// lfm 이 연 곳. 세션 기록에 lfm 을 하는 동안 연 것으로 나온 주소는 masters 에 없어도, 인터뷰 항목의 조사에 다시 써도 셈.
// 다만 masters 에 연 곳을 적었으면, 거기 없고 항목의 조사에만 쓴 주소는 세지 않음. lfm 을 하다 연 법령 쪽을 세어 두 곳만 연 lfm 이 지나간 세션이 있음.
// 기록의 주소에는 물음표 뒤가 없어 빼고 견줌. 기록에 없는 주소는 항목의 조사에도 쓴 것이면 세지 않음(shared). 항목을 조사한 주소를 lfm 이 연 곳이라고 적은 세션이 있음
// 기록에서 아는 것은 쪽이 왔다는 것까지임. 메뉴만 온 쪽을 "본문을 받음" 으로 적어 보낸 세션이 있음
const asPages = (pages) => pages && pages.map((p) => (p.result === '본문을 받음' ? Object.assign({}, p, { result: '쪽을 받음' }) : p));
function lfmTried(d) {
  const key = (r) => pathKey(r.url), log = asPages(lfmPages(process.env)), seen = (log || []).map(key);
  const mine = d.research.filter((r) => r.items.length).flatMap((r) => r.opened).map(String), own = mine.map(addressKey), used = mine.map(pathKey);
  const all = isFailed(d.masters) ? list(d.masters.opened).filter(isObject) : [], absent = d.visited ? all.filter((r) => !SUMMARY_ONLY.test(r.result) && isAddress(r.url || '') && !inLog(d.visited, r.url) && !isSaved(d, r.url)) : [];
  const told = all.filter((r) => absent.indexOf(r) < 0), names = told.map(key);
  const counts = (p) => names.indexOf(key(p)) < 0 && !(told.length && used.indexOf(key(p)) >= 0);
  const rows = told.filter((r) => seen.indexOf(key(r)) >= 0 || own.indexOf(addressKey(String(r.url))) < 0);
  const glimpsed = rows.filter((r) => SUMMARY_ONLY.test(r.result) && seen.indexOf(key(r)) < 0);
  return { log, glimpsed, absent, shared: told.filter((r) => rows.indexOf(r) < 0), opened: rows.filter((r) => glimpsed.indexOf(r) < 0).concat((log || []).filter(counts)) };
}
// 하지 않은 검색을 했다고 적은 까닭인지
const claimsSearch = (d, why) => d.unsearched && /검색/.test(why) && !ADMITS_NO_SEARCH.test(why);
// lfm 을 부를 수 있는데 조사가 모자라면 그 내용, 아니면 null. 세 곳을 열었어도, 하지 않은 검색을 까닭으로 적었거나(unhunted) lfm 의 작업 폴더를 clean 없이 지웠으면(d.dropped) 마친 것이 아님
function lfmLack(d) {
  if (!canCallLfm(d) || hasRows(d)) return null;
  const m = d.masters, tried = lfmTried(d), count = new Set(tried.opened.map((r) => addressKey(String(r.url)))).size;
  const why = String((isFailed(m) ? m.failed : filled(m) ? m : '') || '').replace(/^전문가 작업 방식 조사 못 함:\s*/, '');
  const unhunted = claimsSearch(d, why), over = isOver(d, why);
  if (d.unproved) return Object.assign(tried, { why, count, unhunted, over, dropped: d.dropped, unproved: true });
  if (count >= LFM_MIN && filled(why) && !NOT_TRIED.test(why) && !unhunted && !over && !d.dropped) return null;
  return Object.assign(tried, { why, count, unhunted, over, dropped: d.dropped });
}
// ---------- 검사: 사용자의 말 ----------

const split = (s) => String(s).split(/(?<=[.!?。])\s+|\n+/).map((t) => t.trim()).filter((t) => /\p{L}/u.test(t));
const sentences = (d) => d.replies.flatMap(split).concat(split(d.confirmed || '').filter((s) => !CONFIRMS_ALL.test(s) && !CLOSES.test(s.replace(/[.!?。]+$/, ''))));
// 세션 기록에 있는 사용자의 말인지. 앞의 실행에서 확인한 말(d.spoken)도 셈. 새 세션에서 이어 가면 그 기록에는 앞의 답이 없음. 기록이 없으면 가리지 않음
const plainWord = (s) => letters(String(s).normalize('NFC'));
const isSpoken = (s, d) => !d.words || [d.words.join(' ')].concat(d.spoken).some((w) => plainWord(w).indexOf(plainWord(s)) >= 0);
const spoken = (d) => sentences(d).filter((s) => isSpoken(s, d));
// 바꿔 쓴 말("가정 전부 읽음")이 사용자의 말로 확정 글에 실린 세션이 있음
function unspoken(d) {
  const from = (where, text) => split(text || '').filter((s) => !isSpoken(s, d)).map((s) => where + ' "' + s + '"');
  return d.replies.flatMap((s) => from('replies', s)).concat(from('confirmed', d.confirmed), d.live.filter(isP).flatMap((i) => from('#' + i.n + ' 의 said', i.said)));
}
function checkSpoken(d) {
  const made = unspoken(d);
  return made.length ? ['사용자가 하지 않은 말이 사용자의 말로 적혀 있음(세션 기록에 없음): ' + made.join(', ') + '. 바꿔 쓰거나 줄이지 말고 사용자가 보낸 글을 그대로 옮김. 마지막으로 보낸 글: "' + cell(d.words[d.words.length - 1]).slice(0, 600) + '"'] : [];
}
// 끝까지 고치지 않은 말은 사용자의 말로 싣지 않음
function dropUnspoken(d) {
  const made = (text) => split(text || '').some((s) => !isSpoken(s, d));
  if (made(d.confirmed)) d.confirmed = '';
  d.items.filter((i) => made(i.said)).forEach((i) => { i.said = ''; });
  d.heard = d.heard.filter((r) => !made(r.said));
}
// 사용자가 가정을 통째로 확인했는데 confirmed 가 비어 "확인했다는 말은 없음" 이라고 적은 글이 나간 세션이 있음
function adoptConfirm(d, o) {
  if (!o.final || o.auto || filled(d.confirmed)) return;
  const said = d.replies.concat(d.words ? d.words.slice(-1) : []).flatMap(split).filter((s) => CONFIRMS_ALL.test(s) && !/없으면/.test(s) && isSpoken(s, d));
  d.confirmed = Array.from(new Set(said)).join(' ');
}
// 한 문장을 여러 조각으로 나눠 적어도 되고, 여러 문장을 한 줄에 적어도 됨
function isHeard(sentence, heard) {
  const whole = letters(sentence);
  let left = whole;
  for (const said of heard.map((r) => letters(r.said || '')).filter(Boolean)) left = said.indexOf(left) >= 0 ? '' : left.replace(said, '');
  return left !== whole && left.length <= 3;
}
function checkHeardRow(r, d, all) {
  const where = 'heard 의 "' + cell(r.said) + '": ', known = d.items.map((i) => i.n), lost = r.items.filter((n) => known.indexOf(n) < 0);
  if (!filled(r.said) || all.indexOf(letters(r.said)) < 0) return [where + 'replies 에 없는 말임. said 는 사용자의 문장을 그대로 옮김'];
  if (lost.length) return [where + '항목에 없는 번호 ' + lost.join(', ')];
  if (!r.items.length && !filled(r.note)) return [where + 'items(대응하는 번호)도 note 도 없음'];
  const guessed = DELEGATES.test(r.said) ? [] : d.live.filter((i) => r.items.indexOf(i.n) >= 0 && i.how === HOW[1]).map((i) => i.n);
  return guessed.length ? [where + refs(guessed) + ' 의 how 가 "추천" 임. 사용자가 정한 말이면 decided 를 그 말대로 고치고 how 를 "사용자 답변" 으로 바꿈. 그 항목을 말한 것이 아니면 번호를 뺌'] : [];
}
const missing = (missed) => (missed.length ? ['사용자의 말 가운데 heard 에 없는 문장 ' + missed.length + '개: ' + missed.map((s) => '"' + s + '"').join(', ') + '. 문장마다 {"said": "<문장>", "items": [<번호>]} 를 더함. '
  + '묻지 않은 것에 대한 말이면 그것을 새 번호의 항목(kind P, how "사용자 답변")으로 더하고 그 번호를 적음. 정할 내용이 없는 말만 items 대신 "note": "인사", "맡김", "마무리" 가운데 하나를 적음'] : []);
// 묻지 않은 것에 대한 말("첫 판에 통계는 필요 없어")이 항목에도 답에도 남지 않은 세션이 있음
function checkHeard(d, record, o) {
  const closed = d.live.filter((i) => isP(i) && HOW.indexOf(i.how) >= 0), answered = record && !o.auto;
  if (answered && !d.replies.some(filled) && (closed.length || (o.final && !filled(d.confirmed)))) {
    return ['replies 가 비어 있음. 사용자가 답으로 보낸 글 전체를 줄이지 않고 그대로 적음: "replies": ["<보낸 글 전체>"]. 그 글의 문장마다 heard 에 {"said": "<문장>", "items": [<대응하는 번호>]} 를 적음'];
  }
  const all = letters(d.replies.concat(d.confirmed || '').join(''));
  const unsaid = answered ? closed.filter((i) => i.how === HOW[0] && !filled(i.said) && !d.heard.some((r) => r.items.indexOf(i.n) >= 0)).map((i) => i.n) : [];
  return d.heard.flatMap((r) => checkHeardRow(r, d, all)).concat(missing(spoken(d).filter((s) => !isHeard(s, d.heard))),
    unsaid.length ? [refs(unsaid) + ' 의 how 가 "사용자 답변" 인데 그렇게 답한 문장이 heard 에 없음. 그 문장의 items 에 번호를 더하거나, 사용자가 말하지 않았으면 how 를 "추천" 으로 바꿈'] : []);
}
function checkFinal(d) {
  return d.live.filter((i) => isOpen(i) && !filled(i.stuck)).map((i) => ref(i.n) + ' 아직 열린 질문임. 답이나 추천으로 닫고 decided 와 how 를 적음. 더 물을 차례면 ask 를 씀. 진전 없이 멈추는 것이면 stuck 에 닫히지 않는 까닭을 적음');
}
// 같은 잘못은 번호를 묶어 한 줄로 냄
function grouped(found) {
  return Array.from(new Set(found.map((f) => f.say))).map((s) => refs(found.filter((f) => f.say === s).map((f) => f.n)) + ' ' + s);
}
function checkEach(d, record, o) {
  const assumed = record ? record.assumed : [];
  return d.live.flatMap((i) => checkShape(i)
    .concat(isP(i) ? checkDecision(i, o.auto) : checkAssumption(i), checkMoved(i, assumed, d.heard), checkStale(i, d), checkLawFollower(i), checkEvidence(i, d), checkCandidate(i, d), checkFit(i, d), checkLaw(i, d))
    .map((s) => ({ n: i.n, say: s })));
}
function checkAll(d, record, o, each) {
  return checkNumbers(d, record).concat(d.lost.filter((k) => !(k.type === 'row' && (sentAs(d, k.n) || (record && record.first.indexOf(k.n) >= 0)))).map((k) => { d.says.set(k, lostSay(k, d)); return d.says.get(k); }), record ? [] : checkRepo(d), checkNoWeb(d, o), checkResearch(d), checkVisits(d), checkBodies(d), checkClaims(d), record ? [] : checkKept(d), grouped(each), checkMasters(d, o.final), checkSpoken(d), checkHeard(d, record, o), o.final ? checkFinal(d) : []);
}

// ---------- 글 ----------

const cell = (v) => String(v === undefined || v === null ? '' : v).replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '\\|').trim();
const part = (title, lines) => ['## ' + title, ''].concat(lines, ['']);
const table = (head, rows) => ['| ' + head.join(' | ') + ' |', '|' + head.map(() => '---|').join('')]
  .concat(rows.map((r) => '| ' + r.map(cell).join(' | ') + ' |'));

function measure(d, record, threshold) {
  const total = d.live.length, open = d.live.filter(isOpen), start = record ? record.first : d.items.map((i) => i.n);
  return {
    total, open, threshold, wrong: d.wrong.length,
    allowed: Math.floor((total * threshold) / 100),
    rate: open.length + '/' + total + ' = ' + ((open.length * 100) / (total || 1)).toFixed(1) + '%',
    limit: '임계값 ' + threshold + '%' + (threshold === 3 ? '' : ', 기본 3% 에서 바꿈'),
    first: start.length,
    added: d.items.map((i) => i.n).filter((n) => start.indexOf(n) < 0),
    removed: d.items.filter((i) => filled(i.removed)),
    revived: d.revived
  };
}
function moves(m) {
  return '처음 ' + m.first + ', 루프 중 추가 ' + m.added.length + (m.added.length ? ': ' + refs(m.added) : '')
    + ', 삭제 ' + m.removed.length + (m.removed.length ? ': ' + m.removed.map((i) => '#' + i.n + ' "' + cell(i.text) + '" ' + (sameAs(i) ? '겹침(' : '범위 밖(') + cell(i.removed) + ')').join(', ') : '')
    + (m.revived.length ? ', 빠진 것을 되살림 ' + m.revived.length + ': ' + refs(m.revived) : '');
}
// 돌려보내도 고쳐지지 않은 잘못. 첫 문장만, 파일의 칸 이름은 사용자가 아는 말로 옮김
const PLAIN = { basis: '근거', research: '조사 표', opened: '연 곳', result: '조사 결과', masters: '전문가 작업 방식', replies: '사용자의 답을 옮긴 칸', heard: '답을 문장마다 옮긴 칸', decided: '정한 내용', how: '정한 방법', text: '항목의 글', kind: '분류', noWeb: '웹을 열지 못한 까닭' };
const plain = (s) => cell(s.split(/\. (?=\S)/)[0]).replace(/(?<![\w"/.])[a-zA-Z]+(?![\w"/.])/g, (w) => (Object.prototype.hasOwnProperty.call(PLAIN, w) ? PLAIN[w] : w));
const wrongPart = (d) => (d.wrong.length ? [''].concat(part('확인하지 못한 것', ['검사에서 걸린 채 남은 것임. 여기에 든 번호는 확정이 아님', ''].concat(d.wrong.map((s) => '- ' + plain(s)))).slice(0, -1)) : []);
// 웹을 열지 않은 조사에서, 법이나 표준이 정할 수 있는데 출처를 보지 않은 줄. 사용자가 답한 것은 아님
const isUnsourced = (i, d) => d.unopened && i.how !== HOW[0] && ((i.kind === 'I' && UNREAD.test(i.basis)) || Boolean((lawWord(i, d) || {}).strong) || STANDARD.test(wordsOf(i)));
const unsourced = (d) => d.live.filter((i) => isUnsourced(i, d));
const sure = (d, i) => (d.unsure.indexOf(i.n) < 0 && !isUnsourced(i, d) ? '' : UNSURE);
const found = (rows) => rows.map((r) => cell(r.url) + ' ' + cell(r.result)).join(', ');
// 연 곳의 수. 두 쪽만 열고 "3곳을 채우지 못함" 이라고만 적은 글이 나간 세션이 있어 수를 드러냄
function countOf(rows) {
  const pages = new Set(rows.map((r) => addressKey(String(r.url)))).size, sites = openedHosts([{ opened: rows.map((r) => r.url) }]).length;
  return '연 곳 ' + pages + '곳' + (sites && sites < pages ? '(서로 다른 사이트 ' + sites + '곳)' : '');
}
// 조사를 마치지 못한 까닭. 하지 않은 검색을 했다거나 연 것보다 많이 열었다고 적은 글은 싣지 않고 기록의 사실로 바꿈
const reason = (d, why) => (claimsSearch(d, why) ? NO_SEARCH : cell(honest(d, why)).replace(/\.$/, ''));
// 까닭이 말하지 않으면 전문가 그룹의 쪽을 열지 않은 사실을 더함
const noneLine = (d, lack) => (d.groups && !d.groups.length && !lack.count && reason(d, lack.why).indexOf(NOT_OPENED) < 0 ? [NOT_OPENED] : []);
// 까닭이 검색을 말하지 않으면 하지 않은 사실을 글의 끝에 더함
const huntLine = (d, why) => (d.unsearched && !/검색/.test(why) ? [NO_SEARCH] : []);
const UNPROVED = '전문가 작업 방식 조사 못 함: 조사 결과가 나온 기록이 없음. 적혀 있던 관행은 검사를 거친 결과가 아니라 싣지 않음';
// 조사가 모자란 채 나가는 글에는 그 사실과 연 곳을 언제나 적음
function lackLines(d, lack, final) {
  return ['조사를 ' + (lack.why || lack.count || lack.unproved ? '마치지 못함' : '하지 않음') + (final ? '' : '. 요구사항을 마치기 전에 더 조사함')].concat(
    lack.unproved ? UNPROVED : [],     lack.why ? '까닭: ' + reason(d, lack.why) : [], noneLine(d, lack),
    lack.count ? countOf(lack.opened) + ': ' + found(lack.opened) : [],
    lack.absent.length ? '적혀 있으나 연 기록이 없는 곳: ' + lack.absent.map((r) => cell(r.url)).join(', ') : [],
    lack.shared.length ? '항목을 조사하며 이미 연 곳: ' + lack.shared.map((r) => cell(r.url)).join(', ') : [],
    lack.glimpsed.length ? '검색 요약만 본 곳: ' + lack.glimpsed.map((r) => cell(r.url)).join(', ') : [], lack.why || lack.count ? huntLine(d, lack.why) : []);
}
// 마지막 글에는 모델이 적은 까닭 대신 세션 기록에서 센 주소와 결과를 적음. 기록이 없는 실행만 적힌 것을 씀
function lackFacts(d, lack) {
  const pages = asPages(openedPages(process.env, d.mark)), own = d.research.flatMap((r) => r.opened).map(pathKey);
  const head = ['조사는 마치지 못함. 이 요구사항에 반영한 전문가 작업 방식은 없음'].concat(lack.unproved ? UNPROVED : []);
  if (!pages) return head.concat(lackLines(d, lack, true).slice(1), '연 주소는 항목 파일에 적힌 것임. 이 실행은 세션 기록이 없어 확인하지 못함');
  const rest = pages.filter((p) => own.indexOf(addressKey(p.url)) < 0), more = rest.length - PAGES_MAX;
  if (!rest.length) return head.concat('항목 조사에 쓴 주소 밖에 연 곳: 없음', huntLine(d, ''));
  return head.concat('항목 조사에 쓴 주소 밖에 연 곳 ' + rest.length + '곳 가운데 쪽을 받은 곳 ' + rest.filter((p) => p.ok).length + '곳(찾던 글이 그 쪽에 있었는지는 세지 않음): '
    + rest.slice(0, PAGES_MAX).map((p) => cell(p.url) + ' (' + cell(p.result) + ')').join(', ') + (more > 0 ? ' 외 ' + more + '곳' : ''), huntLine(d, ''));
}
// 전문가 작업 방식을 조사하지 못했으면 그 까닭과 연 곳. 조사했으면 빈 배열
function noMasters(d, final) {
  const m = d.masters, lack = lfmLack(d);
  if (lack) return (final ? lackFacts(d, lack) : lackLines(d, lack, false)).map((s) => '- ' + s);
  if (!isFailed(m)) return filled(m) ? ['- ' + cell(m)] : [];
  const told = list(m.opened).filter(isObject), opened = told.length || !canCallLfm(d) ? told : lfmTried(d).opened;
  return ['- 전문가 작업 방식 조사 못 함: ' + reason(d, m.failed)].concat(opened.length ? '- ' + countOf(opened) + ': ' + found(opened) : [], huntLine(d, m.failed).map((s) => '- ' + s));
}
function researchPart(d) {
  const notes = (r) => (unopenedOf(r, d).length ? ' (열지 않음: ' + unopenedOf(r, d).join(', ') + ')' : '') + (emptyOf(r, d).length ? ' (본문 확인 못 함: 받은 글에 본문이 없음)' : '') + (cannotDeny(r, d) ? ' (받아 둔 글이 없어, 없다는 것은 확인하지 못함)' : foundFor(r, d));
  const rows = d.research.map((r) => [r.items.join(', ') || '-', openedOf(r, d).join(', ') || '연 것 없음', cell(r.result) + notes(r)]), lack = noMasters(d);
  return part('조사 (질문을 내기 전에 연 것)', [].concat(d.noWeb || [], d.noWeb && rows.length ? '' : [], rows.length ? table(['항목', '연 주소나 파일', '결과'], rows) : []))
    .concat(lack.length ? part('전문가 작업 방식', lack) : []);
}
// 법 항목 때문에 연 것. 주소나 결과가 법을 말하거나, 그 줄의 항목이 모두 법 항목임. 여러 항목을 묶은 줄의 판매사 글이 법의 근거에 "연 곳" 으로 붙은 세션이 있음
const LAW_PAGE = /(?<!방)법|시행령|시행규칙|조례|고시|조문|제\s*\d+\s*조|law|legis|statut/i;
function openedForLaw(i, d) {
  const isLaw = (n) => d.items.some((k) => k.n === n && !isP(k) && LAW_PAGE.test(k.text + ' ' + k.basis));
  return d.research.filter((r) => r.items.indexOf(i.n) >= 0).map((r) => ({ opened: openedOf(r, d).filter((s) => LAW_PAGE.test(addressKey(s)) || LAW_PAGE.test(r.result) || r.items.every(isLaw)) }));
}
// 본문을 확인하지 못한 법이면, 연 곳과 근거에 이름만 적고 열지 않은 곳을 가름
function basisOf(i, d) {
  const cut = cutOut(i, d);
  if (cut.length) return i.basis + ' (줄인 대목: ' + cut.map((gap) => '“' + gap + '”').join(', ') + ')';
  if (i.kind !== 'I' || !UNREAD.test(i.basis)) return i.basis;
  const opened = openedHosts(openedForLaw(i, d));
  const all = openedHosts(d.research.map((r) => ({ opened: openedOf(r, d) })));
  const not = hostsIn(i.basis).filter((h) => all.indexOf(h) < 0);
  return i.basis.replace(/[.\s]+$/, '') + '. 연 곳: ' + (opened.join(', ') || '없음') + (not.length ? '. 열지 않은 곳: ' + not.join(', ') : '');
}
function assumptionPart(title, d) {
  const rows = d.live.filter((i) => !isP(i)).map((i) => [i.n, i.text, cell(i.kind) + sure(d, i), (i.kind === 'E' && i.url ? i.url + ' ' : '') + cell(basisOf(i, d))]);
  return part(title, rows.length ? table(['#', '가정', '분류', '근거'], rows) : ['없음']);
}
// 하위 법령을 열지 못한 채 정한 법 항목. 법이 정한 값이 있을 수 있음을 사용자에게 드러냄
const lowerUnread = (i, d) => isP(i) && filled(i.notLaw) && lawWord(i, d) !== null && (rowsOf(i, d).some((r) => LOWER_UNREAD.test(r.result)) || (!isAnswered(i, d) && lawWord(i, d).strong && !d.noWeb && (unreadLower(i, d) || {}).untried === true));
function decidedPart(d) {
  // 견주기를 거치지 않은 말은 옮긴 항목 옆에 그대로 보여, 틀리게 옮긴 것을 사용자가 알아보게 함
  const said = (i) => (filled(i.said) ? i.said : d.unseen.filter((r) => r.items.indexOf(i.n) >= 0).map((r) => r.said).join(', '));
  const rows = d.live.filter((i) => isP(i) && !isOpen(i)).map((i) => [i.n, i.text, i.decided, i.how + (lowerUnread(i, d) ? ' (하위 법령은 확인하지 못함)' : '') + (said(i) ? '("' + said(i) + '")' : '') + sure(d, i)]);
  return part('정한 것', rows.length ? table(['#', '물음', '정한 내용', '정한 방법'], rows) : ['없음']);
}
function talkPart(d) {
  const rows = d.heard.filter((r) => !r.items.length && EMPTY_TALK.indexOf(String(r.note).trim()) < 0);
  return rows.length ? part('항목으로 옮기지 않은 말', rows.map((r) => '- "' + cell(r.said) + '": ' + cell(r.note))) : [];
}
// 물음에 이은 조사 줄이 그 물음을 조사한 것인지. 입력칸 지침의 제목만 받은 줄을 결재선과 반차의 번호에 이어 "조사에서 답 없음" 이 붙은 세션이 있음.
// 주소 하나를 열어 본문을 받지 못했거나, 결과의 낱말이 물음과 하나도 겹치지 않으면 아님. 답이 없었다고 적은 줄은 그대로 믿음
function looksInto(r, i, d) {
  if (admits(r) && r.opened.length === 1) return false;
  const said = stems(r.result), asked = stems(i.text);
  return /없[음었다]|않/.test(r.result) || said.length < 3 || said.some((w) => asked.indexOf(w) >= 0) || r.opened.some((s) => { const page = savedText(d, s).toLowerCase(); return asked.some((w) => page.indexOf(w) >= 0); });
}
function askMark(i, d) {
  const rows = rowsOf(i, d).filter((r) => openedOf(r, d).length);
  if (overlooked(i, d)) return ' [P, 받은 조문에 관련 문장이 있음]';
  if (lowerUnread(i, d)) return ' [P, 하위 법령을 확인하지 못함]';
  if (rows.length && rows.every((r) => cannotDeny(r, d))) return ' [P, 조문을 받아 두지 않아 답이 있는지 확인 못 함]';
  return !rows.length ? ' [P]' : rows.some((r) => looksInto(r, i, d)) ? ' [P, 조사에서 답 없음]' : ' [P, 조사하지 않음]';
}
function askText(d, m) {
  const asks = m.open.map((i) => '- **' + ref(i.n) + '** ' + cell(i.text) + askMark(i, d));
  const left = m.allowed ? '미해결 ' + m.allowed + '개까지 통과' : '항목 ' + m.total + '개라 ' + m.threshold + '% 는 미해결 0개를 뜻함';
  return researchPart(d).concat(
    d.live.some((i) => isP(i) && !isOpen(i)) ? decidedPart(d) : [], talkPart(d),
    assumptionPart('가정 (틀린 것만 짚어주세요)', d),
    part('질문 (답이 필요합니다)', asks.length ? asks : ['없음. 가정에 틀린 것이 없으면 그대로 확정합니다']),
    ['**모호도 ' + m.rate + '** (' + m.limit + '. ' + left + ')'],
    m.added.length || m.removed.length || m.revived.length ? ['', '항목 ' + m.total + '개 (' + moves(m) + ')'] : [], wrongPart(d));
}
function mastersPart(d) {
  const lack = noMasters(d, true), text = (n) => '#' + n + ' "' + cell((d.items.find((i) => i.n === n) || {}).text) + '"';
  const used = (r, not) => list(r.items).filter((n) => !not.some((x) => x.n === n)).map(text);
  const line = (r, not = refusing(r, d)) => '- ' + cell(r.m) + ' ' + cell(r.verdict) + ': ' + [r.practice, r.note].filter(filled).map(cell).join('. ')
    + (used(r, not).length ? ' (반영 ' + used(r, not).join(', ') + ')' : '') + not.map((x) => ' (#' + x.n + ' 은(는) "' + x.said + '" (으)로 정해 이 관행을 따르지 않음)').join('');
  return part('전문가 작업 방식', lack.length ? lack : list(d.masters).filter(isObject).map((r) => line(r)).concat(d.owed ? '- ' + d.owed : []));
}
function breakdown(d, m) {
  const ns = (f) => d.live.filter(f).map((i) => i.n);
  const some = (name, at) => name + ' ' + at.length + (at.length ? ': ' + refs(at) : '');
  const unread = ns((i) => i.kind === 'I' && UNREAD.test(i.basis));
  const auto = ns((i) => isP(i) && i.how === AUTO_HOW);
  const closed = HOW.map((how) => some(how, ns((i) => isP(i) && i.how === how)))
    .concat(auto.length ? some(AUTO_HOW, auto) : [], m.open.length ? some('미해결', m.open.map((i) => i.n)) : []);
  return 'E ' + ns((i) => i.kind === 'E').length + ' (URL 첨부) / I ' + ns((i) => i.kind === 'I').length
    + ' (추론 표시' + (unread.length ? '. ' + some('본문 확인 못 한 법', unread) : '') + ') / P ' + ns(isP).length + ' (' + closed.join(', ') + ')';
}
// 고치지 않은 것과 확인한 것은 다름
function assumptionTitle(d, auto) {
  if (d.live.every(isP)) return '가정';
  if (filled(d.confirmed)) return '가정 (사용자가 확인함: "' + cell(d.confirmed) + '")';
  return auto ? '가정 (사람이 확인하지 않음)' : '가정 (사용자가 고치지 않음. 확인했다는 말은 없음)';
}
const isPassed = (m) => !m.wrong && m.open.length * 100 <= m.threshold * m.total;
// 사용자가 확인을 마친 뒤의 글은 머리와 끝 물음까지 채워, 모델이 새로 쓸 것이 없게 함
const isClosing = (d, o) => o.final && filled(d.confirmed) && !o.nested && !o.auto;
function closing(d, m, text) {
  const count = (f) => d.live.filter(f).length;
  const unread = d.live.filter((i) => i.kind === 'I' && UNREAD.test(i.basis)).map((i) => i.n);
  const head = (isPassed(m) ? '요구사항 확정' : '요구사항 미확정') + ': 전체 ' + m.total + '개 (' + HOW.map((how) => how + ' ' + count((i) => isP(i) && i.how === how)).join(', ')
    + ', 확인받은 가정 ' + count((i) => !isP(i)) + ', 미해결 ' + m.open.length + ')';
  const lower = d.live.filter((i) => lowerUnread(i, d)).map((i) => i.n);
  const left = (unread.length ? ['- ' + refs(unread) + ': 법의 본문을 확인하지 못함'] : []).concat(lower.length ? '- ' + refs(lower) + ': 하위 법령을 확인하지 못함' : [], lfmLack(d) || d.owed ? '- 전문가 작업 방식: 조사를 마치지 못함' : []);
  return [head, ''].concat(text, left.length ? ['', '## 구현 전에 확인할 것', ''].concat(left) : [], isPassed(m) ? ['', '이 요구사항으로 구현할까요?'] : []);
}
// 웹을 열지 않은 사실과, 그래서 출처를 확인하지 못한 줄
const skipFacts = (d) => ['- ' + d.noWeb + (d.hunted ? '. 이 대화에 웹 검색 기록은 있으나 연 쪽이 없음' : '')].concat(unsourced(d).length ? '- 출처를 확인하지 못한 가정(법이나 표준이 정할 수 있음): ' + refs(unsourced(d).map((i) => i.n)) : []);
function finalText(d, m, auto) {
  const passed = isPassed(m);
  const verdict = !passed ? '미달 (' + [m.open.length ? '남은 항목 ' + refs(m.open.map((i) => i.n)) : '', m.wrong ? '확인하지 못한 것 ' + m.wrong + '건' : ''].filter(Boolean).join(', ') + ')' : auto ? '사람 확인 없음 (묻지 말라는 지시. 미해결은 임계값 이하)' : '통과';
  const short = lfmLack(d) || d.owed ? ' (전문가 작업 방식은 조사를 마치지 못함)' : '';
  return decidedPart(d).concat(talkPart(d), assumptionPart(assumptionTitle(d, auto), d), mastersPart(d), ['## 셈', '',
    '- 전체 항목: ' + m.total + ' (' + moves(m) + ')',
    '- 미해결: ' + m.open.length],
  m.open.map((i) => '  - ' + ref(i.n) + ' ' + cell(i.text) + ' (닫히지 않은 까닭: ' + (cell(i.stuck) || '적지 않음') + ')'),
  ['- 모호도: ' + m.rate + ' (' + m.limit + ')'], d.unopened ? skipFacts(d) : [],
  m.allowed ? [] : ['- 주의: 항목 ' + m.total + '개라 이 요청에서 ' + m.threshold + '% 는 "미해결 0개" 를 뜻함'],
  ['- 판정: ' + verdict + short, '- 내역: ' + breakdown(d, m)], wrongPart(d));
}

// ---------- 명령 ----------

// 받은 인자(given)를 명령에 붙이는 꼴
const flagWords = (given) => (given.threshold === undefined ? [] : ['--threshold', String(given.threshold)]).concat(SWITCHES.filter((k) => given[k]).map((k) => '--' + k), given.chain ? ['--chain', given.chain] : []);
function takeValue(o, key, text) {
  if (key === 'chain') {
    if (text && fs.existsSync(path.join(text, 'run.json'))) o.given.chain = path.resolve(text);
    else o.noRun = text || '없음';
  } else if (/^\d+(?:\.\d+)?%?$/.test(text) && parseFloat(text) < 100) o.given.threshold = parseFloat(text);
  else o.odd = text || '없음';
}
function parseArgs(argv) {
  const o = { given: {}, files: [], unknown: [] }, rest = argv.slice();
  while (rest.length) {
    const arg = rest.shift(), [, key, value] = /^--([^=]+)(?:=([^]*))?$/.exec(arg) || [];
    if (!key) o.files.push(arg);
    else if (SWITCHES.indexOf(key) >= 0) o.given[key] = value !== 'false';
    else if (VALUED.indexOf(key) < 0) o.unknown.push(arg);
    else {
      const text = value !== undefined ? value : rest[0] === undefined || /^--/.test(rest[0]) ? '' : rest.shift();
      takeValue(o, key, text);
    }
  }
  return o;
}
// 틀린 인자는 까닭과 함께, 그것만 고친 명령을 냄
function readArgs(name, argv) {
  const o = parseArgs(argv), files = name === 'new' ? [] : o.files.length === 1 ? o.files : ['<항목 파일>'], fixed = ': ' + again(name, files.concat(flagWords(o.given)));
  if (o.odd) throw new UsageError('--threshold 는 0 이상 100 미만의 수(예: --threshold 5). 받은 값: ' + o.odd, '잘못 옮긴 값이면 이 명령의 끝에 --threshold <수> 를 바로 적어 실행함. 사용자가 준 값 그대로면 기본 3% 로 이대로 실행하고 그 사실을 사용자에게 알림' + fixed);
  if (o.noRun) throw new UsageError('--chain 은 ultra-chain 의 실행 폴더(run.json 이 있는 곳)임. 받은 값: ' + o.noRun, '장부가 준 경로를 그대로 붙임. 그런 경로를 받지 않았으면 이대로 실행함' + fixed);
  if (o.unknown.length) throw new UsageError('알 수 없는 인자: ' + o.unknown.join(' ') + '. 받는 인자: ' + VALUED.concat(SWITCHES).map((k) => '--' + k).join(', '), '받는 인자를 잘못 적은 것이면 고치고, 아니면 그것만 빼고 다시 실행함' + fixed);
  if (name === 'new' && o.files.length) throw new UsageError('new 는 요청의 글이나 경로를 받지 않음: ' + o.files.join(' '), '그것을 빼고 다시 실행함' + fixed);
  if (name !== 'new' && o.files.length !== 1) throw new UsageError('항목 파일 하나가 필요함', 'new 가 낸 경로를 넣어 다시 실행함' + fixed);
  return o;
}
const keepFlags = (file, given) => { if (flagWords(given).length) fs.writeFileSync(sibling(file, '.flags.json'), JSON.stringify(given) + '\n'); };
// 앞 단계가 받은 인자를 이어 씀. 사용자가 답해 보수적 가정이 남지 않았으면 앞서 받은 --auto(묻지 말라는 지시)는 쓰지 않음
function recall(o, asked, d) {
  const at = sibling(o.files[0], '.flags.json'), saved = fs.existsSync(at) ? readJson(at, '받은 인자') : {};
  const talked = (d.replies.some(filled) || filled(d.confirmed)) && !d.live.some((i) => i.how === AUTO_HOW), now = Object.assign({}, saved, talked ? { auto: false } : {}, o.given);
  now.chain = now.chain || skippingRun(process.env, process.cwd());
  if (asked === 'ask') keepFlags(o.files[0], Object.assign({}, saved, o.given));
  Object.assign(o, { threshold: 3 }, now, { given: now });
  // 지운 것으로 보아야 조사를 보는 다른 검사도 함께 돎
  o.skipping = Boolean(o.chain) && skipsResearch(o.chain);
  d.unasked = /^조사(?:를|는)?\s*(?:안|하지\s*않)/.test(d.noWeb) && !o['no-research'] && !o.skipping;
  if (d.unasked) d.noWeb = '';
}
// 사용자가 --skip=research 를 준 연쇄(장부로 확인함)에서 웹을 열지 않은 조사면 그 사실로 맞춤. 적은 주소나 연 기록이 있으면 보통의 조사로 봄: 지어낸 주소는 거기서 걸림
function settleSkip(d, o) {
  Object.assign(d, { unopened: false, unlisted: [] });
  if (!o.skipping || (d.noWeb && !SAYS_SKIPPED.test(d.noWeb))) return;
  const { told, log, lfm, others } = webUse(d);
  d.unlisted = told ? [] : others;
  if (told || others.length) { d.noWeb = ''; return; }
  const studied = hasRows(d) || lfm.length > 0, hunt = searchesIn(process.env);
  Object.assign(d, { unopened: true, hunted: Boolean(hunt && hunt.words.length), noWeb: (studied ? '항목의 1차 출처를 웹에서 열지 않음' + BY_SKIP : SKIPPED) });
  if (log && isFailed(d.masters)) d.masters.opened = list(d.masters.opened).filter((r) => isObject(r) && inLog(log, String(r.url)));
  if (!studied && !filled(isFailed(d.masters) ? d.masters.failed : d.masters)) d.masters = '전문가 작업 방식 조사를 하지 않음' + BY_SKIP;
}
// { told: research 에 적은 웹 주소가 있음, log: 이 인터뷰에서 연 주소(기록이 없으면 null), lfm: 그 가운데 lfm 이 연 것, others: 나머지 }
function webUse(d) {
  const pages = openedPages(process.env, d.mark), lfm = (lfmPages(process.env) || []).map((p) => visitKey(p.url));
  return { told: d.research.some((r) => r.opened.some((s) => isAddress(String(s)))), log: pages && pages.map((p) => visitKey(p.url)), lfm, others: (pages || []).filter((p) => lfm.indexOf(visitKey(p.url)) < 0).map((p) => p.url) };
}
// 장부가 마지막 보고의 "사람이 볼 것" 에 싣도록 실행 폴더에 남김. 웹을 연 결과면 앞의 것을 지움
function noteRun(d, o) {
  const at = path.join(o.chain, '.interview.json');
  if (!d.unopened) return forget(at);
  return fs.writeFileSync(at, JSON.stringify({ noWeb: d.noWeb, unchecked: unsourced(d).map((i) => ({ n: i.n, text: cell(i.decided ? i.text + ': ' + i.decided : i.text) })) }) + '\n');
}
function say(lines) { process.stdout.write(lines.join('\n') + '\n'); }
// 앞서 통과한 글이 남아 있으면 고치지 않은 옛 글을 보낼 수 있어 먼저 지움
function forget(file) { try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } }

// 스크립트가 옮긴 줄. 항목 파일은 고치지 않으므로, 다음 차례에 값을 지어 정하지 않게 알림
const movedNote = (d) => (d.moved.length ? ['[알림] ' + refs(d.moved) + ': 법이 정하는 기간인데 조문을 읽지 못해, 묻지 않고 법을 따르는 가정으로 옮겨 냈음. 다음 실행도 그렇게 냄. 조문을 받아 읽었거나 사용자가 값을 말했을 때만 고침. 항목 파일의 그 줄은 이것으로 바꿈: ' + d.items.filter((i) => d.moved.indexOf(i.n) >= 0).map(AS_SENT).join(', ')] : []);
// 글에만 있고 항목 파일에는 없는 줄. 알리지 않으면 다음 턴에 그 번호가 사라지거나 다른 물음에 쓰임
const mendedNote = (d) => (d.mended.length ? ['[알림] 스크립트가 되살리거나 번호를 옮기거나 조문의 가정으로 바꾼 줄은 항목 파일에 없음. 다음에 항목 파일을 고칠 때 같은 번호의 줄을 이것으로 맞춤: ' + d.mended.map(AS_SENT).join(', ')] : []);
// 글에 바꿔 실은 까닭. 알리지 않으면 글 아래에 더하는 말에 틀린 수가 다시 나감
const honestNote = (d) => (isFailed(d.masters) && (d.recounted || isOver(d, d.masters.failed)) ? ['[알림] masters 의 failed 가 기록과 달라 센 사실로 바꿔 실었음. 글 아래에 더하는 말에도 열지 않은 곳을 열었다거나 열지 못했다고 적지 않음. 항목 파일의 failed 는 이것으로 바꿈: ' + JSON.stringify(honest(d, d.masters.failed))] : []);
// 할 일은 글 뒤에 둠. 앞에 두면 긴 글을 읽는 사이에 잊고 줄여 다시 쓴 세션이 있음.
// 안쪽 스킬이 글을 답으로 보내고 턴을 끝내면 부른 스킬이 거기서 멈춤
function wrap(d, o, file, out, text) {
  const goOn = '이 글을 답으로 보내고 턴을 끝내지 않음. 글은 ' + out + ' 에 있음. 부른 스킬이 정한 파일이 있으면 거기로 옮기고, 같은 턴에서 바로 그 스킬의 다음 단계를 시작함';
  if (o.nested) return ['[넘길 글]'].concat(text, '[넘길 글 끝]', movedNote(d), mendedNote(d), honestNote(d), '[이어 갈 일] ' + goOn);
  const send = '사용자는 이 출력을 보지 못함. 두 표지 사이의 줄을 모두 그대로, 표의 칸과 주소와 언어도 그대로 지금 ' + (isClosing(d, o) ? '마지막 답으로 보내고 턴을 끝냄' : '답으로 보냄')
    + '. 빼거나 바꾸거나 요약하는 줄이 없음. 더할 말은 그 아래에 한두 줄만, 번호와 값과 정한 방법은 위에 적힌 대로만. 항목 파일이 바뀌었다는 알림은 이 대화의 명령이 고친 것이라 적지 않음. 한글이 깨져 보이면 이 파일을 파일 도구로 읽음: ' + out;
  const words = flagWords(o.given), later = words.length ? ': ' + again('final', [file].concat(words)) : '';
  const next = o.early ? ['[다음 차례] ask 로 낸 글이 없어 마지막 글 대신 질문 턴의 글을 냈음. 사용자가 가정을 훑고 답한 뒤에 final 을 실행함' + later]
    : !o.final && later ? ['[다음 차례] 사용자가 답하면 반영하고, 열린 질문이 없으면 받은 인자대로 실행함' + later] : o.auto ? ['[이어 갈 일] 다른 스킬이 불렀으면 ' + goOn]
    : o.final && !isClosing(d, o) ? ['[다음 차례] 사용자가 확인하거나 마무리하라고 하면 그 말을 ' + file + ' 의 confirmed 에 적고, 이 final 명령을 다시 실행해 나온 글을 보냄. 요약을 새로 쓰지 않음'] : [];
  return ['[보낼 글]'].concat(text, '[보낼 글 끝]', movedNote(d), mendedNote(d), honestNote(d), next, '[지금 할 일] ' + send);
}
function remember(d, record, file) {
  const assumed = (record ? record.assumed : []).concat(d.live.filter((i) => !isP(i)).map((i) => i.n));
  const next = { first: record ? record.first : d.items.map((i) => i.n), assumed: Array.from(new Set(assumed)) };
  fs.writeFileSync(sibling(file, '.first.json'), JSON.stringify(next) + '\n');
}

// 거절할 때는 할 일을 하나만 냄. 여러 안내가 겹쳐 나오자 스크립트를 두고 글을 손으로 쓴 세션이 있음
const again = (name, argv) => 'node "' + fileURLToPath(import.meta.url) + '" ' + [name].concat(argv.map((a) => (/^--|^[\d.]+%?$/.test(a) ? a : '"' + a + '"'))).join(' ');
// 돌려보내는 글의 끝. 언제 글이 나오는지 몰라 막혔다고 보고 사용자에게 넘긴 세션이 있음
const goOn = (when, command) => when + ' 그 사실을 적은 글이 나옴. 사용자에게 묻거나 턴을 끝내지 않음. 답은 이 명령이 내는 글이고 손으로 쓰지 않음: ' + command;
const soon = (turn) => { const left = BACK_MAX - 1 - turn.back; return '못 고친 것이 남아도 실패가 아니므로 횟수를 아끼거나 상태를 보고하며 멈추지 않음. ' + (left > 0 ? '많아야 ' + left + '번 더 돌려보낸 뒤에는' : '다음 실행에서는'); };
function refuse({ wrong, hollow }, file, turn, command) {
  // 법을 여는 주소의 꼴은 길어 한 번만 냄
  const first = wrong.findIndex((s) => s.indexOf(KOREAN_LAW) >= 0), lines = wrong.map((s, at) => '- ' + (at > first ? s.replace(KOREAN_LAW, '위에 적은 주소의 꼴로 엶') : s));
  say(['고칠 것 ' + wrong.length + '건. 보낼 글을 내지 않았음'].concat(lines, hollow.length ? '[알림] 까닭 칸에 "없음" 만 적은 것은 비어 있는 것으로 읽음: ' + hollow.join(', ') + '. 까닭이 있으면 문장으로 적고, 없으면 칸을 지움' : [],
    '[다음 할 일] ' + file + ' 에서 위의 ' + wrong.length + '건을 고치고 다시 실행함. ' + goOn(soon(turn), command)));
  return true;
}
// 이 대화에서 연 주소. 앞의 실행에서 연 것으로 본 조사 주소(turn.opened)도 셈. 새 세션에서 이어 가면 그 기록에는 앞에서 연 것이 없음. 기록이 없으면 null
function visitsOf(d, turn) {
  const pages = d.noWeb ? null : openedPages(process.env, '');
  return pages && Array.from(new Set(turn.opened.concat(pages.map((p) => visitKey(p.url)))));
}
// 알린 것(told), 연 것으로 본 주소(opened), 연 쪽 모두(pages), 열어 본 법의 이름(laws), 읽은 것으로 본 저장소 파일(read), 돌려보낸 말(kept), 바로 앞 초안의 번호와 글(drafted), 법을 따르는 가정으로 옮긴 번호(moved), 기록에서 확인한 사용자의 말(spoken), 더 조사한다고 보낸 때까지 연 쪽의 수(promised), 검색한 적이 있음(searched), lfm 의 결과가 나왔음(gave), lfm 을 마치지 않고 지웠음(dropped)은 끝까지, 돌려보낸 횟수(back), 견줌(compared), 고칠 것을 알린 때의 표지(asked), 고칠 것을 더 묻지 않음(passed)은 글 하나를 낼 때까지 적어 둠. 낸 글에 실은 줄(sent)은 번호마다 마지막으로 보낸 꼴을 끝까지 적어 둠
function readTurn(file) {
  const at = sibling(file, '.told.json'), v = fs.existsSync(at) ? readJson(at, '알린 기록') : {};
  return { told: list(v.told), opened: list(v.opened), read: list(v.read), pages: list(v.pages), laws: list(v.laws), kept: list(v.kept), drafted: list(v.drafted).filter((i) => isObject(i) && filled(i.text)), sent: list(v.sent).filter((s) => isObject(s) && Number.isInteger(s.n) && filled(s.text)), moved: list(v.moved), spoken: list(v.spoken), promised: Number.isInteger(v.promised) ? v.promised : null, searched: v.searched === true, gave: v.gave === true, dropped: v.dropped === true, back: Number(v.back) || 0, compared: v.compared === true, asked: String(v.asked || ''), passed: v.passed === true };
}
// 웹 검색을 한 번도 하지 않은 대화인지. 새 세션에서 이어 가면 그 기록에는 앞의 검색이 없어, 앞의 실행에서 본 것(turn.searched)도 셈. 기록이 없거나 웹을 쓰지 않는 때는 가리지 않음
function neverSearched(d, turn) {
  const hunt = d.noWeb ? null : searchesIn(process.env);
  turn.searched = turn.searched || Boolean(hunt && hunt.words.concat(hunt.blocked, hunt.unread).length);
  return Boolean(hunt) && !turn.searched;
}
// lfm 의 작업 폴더를 clean 없이 지웠는지. 이 대화의 기록에 그 일이 없으면 앞의 실행에서 본 것을 이어 씀
function leftLfm(d, turn) {
  const seen = droppedLfm(process.env);
  if (seen !== null) turn.dropped = seen;
  return !d.noWeb && turn.dropped;
}
// lfm 의 결과가 나온 자취 없이 M-n 을 적었는지. 새 세션에서 이어 가면 그 기록에는 앞의 lfm 이 없어, 앞의 실행에서 본 것(turn.gave)도 셈. 기록이 없으면 가리지 않음
function madeRows(d, turn) {
  if (!wroteRows(d) || !canCallLfm(d)) return false;
  const seen = lfmGave(process.env);
  turn.gave = turn.gave || seen === true;
  return seen === false && !turn.gave;
}
const sentRows = (d) => d.items.filter((i) => Number.isInteger(i.n) && filled(i.text)).map((i) => JSON.parse(pasted(i)));
const DONE = { back: 0, compared: false, asked: '', passed: false }; // 글을 낸 뒤의 셈
const saveTurn = (file, turn) => fs.writeFileSync(sibling(file, '.told.json'), JSON.stringify(turn) + '\n');
// 처음 보는 것만 돌려주고 적어 둠
function untold(turn, keys) {
  const fresh = keys.filter((k) => turn.told.indexOf(k) < 0);
  turn.told = turn.told.concat(fresh);
  return fresh;
}
function pairTo(d, r) {
  // 물음의 말이 정한 내용에 거의 없으면 물음도 보임. 정한 내용만 보여 번호를 잘못 짝지은 것이 드러나지 않은 세션이 있음
  const asked = (i) => (filled(i.decided) && share(String(i.text), i.decided) < 0.5 ? ' (물음은 "' + cell(i.text) + '")' : '');
  const text = (n) => { const i = d.items.find((k) => k.n === n) || {}; return '#' + n + ' "' + cell(i.decided || i.text) + '"' + asked(i); };
  return r.items.length ? r.items.map(text).join(', ') : cell(r.note);
}
// 이어진 구절에는 없으나 사용자의 다른 구절에 있는 말(추천이 뺀 이름은 sayAgainst 가 따로 알림). "반차는 있고" 만 이은 줄에서 "병가" 를 빼, "병가만 증빙" 과 어긋난 확정 글이 나간 세션이 있음
function elsewhere(i, r, d) {
  const mine = d.heard.filter((o) => o.items.indexOf(i.n) >= 0).map((o) => o.said);
  if (!isP(i) || !mine.length || !filled(i.decided) || r.items.indexOf(i.n) >= 0) return [];
  return notIn(contentIn(i.decided), i.text + '\n' + mine.join('\n')).filter((w) => !notIn([w], r.said).length && isRare(w, i.n, d) && !d.against.some((o) => o.i === i && !notIn([w], o.name).length));
}
const linkTo = (r, ns) => '그 구절에서 온 말이면 heard 의 그 줄을 이렇게 바꿈: ' + JSON.stringify({ said: r.said, items: r.items.concat(ns) });
function keepSay(d, ns) {
  const rows = d.live.filter((i) => ns.indexOf(i.n) >= 0);
  return d.heard.filter((r) => r.items.length).flatMap((r) => {
    const found = rows.map((i) => ({ n: i.n, words: elsewhere(i, r, d) })).filter((x) => x.words.length);
    return found.length ? ['- ' + found.map((x) => '#' + x.n + ' 의 ' + x.words.map((w) => '"' + w + '"').join(', ')).join(', ') + ' 은(는) 사용자의 다른 구절 "' + cell(r.said) + '" 에 있으므로 빼지 않음. ' + linkTo(r, found.map((x) => x.n))] : [];
  });
}
// 추천이 사용자가 말한 대상을 빼는 것. "증빙 파일은 병가만 받아" 라고 했는데 추천은 "병가 등은 넣지 않음" 이어서 확정 글이 어긋난 세션이 있음(272r).
// 대상은 빼는 말 바로 앞의 이름만 봄. "문자 알림은 두지 않음", "연차에는 증빙 없음" 처럼 꾸미는 말이나 조건이 붙으면 사용자가 말한 것과 달라 보지 않음
const LEAVES_OUT = /제외(?!\s*하지)|빼(?!지|먹)|뺌|뺀|미포함|없[음이]|(?:넣|두|다루|만들|받|쓰|(?:지원|포함|제공)하)지\s*않/, ONLY = /만(?=\s*(?:$|다루|다룸|받|제공|지원|두|둠|넣|포함|쓰|씀))/;
const DECLINES = /없|않|못|안\s|아니|말고|말아|마(?:세요|라)?$|빼|제외|나중|다음|까\??$|\?$/, INCLUDES = /넣|포함|다루|다룰|둘지|둘까|두는|지원|제공|종류|범위/;
const LISTED = /\s*[·ㆍ・、,\/]\s*|(?<=[가-힣]{2})(?:와|과|이나|나|하고)\s+|\s+(?:및|또는)\s+/, SCOPE = /(?:^|\s+)(?:(?:이번|첫|처음|1차)\s*)?(?:판|버전|단계|범위|출시)(?:은|는|에서는|에서|에는|에)?\s*$/;
const NAME_END = /(?:은|는|을|를|에|에서|만|으로|하고|받고|두고|넣고|며)$/;
// 나눠 적은 조각 하나에서 맨 뒤의 이름. { name, whole: 앞에 다른 말이 없음, bound: 앞에 조건이 붙음 }
function lastName(piece) {
  const words = piece.replace(/\s+등(?:은|는|을|를|도)?(?:\s.*)?$/, '').trim().split(/\s+/), cut = words.slice(0, -1).reduce((at, w, k) => (NAME_END.test(w) ? k + 1 : at), 0), before = words.slice(0, cut).join(' ');
  return { name: words.slice(cut).join(' '), whole: !cut, bound: Boolean(before) && !SCOPE.test(before) && !/(?:고|며)$/.test(before) };
}
// 빼는 말 앞에 나란히 적은 이름들. 뒤에서부터 보고, 앞에 다른 말이 있는 조각에서 멈춤
function namesBefore(text) {
  const out = [];
  for (const piece of text.replace(SCOPE, '').split(LISTED).reverse()) {
    const one = lastName(piece);
    if (one.bound) return out;
    out.push(one.name);
    if (!one.whole) return out;
  }
  return out;
}
// 추천이 뺀 이름. "제외" 나 "연차와 반차만" 처럼 뺀 것을 적지 않았으면, 넣을지를 묻는 물음에 나란히 적은 것 가운데 정한 내용에 없는 것
function namesLeftOut(i) {
  const clauses = i.decided.split(/[.;()\n]+/).map((s) => s.trim()).filter(Boolean), cuts = clauses.flatMap((s) => s.split(LEAVES_OUT).slice(0, -1));
  const unnamed = INCLUDES.test(i.text) && (cuts.some((s) => !s.replace(SCOPE, '').trim()) || clauses.some((s) => ONLY.test(s))), asked = unnamed ? i.text.split(LISTED) : [];
  return cuts.flatMap(namesBefore).concat(asked.length > 1 ? asked.map((s) => lastName(s).name).filter((w) => i.decided.indexOf(w) < 0) : []);
}
// 사용자가 빼지 않고 말한 구절에 그 이름이 그대로 있으면 { name, said }. 사용자도 뺀 이름이면 없음
function saidOf(name, d) {
  const parts = d.replies.flatMap(split).flatMap((said) => said.split(/(?<=[가-힣](?:고|며|지만|는데))[\s,]+|,\s*/).map((part) => ({ part, said })));
  for (const w of [name, name.replace(/(?:은|는|이|가|을|를|도)$/, '')].filter((x) => /[\p{L}\p{N}]{2}/u.test(x))) {
    const word = new RegExp('(?<![\\p{L}\\p{N}])' + (w.match(/[\p{L}\p{N}]+/gu) || []).join('[^\\p{L}\\p{N}]*') + '(?=(?:은|는|이|가|을|를|도|만|로|으로|에|와|과|랑|이랑|하고|나|부터|까지)?(?![\\p{L}\\p{N}]))', 'iu'), rows = parts.filter((r) => word.test(r.part));
    if (rows.length) return rows.some((r) => DECLINES.test(r.part)) ? null : { name: w, said: rows[0].said };
  }
  return null;
}
const againstSaid = (d) => d.live.filter((i) => isP(i) && i.how === HOW[1] && filled(i.decided)).flatMap((i) => Array.from(new Set(namesLeftOut(i))).map((name) => saidOf(name, d)).filter(Boolean).map((r) => Object.assign(r, { i })));
const sayAgainst = ({ i, name, said }) => '- #' + i.n + ' 의 추천 "' + cell(i.decided) + '" 은(는) 사용자가 말한 "' + name + '" 을(를) 뺌. 사용자의 말: "' + cell(said) + '". "' + name + '" 이(가) 들도록 decided 를 고침("만" 처럼 나머지를 빼는 말도 함께). 같은 낱말이 다른 것을 가리킬 때만 그대로 둠';
const heardPair = (d, r) => '- "' + cell(r.said) + '" -> ' + pairTo(d, r);
// 뜻이 맞는지는 글자로 알 수 없어, 짝을 나란히 놓고 한 번 견주게 함
function pairs(d) {
  const text = (n) => pairTo(d, { items: [n] }), source = (i) => { const { words, said } = leftOut(i, d); return words.length ? ' (인용에 빠진 말 ' + words.map((w) => '"' + w + '"').join(', ') + ' 이(가) 받은 원문에 있음: “' + cell(said).slice(0, 300) + '”)' : ''; };
  const cuts = (i) => cutOut(i, d).map((gap) => ' (인용에서 줄인 대목에 대상이나 조건이 있음: “' + cell(gap) + '”. 인용에 되살리고, 가정이 그 대상을 빠뜨렸으면 새 번호의 E 로 더함)').join('');
  return [
    ['가정과 원문. 원문이 말하는 대상과 조건은 지우지 않고, 구절에 빠졌으면 basis 의 인용을 그 대목까지 넓힘. 원문에 없는 말(범위, 조건, 까닭)만 지우거나, 새 번호의 I 로 옮김', d.live.filter((i) => i.kind === 'E').map((i) => '- ' + text(i.n) + ' <- ' + cell(i.basis) + source(i) + cuts(i))],
    ['관행과 반영한 항목. 항목이 그 관행을 말하지 않으면 그것을 말하는 항목을 더하거나, items 를 비우고 note 에 까닭을 적음',
      hasRows(d) ? list(d.masters).filter((r) => list(r.items).length).map((r) => '- ' + r.m + ' "' + cell(r.practice || '') + '" -> ' + pairTo(d, { items: list(r.items) })) : []],
    ['사용자의 말과 항목. 항목에 그 말의 내용이 다 들어 있지 않으면 decided 를 고치거나 새 번호를 더함. 정한 내용이 "물음은" 에 보인 물음의 답이 아니면 제 번호로 옮김. decided 에 더한 말(필수, 선택, 수, 조건)을 뺄지는 이어진 구절 하나가 아니라 사용자가 보낸 글 전체로 봄. 글 어디에도 없는 말만 빼고, 다른 구절에서 한 말이면 빼지 않고 그 구절의 items 에 이 번호를 더함', d.heard.map((r) => heardPair(d, r))]
  ];
}
// 말의 짝을 보일 때 그 앞에 둘 것. 사용자가 보낸 글 전체와, 그 글에 있어 빼면 안 되는 말
function showWhole(d, fresh) {
  const shown = d.heard.filter((r) => fresh.indexOf(heardPair(d, r)) >= 0), kept = keepSay(d, shown.flatMap((r) => r.items));
  return shown.length ? ['사용자가 보낸 글 전체: "' + d.replies.map(cell).join('" / "') + '"'].concat(kept) : [];
}
// 글 하나에 한 번만 보임. 고친 짝을 다시 보이자 고칠 때마다 막혀 글을 내지 못한 세션이 있음
function compare(d, turn, file, command) {
  const groups = pairs(d), fresh = turn.compared ? [] : untold(turn, groups.flatMap((g) => g[1]));
  d.against = againstSaid(d);
  const against = d.against.filter((r) => untold(turn, ['추천이 뺌 #' + r.i.n + ' ' + r.name]).length);
  if (!fresh.length && !against.length) return false;
  if (fresh.length) {
    turn.compared = true;
    keepBounds(turn, d);
    keepDecided(turn, d);
  }
  const ask = '아래 짝의 뜻이 맞는지 한 번 견줌. 틀렸다는 판정이 아님';
  say((against.length ? ['꼴은 모두 맞음. 보낼 글은 아직 내지 않았음. 추천값이 사용자가 이미 한 말을 부정하므로 고침(한 번만 알림)'].concat(against.map(sayAgainst), fresh.length ? ask : []) : ['꼴은 모두 맞음. 보낼 글은 아직 내지 않았음. ' + ask]).concat(
    showWhole(d, fresh), groups.flatMap(([title, rows]) => { const left = rows.filter((s) => fresh.indexOf(s) >= 0); return left.length ? [title].concat(left) : []; }),
    '[다음 할 일] ' + (against.length ? '위의 추천' + (fresh.length ? '과 맞지 않는 짝' : '') + '을 ' + file + ' 에서 한 번에 고치고' : '맞지 않는 짝을 ' + file + ' 에서 한 번에 고치고(모두 맞으면 고치지 않고)') + ' 다시 실행함. 이 확인은 글 하나에 한 번뿐이라 고친 짝을 다시 묻지 않음. ' + goOn(soon(turn), command)));
  return true;
}
// 조사를 하게 미는 자리는 질문을 내기 전(ask)임. 두 번까지 돌려보내되, 둘째는 앞의 안내 뒤에 masters 가 그대로일 때만.
// 마지막 글은 막지 않음. 사용자가 확인을 마친 뒤에 막자 어느 쪽으로 할지 묻고 끝낸 세션이 있음. ask 를 거치지 않는 --auto 만 한 번 돌려보냄
function pushes(d, record, turn, final, untrue) {
  if (final && record) return 0;
  const now = 'masters ' + JSON.stringify(d.masters || null), fresh = untold(turn, [final ? 'final' : 'ask', now]);
  // 사실과 다른 까닭은 앞에서 다른 일로 돌려보냈어도 한 번 돌려보냄
  if ((untrue && untold(turn, ['검색 없음']).length) || fresh.indexOf(final ? 'final' : 'ask') >= 0) return 1;
  return !final && !fresh.length && untold(turn, ['ask 둘째']).length ? 2 : 0;
}
// 전문가 작업 방식의 조사에서 다음에 할 일 하나
function lfmTodo(lack, d, command) {
  const more = LFM_MIN - lack.count;
  if (lack.unproved) return 'M-n 줄은 lfm 의 check 가 [넘길 글] 을 낸 뒤에만 적음. ' + (lack.count >= LFM_MIN ? 'masters 를 결과를 내지 못한 까닭(failed)과 연 곳(opened)으로 바꿈' : lfmCall(command)) + '. 직접 연 쪽에서 읽은 것은 M-n 이 아니라 그 항목의 근거로 적음';
  if (lack.dropped) return 'lfm 의 clean 을 거치지 않고 작업 폴더를 지워 조사가 끝나지 않았음. ' + lfmCall(command);
  if (lack.unhunted) {
    return '검색 도구를 지금 한 번 부름: Claude Code 는 WebSearch(query: "<요청의 분야> best practices guidelines"), Codex 는 web_search. 찾은 글을 열어 lfm 의 결과를 채우거나, failed 를 그 검색의 결과대로 고침. '
      + '검색 도구가 없거나 막혔으면 failed 에 "웹 검색 도구가 없음" 처럼 그 사실을 적음';
  }
  if (more <= 0) return 'masters 에 lfm 의 결과나, 결과를 내지 못한 까닭을 사실대로 적음';
  if (!(lack.count || lack.glimpsed.length || lack.shared.length)) return lfmCall(command);
  const spots = Array.from({ length: more }, (_, k) => (lack.glimpsed[k] ? String(lack.glimpsed[k].url) : '<주소 ' + (k + 1) + '>'));
  return 'lfm 으로 돌아가 다른 그룹이 직접 공개한 글을 ' + more + '곳 더 열어 읽음. 주소를 지어내지 않음. 여는 명령은 이것 하나: ' + again('fetch', [d.file].concat(spots)) + ' --find "<찾을 말>"'
    + (spots.some((s) => s[0] === '<') ? '. <주소> 는 그 일의 표준이나 공공 지침을 쓰는 곳, 널리 쓰는 도구를 만든 곳의 공식 문서에서 고름(검색 결과나 이미 연 쪽에 나온 주소, 또는 그 문서의 첫 쪽). 판매사의 홍보 글과 항목 조사에 쓴 법령은 세지 않음' : '');
}
function askMore(lack, d, command, nth, last) {
  if (!nth) return false;
  const shared = lack.shared.length ? '. masters 에 적은 ' + lack.shared.length + '곳은 인터뷰 항목의 조사에도 쓴 주소이고, ' + (lack.log ? '세션 기록에 lfm 을 하는 동안 연 것으로 나오지 않아' : '이 실행에는 세션 기록이 없어 lfm 이 연 것인지 가릴 수 없어') + ' 세지 않음' : '';
  say([nth > 1 ? '앞의 안내 뒤에 masters 가 그대로임. 다시 실행하는 것으로는 조사가 되지 않음. 지금 아래 할 일을 함' : '', lack.unproved ? 'masters 에 M-n 이 적혀 있으나 이 대화의 기록에 lfm 이 결과를 낸 자취가 없음. 그대로 두면 싣지 않고 조사 못 함으로 냄' : '', lack.unhunted ? 'masters 의 까닭은 검색했다고 하는데 이 대화의 기록에 웹 검색이 한 번도 없음' : '', '항목은 모두 맞고 전문가 작업 방식만 모자람. 보낼 글은 아직 내지 않았음(lfm 이 연 곳으로 센 것 ' + lack.count + '곳, ' + LFM_MIN + '곳부터. 검색 요약만 본 주소는 세지 않음' + shared + (lack.absent.length ? '. masters 에 적은 ' + lack.absent.map((r) => r.url).join(', ') + ' 은(는) 세션 기록에 연 자취가 없어 세지 않음' : '') + ')',
    lack.over ? 'masters 의 까닭이 기록과 다름. 이 대화에서 연 쪽은 법령을 빼고 ' + d.groups.length + '곳임. 열지 않고 글만 고치면 스크립트가 센 사실로 바꿔 냄. 더 열 수 없을 때만 failed 를 이 글로 바꿈: ' + JSON.stringify(honest(d, lack.why)) : '',
    '[다음 할 일] ' + lfmTodo(lack, d, command)
  ].filter(Boolean).concat(LFM_WRITE, '- 적은 뒤 다시 실행함. 더 열 수 없으면 한 것만 사실대로 적고(이미 적었으면 그대로 두고) 다시 실행함. '
    + goOn('조사가 모자라도 ' + (last ? '다음 실행에서는' : 'masters 를 고쳐 적었으면 다음 실행에서, 그대로면 한 번 더 돌려보낸 뒤에'), command)));
  return true;
}
// 고칠 것을 알린 뒤로 바뀐 것이 있는지 보는 표지. 항목 파일, 이 대화에서 연 주소, 낼 글의 이름이 듦
const stateOf = (d, o, file) => crypto.createHash('sha256').update(JSON.stringify([fs.readFileSync(file, 'utf8'), d.visited, o.final])).digest('hex');
// 돌려보냈으면 true. 순서는 꼴, 짝, lfm 이고 한 번에 하나만 알림. 고칠 것을 하나도 고치지 않고 다시 부르면 꼴은 더 묻지 않고 다음 차례로 감
function sendBack(d, record, turn, o, file, command) {
  if (turn.back >= BACK_MAX) return false;
  const now = d.wrong.length ? stateOf(d, o, file) : '';
  turn.passed = turn.passed || Boolean(now) && turn.asked === now;
  if (now && !turn.passed) {
    turn.asked = now;
    return refuse(d, file, turn, command);
  }
  if (compare(d, turn, file, command)) return true;
  const lack = lfmLack(d);
  const nth = lack ? pushes(d, record, turn, o.final, lack.unhunted || lack.over || lack.dropped || lack.unproved) : 0;
  return askMore(lack, d, command, nth, nth > 1 || o.final || turn.back + 1 >= BACK_MAX);
}
// 낼 글의 이름. 사용자가 가정을 훑기 전의 final 은 돌려보내지 않고 질문 턴의 글로 바꿔 냄
function settle(o, asked, record) {
  o.early = asked === 'final' && !record && !o.auto;
  o.final = asked === 'final' && !o.early;
  o.nested = Boolean(o.nested) && o.final;
  return o.final ? 'final' : 'ask';
}
function inspect(d, record, o) {
  const each = checkEach(d, record, o);
  Object.assign(d, { wrong: checkAll(d, record, o, each), unsure: each.map((f) => f.n), unseen: [] });
  return each;
}
function render(d, o, record) {
  const m = measure(d, record, o.threshold), body = o.final ? finalText(d, m, o.auto) : askText(d, m);
  return (isClosing(d, o) ? closing(d, m, body) : body).map(shortUrls);
}
// 묻지 말라는 지시를 받은 ask. 검사는 똑같이 하고, 질문을 보내는 대신 마지막 글로 감
function skipAsking(d, o, file) {
  const open = d.live.filter(isOpen).map((i) => i.n);
  say(['--auto(사람에게 묻지 말라는 지시)를 받아 질문의 글은 내지 않음',
    '[다음 할 일] ' + (open.length ? refs(open) + ' 에 보수적인 쪽을 decided 에, "' + AUTO_HOW + '" 을 how 에 적음(보수적인 쪽이 없으면 stuck 에 까닭). 그다음 ' : '') + '실행함. 사용자에게 묻거나 턴을 끝내지 않음: ' + again('final', [file].concat(flagWords(o.given)))].concat(mendedNote(d)));
  return 1;
}
// 돌려보낼 횟수를 다 썼을 때 남은 것을 스크립트가 고침
function mendLeft(d, record, turn, o, early) {
  const cleared = clearMisfits(d), answered = takeAnswers(d, () => true), late = followLaw(d, () => true);
  d.moved = d.moved.concat(late);
  d.settled = turn.moved = Array.from(new Set(turn.moved.concat(late, answered.map((i) => i.n))));
  if (cleared.length || answered.length || late.length) inspect(d, record, o);
  dropUnspoken(d);
  adoptConfirm(d, o);
  d.unseen = d.heard.filter((r) => turn.told.indexOf(heardPair(d, r)) < 0);
  restoreSent(d);
  d.mended.push(...early.concat(answered, cleared.filter(isP)).filter((i) => d.mended.indexOf(i) < 0));
  const back = d.lost.filter((k) => STAYS[k.type](k, d)).map((k) => d.says.get(k)); // 보낸 번호를 되살려 다시 있게 된 말. 없다고 한 줄을 거둠
  d.wrong = d.wrong.filter((s) => back.indexOf(s) < 0);
  d.lost = d.lost.filter((k) => !STAYS[k.type](k, d));
  reopen(d);
  turn.kept = turn.kept.filter((k) => d.apart.indexOf(k) < 0); // 나눠 물은 번호를 글에 적어 보냈으므로 다음 글에서 또 알리지 않음
  mergeTwins(d);
  freshenBasis(d);
  recount(d);
  // 되살린 물음도 조문을 읽지 못한 기간이면 묻지 않음
  d.moved = d.moved.concat(followLaw(d, (i) => d.mended.indexOf(i) >= 0));
  d.mended = d.mended.filter((i) => d.moved.indexOf(i.n) < 0);
  turn.moved = Array.from(new Set(turn.moved.concat(d.moved)));
}
function write(asked, argv) {
  const o = readArgs(asked, argv), file = o.files[0];
  const d = readDraft(file), record = readFirst(file), turn = readTurn(file);
  recall(o, asked, d);
  settleSkip(d, o);
  const out = sibling(file, '.' + settle(o, asked, record) + '.md');
  forget(sibling(file, '.' + asked + '.md'));
  forget(out);
  d.empty = d.noWeb ? [] : bodilessPages(process.env, d.mark).map(addressKey);
  Object.assign(d, { failed: failedFetches(process.env).map(addressKey), visited: visitsOf(d, turn), words: userWords(process.env), spoken: turn.spoken, unsearched: neverSearched(d, turn), dropped: leftLfm(d, turn), unproved: madeRows(d, turn) });
  if (d.words) turn.spoken = Array.from(new Set(turn.spoken.concat(d.replies.concat(d.confirmed || '').flatMap(split).filter((s) => isSpoken(s, d)))));
  adoptConfirm(d, o);
  d.unread = neverRead(d, turn);
  if (d.visited) turn.opened = Array.from(new Set(turn.opened.concat(d.research.flatMap((r) => openedOf(r, d)).filter(isAddress).map(visitKey))));
  d.laws = lawsTried(d, turn);
  d.groups = groupPages(d, turn);
  d.owed = owedSay(d, turn);
  Object.assign(d, { held: turn.kept, sent: turn.sent, revived: [], mended: [], settled: turn.moved, says: new Map() });
  nameBlanks(d);
  followRows(turn, d);
  const early = takeAnswers(d, (i) => turn.moved.indexOf(i.n) >= 0);
  d.moved = followLaw(d, (i) => turn.moved.indexOf(i.n) >= 0);
  // 조사할 자리를 열지 않고 was 만 지우는 것도 지운 것임
  d.items.filter((i) => i.kind !== 'E' && !i.was && turn.kept.some((k) => k.type === 'row' && k.n === i.n && k.item.was === 'E')).forEach((i) => { i.was = 'E'; });
  d.lost = lostWords(turn, d);
  keepWords(turn, d, inspect(d, record, o));
  turn.kept = turn.kept.filter((k) => ONCE.indexOf(k.type) < 0 || d.lost.indexOf(k) < 0);
  if (sendBack(d, record, turn, o, file, again(asked, [file].concat(flagWords(o.given))))) {
    saveTurn(file, Object.assign(turn, { back: turn.back + 1 }));
    return 1;
  }
  mendLeft(d, record, turn, o, early);
  if (!o.final) remember(d, record, file);
  turn.sent = sentRows(d);
  if (!o.final && o.auto) {
    saveTurn(file, Object.assign(turn, DONE));
    return skipAsking(d, o, file);
  }
  const text = render(d, o, record);
  fs.writeFileSync(out, text.join('\n') + '\n');
  if (o.final && o.skipping) noteRun(d, o);
  if (!o.final && d.visited && turn.promised === null && lfmLack(d)) turn.promised = d.groups.length;
  say(wrap(d, o, file, out, text));
  saveTurn(file, Object.assign(turn, DONE));
  return 0;
}
// 찾은 말이 든 조문이 하위 법령에 맡겼으면, 받은 그 자리에서 다음 명령을 보임. 제42조만 읽고 시행령은 열지 않은 세션이 있음
function handedHint(urls, find, text, file) {
  const rows = urls.filter((url) => find && lawName(url)).flatMap((url) => text(url).split(/\n|(?=[①-⑳])/).filter((s) => s.indexOf(find) >= 0 && handsDown(s)).slice(0, 1).map((s) => ({ said: s.trim(), handed: lowerOf(lawName(url), s) })));
  return rows.filter(({ handed }) => !text(lawUrl(handed.lower))).map(({ said, handed }) => '[하위 법령에 맡김] “' + cell(said).slice(0, 200) + '”. 이것만으로는 답을 알 수 없으므로 사람에게 묻기 전에 ' + openLower(handed, find, file));
}
// 받은 글은 주소의 글자로 찾으므로, 일부만 인코딩한 한글은 풀어 한 꼴로 맞춤(보낼 때 다시 인코딩함).
// 받은 글은 new 가 만든 폴더에만 둠. 항목 파일이 다른 곳에 있으면 새 임시 폴더를 씀
function fetchTo(argv) {
  const at = argv.indexOf('--find'), find = at < 0 ? '' : String(argv[at + 1] || '').trim(), rest = at < 0 ? argv : argv.slice(0, at).concat(argv.slice(at + 2));
  const [file, ...given] = rest, urls = given.map(shortUrls), odd = urls.find((u) => !/^https?:\/\/[^\s/]/.test(u));
  if (!urls.length || odd || (at >= 0 && !find)) throw new UsageError(odd ? '주소가 아님: ' + odd : 'fetch 는 항목 파일과 주소가 필요함');
  const home = path.dirname(path.resolve(file)), dir = FOLDER.test(path.basename(home)) ? home : fs.mkdtempSync(path.join(os.tmpdir(), 'banker-interview-'));
  const { out, late, got } = fetchPages(dir, Array.from(new Set(urls)), find), text = (url) => savedText({ file: path.join(dir, 'items.json') }, url);
  const blank = urls.filter((url) => isArticleUrl(url) && late.indexOf(url) < 0 && (/\s/.test(url) || (text(url) && !/\[시행/.test(text(url)))));
  say(out.concat(handedHint(urls, find, text, file), blank.map((url) => '[조문 없음] ' + url + ': ' + (/\s/.test(url) ? '주소의 빈칸을 지우거나 %20 으로 적음' : noArticle(url))), late.length ? '[다음 할 일] 시간이 다 되어 남은 주소를 이어서 받음: ' + again('fetch', [file].concat(late)) : got ? [] : '샌드박스가 네트워크를 막았으면 승인을 한 번 청함. 아니면 같은 내용이 있는 다른 주소를 엶'));
  return got && !late.length ? 0 : 1;
}
function newFolder(argv) {
  const { given } = readArgs('new', argv), run = given.chain || skippingRun(process.env, process.cwd()), chained = Boolean(run) && skipsResearch(run);
  if (run) given.chain = run;
  // 장부가 확인해 주는 사용자의 말은 --skip=research 뿐임. 그것을 --no-research 로 옮겨 적은 세션이 있음
  if (chained) delete given['no-research'];
  const words = flagWords(given);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'banker-interview-')), 'items.json');
  keepFlags(file, given);
  say([file]);
  const command = again(given.auto ? 'final' : 'ask', [file].concat(words));
  process.stderr.write((words.length ? '[받은 인자] ' + words.join(' ') + '. 뒤의 ask 와 final 이 이어 씀\n' : '') + (given['no-research'] ? offlineSteps(command) : nextSteps(command, again('fetch', [file]), given.auto, chained)) + '\n');
  return 0;
}

function main(argv) {
  if (argv.indexOf('--help') >= 0) { say([USAGE]); return 0; }
  try {
    if (argv[0] === 'new') return newFolder(argv.slice(1));
    if (argv[0] === 'fetch') return fetchTo(argv.slice(1));
    if (argv[0] === 'ask' || argv[0] === 'final') return write(argv[0], argv.slice(1));
    throw new UsageError((argv[0] ? '알 수 없는 인자: ' + argv[0] + '. ' : '') + '명령은 new, fetch, ask, final 가운데 하나');
  } catch (e) {
    process.stderr.write('오류: ' + e.message + '\n' + (e instanceof UsageError ? USAGE + '\n' + (e.todo ? '[지금 할 일] ' + e.todo + '\n' : '') : ''));
    return 2;
  }
}

function invokedDirectly() {
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
