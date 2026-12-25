// 시험 도구: 자식 프로세스의 process.versions.node 를 다른 판으로 보이게 한다. 진입 파일의 판 확인만 시험하며 실제 기능은 바뀌지 않는다.
//   { env: { ...process.env, ...asNode('20.18.0') } }
const { BANKER_TEST_NODE_VERSION: wanted } = process.env;
if (wanted) Object.defineProperty(process, 'versions', { value: { ...process.versions, node: wanted } });

export const asNode = (version) => ({ NODE_OPTIONS: `--import=${import.meta.url}`, BANKER_TEST_NODE_VERSION: version });
// 두 persona 스킬의 진입 파일은 Node 22 미만이면 끝난다. 낮은 Node 에서 도는 시험(CI 의 Node 20)도 진입 파일을 건너뛰지 않게 한다.
export const ENTRY_ENV = Number(process.versions.node.split('.')[0]) < 22 ? asNode('22.21.0') : {};
