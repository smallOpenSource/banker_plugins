// Runs progress.mjs inside the engine's own test kit: claude plugin test <copy of the plugin folder>.
// hooks/progress.test.mjs covers the module against a stand-in engine (node --test); this file holds
// it to what the engine itself accepts and routes: the command's registration and run, the pane's
// open and close, and the drawing a terminal gets, pressed as a person would.
import { expect, mock, test } from 'claude-code/testing'

const START = { cwd: '/work', surface: 'terminal' as const, isInteractive: true }
const PANE = 'banker-progress'

// The engine beneath the plugins: the commands it registered, the panes it holds open (each with
// whether it is shown; false is a tab behind another plugin's pane), the opens it was asked for and
// the lines logged. As in Claude Code 2.1.296, an open resolves to nothing and raises a pane only
// with `focus`. `refuse` names a command it will not register; `panesDeny` refuses the pane list.
// `files` holds what `$.fs.read` finds; a path it does not hold is refused, as a missing file is.
type Below = { tool?: (e: any) => any; refuse?: string; panesDeny?: string; files?: Map<string, string>; readMs?: number }
const answer = (e: any): any => (e.tool === 'Bash' ? { result: {}, text: 'exit 1', isError: true } : { result: {}, text: 'ok' })

function beneath(on: any, { tool = answer, refuse, panesDeny, files = new Map(), readMs = 0 }: Below = {}) {
  const registered: { name: string; immediate?: true; argumentHint?: string }[] = []
  const open = new Map<string, boolean>()
  const opens: any[] = []
  const logged: string[] = []
  on('session.version', () => ({ value: { version: '2.1.296', base: '2.1.296' } }))
  on('command.register', (_: unknown, e: any) => {
    if (e.name === refuse) return { deny: 'taken by another plugin' }
    registered.push(e)
    return { value: { command: e.name } }
  })
  on('ui.log', (_: unknown, e: any) => {
    logged.push(e.text)
    return { value: undefined }
  })
  on('ui.panes', () => (panesDeny ? { deny: panesDeny } : { value: [...open].map(([id, isShown]) => ({ id, title: '진행 상황', isShown, isFocused: false, isPlaced: true })) }))
  on('ui.open', (_: unknown, e: any) => {
    opens.push(e)
    open.set(e.id, !open.has(e.id) || open.get(e.id) === true || e.focus === true)
    return { value: undefined }
  })
  on('ui.close', (_: unknown, e: any) => {
    open.delete(e.id)
    return { value: undefined }
  })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.end', (_: unknown, e: any) => ({ sessionId: e.sessionId }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'engine' }))
  on('tool.call', (_: unknown, e: any) => tool(e))
  on('fs.read', async (_: unknown, e: any) => {
    if (readMs) await new Promise((resolve) => setTimeout(resolve, readMs))
    return files.has(e.path) ? { value: files.get(e.path) } : { deny: `ENOENT: ${e.path}` }
  })
  on('fs.stat', (_: unknown, e: any) => (files.has(e.path)
    ? { value: { kind: 'file', size: files.get(e.path)!.length, mtimeMs: 0, isLink: false } } : { deny: `ENOENT: ${e.path}` }))
  return { registered, open, opens, logged }
}

const mountPane = ($: any) => $.ui.mount({
  plugin: 'banker', surface: 'terminal', component: 'Pane', requestId: PANE,
  props: { title: '진행 상황', isFocused: false, bodyColumns: 60, placement: 'dock' },
})

test('it registers /progress to run mid-turn, and the command toggles the pane', async ($, on) => {
  const { registered, open } = beneath(on)
  await $.session.start(START)
  expect(registered).toContainEqual(expect.objectContaining({ name: 'progress', immediate: true, argumentHint: '[show | on | off]' }))

  expect(await $.command.run({ command: 'progress', args: '' })).toEqual({})
  expect(open.has(PANE)).toBe(true)
  await $.command.run({ command: 'progress', args: 'show' })
  expect(open.has(PANE)).toBe(false)
  await $.command.run({ command: 'progress', args: 'on' })
  await $.command.run({ command: 'progress', args: 'on' })
  expect(open.has(PANE)).toBe(true)
  await $.command.run({ command: 'progress', args: 'off' })
  expect(open.has(PANE)).toBe(false)
  expect((await $.command.run({ command: 'progress', args: 'toggle' })).text).toMatch(/사용법/)
})

test('show raises the pane from behind another plugin\'s pane instead of closing it', async ($, on) => {
  const { open, opens } = beneath(on)
  await $.session.start(START)
  await $.command.run({ command: 'progress', args: '' })
  expect(opens[0].focus).toBeUndefined()
  open.set(PANE, false)
  await $.command.run({ command: 'progress', args: 'show' })
  expect(open.get(PANE)).toBe(true)
  expect(opens.at(-1)).toEqual(expect.objectContaining({ id: PANE, focus: true }))
})

test('the markdown fallback\'s name opens the pane too, so it never reaches the model', async ($, on) => {
  const { open } = beneath(on)
  await $.session.start(START)
  await $.command.run({ command: 'banker:progress', args: '' })
  expect(open.has(PANE)).toBe(true)
})

test('a command whose hook fails answers in words, so the fallback beneath never runs', async ($, on) => {
  beneath(on, { panesDeny: 'pane list unavailable' })
  await $.session.start(START)
  for (const command of ['progress', 'banker:progress']) {
    expect((await $.command.run({ command, args: '' })).text).toMatch(/^진행 상황 패널을 바꾸지 못했습니다\(/)
  }
})

test('a /progress the engine will not register is logged, and the session still starts', async ($, on) => {
  const { registered, logged } = beneath(on, { refuse: 'progress' })
  expect(await $.session.start(START)).toEqual({ cwd: '/work' })
  expect(registered.map((spec) => spec.name)).toEqual(['graceful-pause'])
  expect(logged.filter((line) => line.includes('/progress'))).toEqual([expect.stringMatching(/^\/progress 를 등록하지 못했습니다/)])
})

test('the pane lists the prompt as a step, folds its calls under the arrow, and describes what is pressed', async ($, on) => {
  beneath(on)
  await $.session.start(START)
  const ui = await mountPane($)
  expect((await ui.find({ key: 'idle' }))?.text).toBe('진행 중인 작업 없음')

  await $.turn.start({ text: 'README 를 고쳐 줘', turnId: 't1' })
  await $.tool.call({ tool: 'Read', file_path: '/repo/docs/README.md' })
  await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect((await ui.find({ key: 't-t1' }))?.text).toBe('README 를 고쳐 줘')
  expect(await ui.find({ key: 'c-1' })).toBeUndefined()

  await ui.press({ key: 'arrow-t-t1' })
  expect((await ui.find({ key: 'c-1' }))?.text).toBe('Read docs/README.md')
  expect((await ui.find({ key: 'row-c-2' }))?.text).toContain('실패')

  await ui.press({ key: 't-t1' })
  expect((await ui.find({ key: 'about' }))?.text).toMatch(/요청: README 를 고쳐 줘\. 진행 중, \d+초, 도구 호출 2회\(실패 1회\)\./)
  await ui.press({ key: 'c-2' })
  expect((await ui.find({ key: 'about' }))?.text).toMatch(/^Bash: npm test\. 실패, \d+초\.$/)

  await ui.press({ key: 'arrow-t-t1' })
  expect(await ui.find({ key: 'c-1' })).toBeUndefined()
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 1, isAborted: false })
  expect((await ui.find({ key: 'row-t-t1' }))?.text).toContain('완료')
  await ui.unmount()
})

test('a task list Claude keeps replaces the prompts as steps', async ($, on) => {
  beneath(on, { tool: (e: any) => (e.tool === 'TaskCreate' ? { result: { task: { id: '7', subject: e.subject } }, text: 'ok' } : { result: {}, text: 'ok' }) })
  await $.session.start(START)
  await $.turn.start({ text: '만들어 줘', turnId: 't1' })
  await $.tool.call({ tool: 'TaskCreate', subject: '설계', description: '구조를 정한다' })
  const ui = await mountPane($)
  expect((await ui.find({ key: 'k-7' }))?.text).toBe('설계')
  expect(await ui.find({ key: 't-t1' })).toBeUndefined()
  await ui.unmount()
})

test('a finished task list leaves the pane when the next prompt starts', async ($, on) => {
  beneath(on, {
    tool: (e: any) => (e.tool === 'TaskCreate'
      ? { result: { task: { id: '1', subject: e.subject } }, text: 'ok' }
      : { result: { success: true, taskId: '1', updatedFields: ['status'], statusChange: { from: 'pending', to: e.status } }, text: 'ok' }),
  })
  await $.session.start(START)
  await $.turn.start({ text: '만들어 줘', turnId: 't1' })
  await $.tool.call({ tool: 'TaskCreate', subject: '설계', description: '구조를 정한다' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
  const ui = await mountPane($)
  expect((await ui.find({ key: 'row-k-1' }))?.text).toContain('완료')
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 1, isAborted: false })
  await $.turn.start({ text: '다음 요청', turnId: 't2' })
  expect(await ui.find({ key: 'k-1' })).toBeUndefined()
  expect((await ui.find({ key: 'row-t-t2' }))?.text).toContain('진행 중')
  await ui.unmount()
})

test('a slash command reads as itself, and a background notice goes on with the last prompt\'s step', async ($, on) => {
  beneath(on)
  await $.session.start(START)
  const ui = await mountPane($)
  await $.turn.start({ text: '<command-message>banker:remains</command-message>\n<command-name>/banker:remains</command-name>\n<command-args>--all</command-args>', turnId: 't1' })
  expect((await ui.find({ key: 't-t1' }))?.text).toBe('/banker:remains --all')
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 1, isAborted: false })
  await $.turn.start({ text: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent "검토" completed</summary>\n</task-notification>', turnId: 't2' })
  expect((await ui.find({ key: 'row-t-t1' }))?.text).toContain('진행 중')
  await ui.press({ key: 'arrow-t-t1' })
  expect((await ui.find({ key: 'c-1' }))?.text).toBe('백그라운드 작업 끝남: Agent "검토" completed')
  await $.turn.complete({ turnId: 't2', reason: 'answer', answer: '', durationMs: 1, isAborted: false })
  expect((await ui.find({ key: 'row-t-t1' }))?.text).toContain('완료')
  await ui.unmount()
})

test('a plan file the session writes shows above the steps as a tree that folds, read again as a turn starts', async ($, on) => {
  const plan = '/work/.omc/plans/deploy.md'
  const files = new Map([[plan, '# 배포 계획\n\n## 작업 순서\n\n1. 설계\n2. 구현\n']])
  beneath(on, { files })
  await $.session.start(START)
  const ui = await mountPane($)
  await $.turn.start({ text: '계획을 세워 줘', turnId: 't1' })
  await $.tool.call({ tool: 'Write', file_path: plan, content: '' })
  expect((await ui.find({ key: 'plan' }))?.text).toBe('계획: 배포 계획')
  expect((await ui.find({ key: 'row-plan' }))?.text).toContain('2단계')
  expect(await ui.find({ type: 'Text', text: /^설계$/ })).toBeUndefined()
  const section = await ui.find({ type: 'Button', text: '작업 순서' })
  await ui.press({ key: section!.key! })
  expect(await ui.find({ type: 'Text', text: /^설계$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^1\.$/ })).toBeDefined()

  files.set(plan, '# 배포 계획\n## 작업 순서\n- [x] 설계\n- [ ] 구현\n')
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 1, isAborted: false })
  expect((await ui.find({ key: 'row-plan' }))?.text).toContain('1/2 완료')
  const rows = (await ui.findAll({ type: 'Box', text: /설계/ })).filter((b) => String(b.key).startsWith('row-n'))
  expect(rows[0]?.text).toContain('완료')

  await ui.press({ key: 'arrow-plan' })
  expect(await ui.find({ type: 'Text', text: /^설계$/ })).toBeUndefined()
  files.delete(plan)
  await $.turn.start({ text: '다음', turnId: 't2' })
  expect((await ui.find({ key: 'row-plan' }))?.text).toContain('1/2 완료')
  await ui.unmount()
})

test('a plan in the plans folder of CLAUDE_CONFIG_DIR shows: the engine lets the module read that variable', async ($, on) => {
  const plan = '/srv/설정 폴더/plans/slug.md'
  beneath(on, { files: new Map([[plan, '# 옮긴 계획\n\n- [ ] 설계\n']]) })
  mock.env(on, { CLAUDE_CONFIG_DIR: '/srv/설정 폴더/' })
  await $.session.start(START)
  const ui = await mountPane($)
  await $.turn.start({ text: '계획을 세워 줘', turnId: 't1' })
  await $.tool.call({ tool: 'Write', file_path: plan, content: '' })
  expect((await ui.find({ key: 'plan' }))?.text).toBe('계획: 옮긴 계획')
  await ui.unmount()
})

test('opening the pane offers the to-do tool, listed up front, and the list it gets becomes the steps', async ($, on) => {
  const offered: any[] = []
  on('tool.list', () => ({ value: ['Bash', 'TaskCreate'].map((name) => ({ name, description: '', mcp: false })) }))
  on('tool.register', (_: unknown, e: any) => {
    offered.push(e)
    return { value: { tool: `mcp__banker__${e.name}` } }
  })
  on('tool.describe', (_: unknown, e: any) => ({ description: e.description, isDeferred: true }))
  beneath(on)
  await $.session.start(START)
  await $.command.run({ command: 'progress', args: 'on' })
  expect(offered).toEqual([expect.objectContaining({ name: 'todo', inputSchema: expect.objectContaining({ required: ['todos'] }) })])
  const described = await $.tool.describe({ tool: 'mcp__banker__todo', description: 'd', isDeferred: true, provider: { plugin: 'banker', tier: 'user' } } as any)
  expect(described.isDeferred).toBe(false)

  const ui = await mountPane($)
  await $.turn.start({ text: '여러 단계 작업', turnId: 't1' })
  const answer: any = await $.tool.call({ tool: 'mcp__banker__todo', todos: [{ content: '설계', status: 'completed' }, { content: '구현', status: 'in_progress' }] } as any)
  expect(answer.result).toBe('진행 상황 패널에 할 일 2개를 보였습니다(진행 중 1개).')
  expect(await ui.find({ type: 'Button', text: '설계' })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: '여러 단계 작업' })).toBeUndefined()
  const refused: any = await $.tool.call({ tool: 'mcp__banker__todo', todos: 'x' } as any)
  expect(refused.deny ?? refused.text).toMatch(/배열/)
  await ui.unmount()
})

test('a plan longer than the pane draws shows its first 300 rows and says how many more', async ($, on) => {
  const plan = '/work/.omc/plans/long.md'
  const files = new Map([[plan, `# 긴 계획\n${Array.from({ length: 320 }, (_, i) => `- [ ] 단계 ${i + 1}`).join('\n')}\n`]])
  beneath(on, { files })
  await $.session.start(START)
  const ui = await mountPane($)
  await $.turn.start({ text: '긴 계획', turnId: 't1' })
  await $.tool.call({ tool: 'Write', file_path: plan, content: '' })
  expect(await ui.find({ type: 'Text', text: /^단계 300$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^단계 301$/ })).toBeUndefined()
  expect((await ui.find({ key: 'plan-more' }))?.text).toBe('외 20줄')
  expect((await ui.find({ key: 'row-t-t1' }))?.text).toContain('긴 계획')
  await ui.unmount()
})

test('/clear empties a mounted pane at once, not at the next prompt', async ($, on) => {
  beneath(on)
  await $.session.start(START)
  const ui = await mountPane($)
  await $.turn.start({ text: '작업', turnId: 't1' })
  expect((await ui.find({ key: 't-t1' }))?.text).toBe('작업')
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  expect(await ui.find({ key: 't-t1' })).toBeUndefined()
  expect((await ui.find({ key: 'idle' }))?.text).toBe('진행 중인 작업 없음')
  await ui.unmount()
})

test('a tool call alone redraws a mounted pane, a slow plan read included', async ($, on) => {
  const plan = '/work/.omc/plans/deploy.md'
  beneath(on, { files: new Map([[plan, '# 배포 계획\n\n## 작업 순서\n\n1. 설계\n']]), readMs: 40 })
  await $.session.start(START)
  const ui = await mountPane($)
  await $.turn.start({ text: '작업', turnId: 't1' })
  expect(await ui.find({ key: 'arrow-t-t1' })).toBeUndefined()
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(await ui.find({ key: 'arrow-t-t1' })).toBeDefined()
  await $.tool.call({ tool: 'Write', file_path: plan, content: '' })
  expect((await ui.find({ key: 'plan' }))?.text).toBe('계획: 배포 계획')
  await ui.unmount()
})
