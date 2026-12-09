#!/usr/bin/env node
/*
 * in-korean 의 언어 검사 훅. 지시 훅(SessionStart, UserPromptSubmit)은 "한국어로 쓰라" 고 넣기만 하고 쓴 글은 보지 않는다.
 * 영어 자료를 오래 다룬 뒤에는 지시가 있어도 모델이 영어로 쓰므로, 이 훅이 실제로 쓴 글을 본다.
 *
 *   node korean-check.mjs --stop       Stop: 이번 턴의 마지막 답변이 영어면 한 번 막고 한국어로 다시 쓰게 함
 *   node korean-check.mjs --pre-tool   PreToolUse: 도구 직전에 보인 진행 설명이 영어면 맥락에 경고를 넣음(도구는 막지 않음)
 *
 * - in-korean on 이 이 파일을 설정 폴더에 banker-in-korean-check.mjs 로 복사해 부른다. 플러그인 판 폴더는 업데이트 때
 *   지워지기 때문이다. 그래서 다른 파일을 가져오지 않고 node 내장 모듈만 쓴다.
 * - 판정: 코드 블록, 인라인 코드, URL, 경로, 점이 든 식별자를 뺀 글에 영문이 40자 이상이고 한글이 30% 미만이면 영어.
 * - Stop 입력의 stop_hook_active 가 true 면(이미 한 번 막은 뒤) 막지 않는다. 끝없이 막는 일을 막는다.
 * - 답변 글: Stop 입력의 last_assistant_message(Claude Code, Codex 모두 줌), 없으면 기록 파일(transcript_path)에서
 *   마지막 사용자 글이나 도구 결과 뒤에 쓴 글. 기록 형식은 Claude Code(type user, assistant)와 Codex(response_item) 둘 다.
 * - 어떤 오류도 삼키고 항상 exit 0. 막거나 경고하지 않을 때 표준 출력은 비운다.
 */
import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_LATIN = 40;
const MIN_KOREAN_SHARE = 0.3;
const STOP_TAIL = 4 << 20;
const PRE_TAIL = 1 << 20;
const MAX_INPUT = 32 << 20;
export const TAG = '(banker in-korean check)';
const EXCEPT = '사용자가 다른 언어를 직접 요청한 글이나 정해진 출력 형식(JSON 등)이면 그대로 둡니다.';

/**
 * 세는 글: 코드 블록, 인라인 코드, URL, 경로, 점이 든 식별자를 뺀다. 원문 그대로 두는 것들이다.
 * 경로와 식별자 식은 낱말 중간에서 시작하지 않는다(뒤보기). 빼면 빗금이나 점 없는 긴 낱말에서 시작점마다 끝까지 읽어
 * 제곱 시간이 걸린다(4만 자에 2.7초).
 */
export function prose(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(?<![\w.~:-])(?:[A-Za-z]:)?[\w.~-]*[/\\][\w./\\~-]+/g, ' ')
    .replace(/(?<![\w-])[\w-]+\.[\w.-]+\b/g, ' ');
}

/** { english, hangul, latin }: 영문이 충분히 많고 한글이 너무 적으면 영어. */
export function judge(text) {
  const p = prose(text);
  const hangul = (p.match(/[가-힣]/g) || []).length;
  const latin = (p.match(/[A-Za-z]/g) || []).length;
  const english = latin >= MIN_LATIN && hangul / (hangul + latin) < MIN_KOREAN_SHARE;
  return { english, hangul, latin };
}

function readTail(file, bytes) {
  const size = statSync(file).size;
  const start = Math.max(0, size - bytes);
  const buf = Buffer.alloc(size - start);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, buf, 0, buf.length, start);
  } finally {
    closeSync(fd);
  }
  return buf.toString('utf8');
}

const texts = (content, type) => (Array.isArray(content) ? content.filter((c) => c?.type === type && typeof c.text === 'string').map((c) => c.text) : []);

/** 기록 한 줄: 'stop'(사용자 글이나 도구 결과, 거꾸로 읽기를 멈춤), 모델이 보인 글의 배열, 또는 null(건너뜀). */
export function entryOf(e) {
  if (e?.type === 'user') return 'stop';
  if (e?.type === 'assistant') return texts(e.message?.content, 'text');
  if (e?.type !== 'response_item') return null;
  const p = e.payload ?? {};
  if (p.type === 'message' && p.role === 'assistant') return texts(p.content, 'output_text');
  if (p.type === 'message' && p.role === 'user') return 'stop';
  return /call_output$/.test(p.type ?? '') ? 'stop' : null;
}

/** 기록(JSONL)에서 마지막 사용자 글이나 도구 결과 뒤에 모델이 쓴 글. */
export function lastAnswer(jsonl) {
  const parts = [];
  const lines = jsonl.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let e;
    try {
      e = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const got = entryOf(e);
    if (got === 'stop') break;
    if (got) parts.unshift(...got);
  }
  return parts.join('\n');
}

function transcriptText(input, readFile, bytes) {
  if (typeof input.transcript_path !== 'string' || !input.transcript_path) return '';
  try {
    return lastAnswer(readFile(input.transcript_path, bytes));
  } catch {
    return '';
  }
}

/** Stop: 마지막 답변이 영어면 막는 출력, 아니면 null. */
export function decideStop(input, readFile = readTail) {
  if (!input || typeof input !== 'object' || input.stop_hook_active) return null;
  const given = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : '';
  const j = judge(given || transcriptText(input, readFile, STOP_TAIL));
  if (!j.english) return null;
  return {
    decision: 'block',
    reason: `마지막 답변이 영어입니다(한글 ${j.hangul}자, 영문 ${j.latin}자). 같은 내용을 한국어로 다시 써서 보고하십시오. 코드, 명령, 경로, 식별자, 오류 메시지는 원문 그대로 둡니다. ${EXCEPT} ${TAG}`,
  };
}

/** PreToolUse: 도구 직전에 보인 글이 영어면 맥락에 넣을 경고, 아니면 null. 도구는 막지 않는다. */
export function decidePreTool(input, readFile = readTail) {
  if (!input || typeof input !== 'object') return null;
  const j = judge(transcriptText(input, readFile, PRE_TAIL));
  if (!j.english) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      additionalContext: `방금 사용자에게 보인 글이 영어였습니다(한글 ${j.hangul}자, 영문 ${j.latin}자). 도구 사이의 진행 설명도 한국어로 씁니다. ${EXCEPT} ${TAG}`,
    },
  };
}

/** 명령줄 모드와 훅 입력 글로 낼 출력 줄. 없으면 ''. */
export function run(argv, raw) {
  const decide = argv.includes('--stop') ? decideStop : argv.includes('--pre-tool') ? decidePreTool : null;
  if (!decide) return '';
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return '';
  }
  try {
    const out = decide(input);
    return out ? `${JSON.stringify(out)}\n` : '';
  } catch {
    return '';
  }
}

function readStdin() {
  return new Promise((done) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
      if (data.length > MAX_INPUT) process.stdin.destroy();
    });
    process.stdin.on('end', () => done(data));
    process.stdin.on('close', () => done(data));
    process.stdin.on('error', () => done(''));
  });
}

const invokedDirectly = () => {
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) {
  readStdin()
    .then((raw) => process.stdout.write(run(process.argv.slice(2), raw)))
    .catch(() => {})
    .finally(() => { process.exitCode = 0; });
}
