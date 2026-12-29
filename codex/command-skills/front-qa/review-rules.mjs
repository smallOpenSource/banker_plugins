#!/usr/bin/env node
/**
 * review-rules: the rules front-qa's plan reviewers read: ralph-qa's rules-for-review.md with what front-qa adds to it.
 *
 *   node review-rules.mjs <ralph-qa>/references/rules-for-review.md <repo>/.omc/plans/rules-for-review.md
 *
 * front-qa used to hand the addition over in the arguments of the plan skill. A session left it out of every reviewer's
 * instructions, and five rounds blocked on one line no tool of that repository could test. The reviewers do read the file.
 * It is the first command of every run, so it also notes the branch and gives the command for a new one (run-branch.mjs).
 * Exit: 0 written, 2 a wrong call or a file that cannot be read or written.
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { noteStart } from "./run-branch.mjs";

const AUTHOR = "## 계획을 쓰고 고치는 쪽";

export const REVIEWER_RULES = `### 자동으로 확인하지 못하는 부분

요구를 구현하는 방법이 있고, 자동으로 확인하려면 승인받지 않은 새 패키지나 저장소에 없는 환경이 필요한 부분은 blocker 가 아니라 참고다. 위 (3) 의 \`확인할 수 없는 수용 기준\` 에 들지 않는다.

- 계획에 "자동 시험으로 확인하지 못함" 과 대신 볼 근거(타입 검사, 코드 줄, 있는 도구로 되는 가장 가까운 시험)가 있으면 된다.
- 다음은 그 부분을 blocker 로 올릴 까닭이 아니다: 요구의 핵심임, 그 줄을 틀리게 바꿔도 시험이 통과함, 사용자의 결정이나 확인 기록이 없음.
- 있는 도구로 확인할 수 있는데 빠뜨린 것과, 확인하지 못하는데 시험이 확인한다고 적은 것은 blocker 다.

### \`TEST_FLOOR\` 상향

구현 뒤에 \`scripts/parity-gate.sh\` 의 \`TEST_FLOOR\` 를 게이트가 센 시험 수로 올리는 것은 이 작업을 시킨 front-qa 가 정한 변경이다.

- 그 값만 올린 변경은 계획에 없거나, 계획이 다른 파일만 바꾼다고 했거나, 게이트 기준에 옛 값이 적혀 있어도 blocker 로 내지 않는다. 되돌리라고 하지 않는다.
- 다음은 위 기준대로 본다: 값을 낮춘 것, 올린 값으로 게이트가 통과하지 않는 것, 그 파일의 다른 줄을 바꾼 것, 사용자의 요청이나 저장소 문서가 그 파일을 바꾸지 말라고 한 것.
`;

export const AUTHOR_RULES = `### 화면 조작이 있는 요구

1회차 계획부터 이렇게 적는다.

- 거르기, 차례, 합계 같은 계산은 순수 함수로 나눠 시험한다.
- DOM 이 없는 저장소에서도 React 의 입력 처리, 상태, 다시 그리기는 \`react-dom/server\` 로 이어서 시험한다. 렌더 도중 바뀐 상태는 같은 컴포넌트를 바로 다시 그린다. 입력 칸이 그 컴포넌트가 바로 돌려주는 요소 안에 있을 때 된다.

  \`\`\`js
  const find = (n, type) => (Array.isArray(n) ? n.map((x) => find(x, type)).find(Boolean) : n?.type === type ? n : n?.props ? find(n.props.children, type) : undefined);
  let typed = false;
  const Typing = (props) => {
    const tree = Page(props); // 시험할 컴포넌트를 함수로 부름
    if (!typed) { typed = true; find(tree, "input").props.onChange({ target: { value: "kim" } }); }
    return tree;
  };
  const html = renderToStaticMarkup(createElement(Typing, props)); // 입력한 뒤의 화면
  \`\`\`

- 그래도 남는 것(예: 실제 브라우저의 입력 이벤트)만 "자동 시험으로 확인하지 못함" 과 대신 볼 근거로 적는다. 시험이 확인한다고 적지 않는다. 완료 조건이나 사용자의 결정을 기다리는 항목으로 두지 않는다.

### \`TEST_FLOOR\` 상향

저장소의 \`scripts/parity-gate.sh\` 에 \`TEST_FLOOR\` 가 있으면 구현 뒤에 그 값을 게이트가 센 시험 수로 올린다. 1회차 계획부터 그것을 넣는다.

- 바꿀 파일 목록과 바꾸는 범위를 정한 문장(예: "이 파일 안에서 끝낸다")에 \`scripts/parity-gate.sh\`(\`TEST_FLOOR\` 값만 올림)를 함께 적는다.
- 게이트 기준은 지금 값(예: \`N >= 2\`)이 아니라 "올린 \`TEST_FLOOR\` 로 통과" 로 적는다.
`;

/** The reviewers' part goes at the end of their section, the author's at the end of the file. */
export function withFrontQa(rules) {
  const text = rules.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trimEnd();
  const at = text.indexOf(`\n${AUTHOR}\n`);
  if (at < 0) throw new Error(`기준 파일에 "${AUTHOR}" 절이 없음`);
  return `${text.slice(0, at + 1)}${REVIEWER_RULES}\n${text.slice(at + 1)}\n\n${AUTHOR_RULES}`;
}

export function main(argv) {
  if (argv.length !== 2) return ["사용법: node review-rules.mjs <ralph-qa 의 rules-for-review.md> <저장소>/.omc/plans/rules-for-review.md", 2];
  const [from, to] = argv.map((p) => resolve(p));
  try {
    const text = withFrontQa(readFileSync(from, "utf8"));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
    return [[`검토 기준을 썼음: ${to}`, noteStart(dirname(to))].filter(Boolean).join("\n"), 0];
  } catch (e) {
    return [`검토 기준을 쓰지 못함: ${e.message}`, 2];
  }
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2));
  console.log(out);
  process.exitCode = status;
}
