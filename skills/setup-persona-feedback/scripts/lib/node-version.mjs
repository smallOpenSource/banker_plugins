// 진입 파일이 다른 모듈보다 먼저 읽는 파일. 낮은 Node 에서도 읽혀야 하므로 Node 16.7 에 없는 문법과 API 를 쓰지 않는다.
/** 이 Node 로 실행할 수 없으면 까닭, 있으면 null. */
export const nodeProblem = (version) => (Number(version.split('.')[0]) >= 22 ? null : `Node 22 이상 필요(지금 ${version}). setup-node 로 설치`);
