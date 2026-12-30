// 원고(guide.md)를 읽음. 지원하지 않는 꼴은 넘기지 않고 줄 번호와 함께 알림
import { has } from './common.mjs';

export const SHELLS = {
  bash: ['bash', 'bash'], sh: ['bash', 'sh'], zsh: ['bash', 'zsh'], bat: ['cmd', 'cmd'], cmd: ['cmd', 'cmd'],
  powershell: ['powershell', 'PowerShell'], ps1: ['powershell', 'PowerShell'], pwsh: ['powershell', 'PowerShell'],
  text: ['text', '내용'], output: ['output', '출력 예'],
};

const ODD = [
  [/^\s+\S/, '줄 앞의 빈칸(들여 쓴 목록, 들여 쓴 명령)은 못 씀. 단계를 나누거나 한 단계 목록으로 씀'],
  [/^#{4,}\s/, '제목은 # ## ### 까지만'], [/^#+[^#\s]/, '제목의 # 뒤에 빈칸이 없음'],
  [/^>/, '인용(>)은 못 씀. 보통 문단이나 "경고" 로 시작하는 문단으로 씀'],
  [/^[*+] /, '목록은 "- " 로 씀'], [/^~~~/, '명령 칸은 ``` 로 씀'], [/^(-{3,}|={3,}|\*{3,}|_{3,})\s*$/, '가로줄은 못 씀'],
  [/^:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)+\s*$/, '표는 줄마다 | 로 시작하고 | 로 끝냄'], [/^<\/?[a-z][a-z0-9]*(\s[^>]*)?>|^<!--/, 'HTML 은 못 씀'], [/^\d+\)/, '번호 목록은 "1. " 로 씀'],
];

const NUMBER = /^(\d+)\. +(\S.*)$/;
const cells = (r) => r.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

class Reader {
  constructor(text, report) {
    Object.assign(this, { lines: text.replace(/\n+$/, '').split('\n'), report, i: 0, title: '', lead: [], places: [] });
  }

  push(node) { (this.step?.nodes ?? this.place?.lead ?? this.lead).push(node); }

  heading(depth, name) {
    const line = this.i++ + 1;
    if (depth === 1) {
      if (this.title || this.place) this.report('error', line, '큰 제목(#)은 맨 위에 하나만');
      this.title ||= name;
    } else if (depth === 2) {
      if (this.places.some((p) => p.name === name)) this.report('error', line, `같은 이름의 자리(##)가 둘: ${name}`);
      this.step = null;
      this.places.push(this.place = { name, line, lead: [], steps: [] });
    } else if (!this.place) this.report('error', line, `단계(###) 앞에 자리(##)가 없음: ${name}`);
    else {
      if (this.place.steps.some((s) => s.name === name)) this.report('error', line, `한 자리에 같은 이름의 단계(###)가 둘: ${name}`);
      this.place.steps.push(this.step = { name, line, nodes: [] });
    }
  }

  fence([, ticks, lang, rest]) {
    const line = this.i + 1, shut = new RegExp(`^\`{${ticks.length},}\\s*$`), end = this.lines.findIndex((s, n) => n > this.i && shut.test(s));
    if (end < 0) { this.report('error', line, '``` 로 닫지 않음'); this.i = this.lines.length; return; }
    const body = this.lines.slice(this.i + 1, end).join('\n'), next = this.lines.slice(line, end).findIndex((s) => s.trimStart().startsWith(ticks));
    this.i = end + 1;
    if (next >= 0) this.report('error', line + next + 1, `명령 칸 안에 ${ticks} 로 시작하는 줄이 있음. 앞의 칸을 닫지 않았거나, 닫는 줄 앞에 빈칸이 있음`);
    const more = /(?:\s*\[(?:\s*\+\w+)+\s*\])+$/.exec(rest);
    if (!has(SHELLS, lang)) { this.report('error', line, `명령 칸의 종류가 없거나 모르는 것: "${lang}". ${Object.keys(SHELLS).join(', ')} 만`); return; }
    if (rest.includes('`')) this.report('error', line, '명령 칸 머리에는 ` 를 못 씀. md 에서 칸이 열리지 않아 뒤의 글이 모두 깨짐');
    if (!body.trim()) this.report('error', line, '빈 명령 칸');
    const [shell, label] = SHELLS[lang], where = rest.slice(0, more?.index).trim();
    if (where.includes('[+')) this.report('error', line, '보일 입력란은 칸 머리의 맨 끝에 [+이름] 으로 적음');
    this.push({ t: 'cmd', line, lang, shell, label, where, more: more?.[0].match(/\w+/g) ?? [], body });
  }

  table() {
    const from = this.i;
    while (this.lines[this.i]?.startsWith('|')) this.i++;
    const rows = this.lines.slice(from, this.i).map(cells);
    if (rows.length < 3 || !rows[1].every((c) => /^:?-+:?$/.test(c))) { this.report('error', from + 1, '표는 머리, |---| 줄, 내용 한 줄 이상이어야 함'); return; }
    rows.forEach((r, n) => { if (r.length !== rows[0].length) this.report('error', from + n + 1, `표의 칸 수가 머리와 다름(${r.length}, 머리 ${rows[0].length})`); });
    this.push({ t: 'table', line: from + 1, head: rows[0], rows: rows.slice(2) });
  }

  addItem(items, line, s) {
    if (/^(?:[-*+] |> |\[[ xX]\] )/.test(s)) this.report('error', line, '목록 안의 목록, 인용, 할 일 칸은 못 씀');
    items.push(s);
  }

  bullets() {
    const items = [], line = this.i + 1;
    for (let m; (m = /^- +(\S.*)$/.exec(this.lines[this.i] ?? '')); this.i++) this.addItem(items, this.i + 1, m[1]);
    this.push({ t: 'ul', line, items });
  }

  // 번호 목록. 빈 줄만 사이에 두고 번호가 이어지면 한 목록. 첫 번호(start)는 원고대로
  numbers() {
    const items = [], line = this.i + 1, nums = [];
    for (let m; (m = NUMBER.exec(this.lines[this.i] ?? '')); this.i = this.numberAt(nums)) {
      nums.push(Number(m[1]));
      this.addItem(items, this.i + 1, m[2]);
    }
    const [start] = nums;
    if (!nums.every((n, i) => n === start + i) && !nums.every((n) => n === start)) this.report('warn', line, `번호가 차례대로가 아님(${nums.join(', ')}). 화면에는 ${start} 부터 차례로 나옴`);
    this.push({ t: 'ol', line, start, items });
  }

  numberAt(nums) {
    let at = this.i + 1;
    if (NUMBER.test(this.lines[at] ?? '')) return at;
    while (this.lines[at]?.trim() === '') at++;
    return Number(NUMBER.exec(this.lines[at] ?? '')?.[1]) === nums.at(-1) + 1 ? at : this.i + 1;
  }

  text(s) {
    const line = this.i++ + 1, odd = ODD.find(([re]) => re.test(s));
    if (odd) this.report('error', line, odd[1]);
    else this.push({ t: 'p', line, text: s, warn: /^경고(?![가-힣])/.test(s) });
  }

  next() {
    const s = this.lines[this.i], h = /^(#{1,3}) +(.+?)\s*$/.exec(s), f = /^(`{3,})([^\s`]*)\s*(.*?)\s*$/.exec(s);
    if (!s.trim()) this.i++;
    else if (h) this.heading(h[1].length, h[2]);
    else if (f) this.fence(f);
    else if (s.startsWith('|')) this.table();
    else if (/^- \S/.test(s)) this.bullets();
    else if (NUMBER.test(s)) this.numbers();
    else this.text(s);
  }

  run() {
    while (this.i < this.lines.length) this.next();
    if (!this.title) this.report('error', 1, '큰 제목(# 제목)이 없음');
    if (!this.places.length) this.report('error', 1, '자리(## 이름)가 없음');
    return { title: this.title, lead: this.lead, places: this.places };
  }
}

export const parse = (text, report) => new Reader(text, report).run();

// 모든 덩어리를 자리, 단계와 함께 차례로
export function* nodes(doc) {
  for (const node of doc.lead) yield { node };
  for (const place of doc.places) {
    for (const node of place.lead) yield { place, node };
    for (const step of place.steps) for (const node of step.nodes) yield { place, step, node };
  }
}

export const textsOf = (n) => (n.t === 'p' ? [n.text] : n.t === 'table' ? [n.head, ...n.rows].flat() : n.items ?? []);
