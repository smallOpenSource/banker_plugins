---
name: rfp-author
description: "소프트웨어 외주 제안요청서(RFP)를 작성. 한국 공공과 금융, 국제 관행, AI 와 LLM 항목을 갖춘 골격을 씀. 'rfp'/'제안요청서'/'RFP 작성'/'외주 RFP' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# rfp-author — 외주 제안요청서(RFP) 저작 (요건 발의형 기본)

**시작**: 새 RFP 는 아래 "워크플로우" 0단계(`lfm` 조사)부터 차례로 밟는다. 작은 사업이어도 원고를 바로 쓰지 않는다. 사용자가 웹 조사를 빼 달라고 했으면 0단계에는 그 사실만 적고 1단계로 간다. 기존 초안의 검증만 맡았으면 5단계부터 한다.

특정 소프트웨어 프로젝트를 외부 IT 기업에 외주하는 RFP를, 검증한 **하이브리드 골격**(한국 공공/금융 제안요청서 + 국제 SW외주 모범사례 + AI/LLM 특수요건)으로 저작한다.
이 skill은 **self-contained 번들**(`SKILL.md` + `references/` + `templates/` + `scripts/`) — 검증 지식·템플릿·변환 스크립트를 함께 들고 다닌다.

> ★**기본 모드 = 요건 발의형**: PoC/기획 단계에서는 "동일재구현"이 아니라 기능·기술·보안·비기능 **요건만 발의**한다(제안사가 충족 방안을 제안). 벤더 발송본엔 현황(As-Is)·내부 SoT file:LINE·호스트/포트·내부식별자 비노출, 기획(planned)은 요건으로 공개. 실제 산출 구조 = [references/vendor-rfp-structure.md](references/vendor-rfp-structure.md). 동일재구현(스택을 제약으로 고정)이 명확한 경우에만 그 프레이밍을 선택.

## When to use
- "rfp", "제안요청서", "RFP 작성", "외주 RFP", "제안서", "외주 발주 문서"를 작성/검토할 때
- 어떤 소프트웨어 프로젝트(특히 풀스택+AI 시스템)를 **외주(요건 발의형)**하는 요구기능·기술/보안/비기능 요건·평가배점·계약조건을 만들 때
- 기존 RFP 초안의 **인용·반증경계·규제 currency**를 검증할 때

## 핵심 원칙 (불변)
1. **반증된 주장 금지** ([research-provenance.md](references/research-provenance.md) §2): ① 조달청 "±10점 분야별 가감" rule(0-3, 그런 rule 없음) ② 요구상세화가 구 「소프트웨어산업 진흥법」 제20조③ 법적의무(0-3, 구법 폐지) ③ 인터페이스 prefix `SIR`(실제 `INR`).
2. **currency**: 법적근거는 **2020 「소프트웨어 진흥법」** 인용. 구법 인용 금지.
   - 조문은 그 조문이 정하는 내용의 문장에만 붙인다. **제44조**는 요구사항 명확화와 공개, **제50조**는 과업심의위원회다. 요구사항을 기능, 성능 등으로 나누는 것은 법이 아니라 NIPA/SWIT 방법론이라 조문을 붙이지 않는다(korean-rfp-framework §4).
   - 발주자가 국가기관 등인지 자료로 알 수 없으면 이 조문을 인용하는 자리마다 〈OPEN: 적용 여부와 조문 발주자 확정〉 을 함께 쓴다.
3. **기밀 누출 금지**: SoT 전달·과업내용에 **시크릿·실데이터·외부 토큰 값** 절대 미기입(구조/요건만). `.env.*`·키·실패스워드·실제 호스트/포트 비노출.
4. **IP default 주의**: 저작권 default는 **개발사 보유** → 발주자 귀속은 **계약 명시 필수**("hereby assigns" 현재형 양도). 발송본의 계약 조건에 "산출물의 저작재산권 전부를 발주자에게 양도한다" 처럼 단정해서 쓴다. 빈말("IP는 우리 것", "계약서에서 정한다") 금지.
5. **OPEN 정직 표기**: 미검증 항목(예: 망분리/PIPA 조문 현행 호수·LLM 계약문구·LLM eval binary 임계·SoT 전달방식)은 RFP에 **〈OPEN〉**으로 명시. 추가 리서치나 법무 검토가 필요하다는 것은 `references/` 와 대화에만 적고, 발송본에는 〈OPEN: 발주자 확정〉 으로 쓴다. "정합 OK"/"아마도" 금지. 입력 자료(메모, SoT)에 없는 규모 수치와 회사 사정도 지어내지 않는다. 발송본의 그 자리에 〈OPEN: 발주자 확인〉 을 쓴다. 대화나 내부 메모에만 가정이라고 적는 것으로는 부족하다. 누가 무엇을 검토 중인지도 자료에 적힌 것만 적는다. 그런 내부 사정(검토, 결재, 예산 승인)은 자료에 있어도 발송본에는 쓰지 않고 대화와 내부 자료에만 적는다. 마지막 글과 이어진 질문의 답에서도 같다. 발송본에 〈OPEN〉 을 모은 부록이나 "발주 전 확정 항목" 절을 두지 않는다. 그 목록은 6단계의 명령이 `references/open-items.md`(발주자용)에 쓴다.
6. **verify-before-claim**: 모든 수치·조문·배점은 `references/`로 추적(인용 동반). 완료 전 4-field(① 변경 ② Evidence ③ 검증 ④ Unknown), ⏳=0일 때만 "완료". 커밋/푸시는 사용자 명시 시만.
7. **쪽번호·인용 의무**: 디자인/문서 SoT(예: 디자인 데크 PDF의 N쪽, 인용키 `<DesignRef(page-section)>`) 인용 시 **page-NNN/쪽번호 직접 기록**. file:LINE/page 없는 "정합 OK" 금지.
8. **벤더 노출 게이트**: 발송본엔 현황(As-Is)·내부 SoT file:LINE·실제 호스트/포트·내부식별자(보안필터 제품명/내부 테이블 prefix/모델ID)·"deep-research"·"lfm"/추적박스·내부 말("메모의", "사용자 지정", "결재 전", "법무팀 검토 중", "법무 확인", "발주 전 확정", "예산 공개 여부")·em-dash(`—`→`-`) 비포함. 내부 추적은 `references/`에만.

## 번들 구성
| 파일 | 내용 | 신뢰도 |
|---|---|---|
| [references/korean-rfp-framework.md](references/korean-rfp-framework.md) | 요구사항 15유형 + 7항목 작성표 + 공공 입찰 배점(80/20) + 목차 + 법적근거 | primary 검증 |
| [references/compliance-and-ai-llm.md](references/compliance-and-ai-llm.md) | 금융규제(전금감14의2/FSI CSP/위탁규정) + NIST AI 600-1 12위험 + 국제 계약절 | 한국·NIST primary / 국제계약 template+법무 |
| [references/this-project-scope.md](references/this-project-scope.md) | 프로젝트별 과업내용/산출물/기술요구(SFR/PER/ECR/INR/DAR/SER/COR…) 채우는 **빈 템플릿** | 프로젝트 SoT로 채움 |
| [references/research-provenance.md](references/research-provenance.md) | 출처·confidence·**반증 항목**·caveat·**OPEN 항목** | 추적성 백본 |
| [references/vendor-rfp-structure.md](references/vendor-rfp-structure.md) | ★**요건 발의형 벤더 RFP 10절 구조** + 직발주 간이배점(40/30/20/10) + 물량 명시 + 노출 게이트 | 실증 레시피 |
| [templates/rfp-skeleton.md](templates/rfp-skeleton.md) | 직발주(기본 모드)의 10절 틀. 요구사항표 + 간이배점표 + 검수 표 + 마일스톤 | 템플릿 |
| [templates/rfp-skeleton-public.md](templates/rfp-skeleton-public.md) | 공공 입찰의 틀. 제안서 작성 요령 + 80/20 배점표 + 입찰 유의사항 | 템플릿 |
| [scripts/vendor-check.mjs](scripts/vendor-check.mjs) | 발송본에 빠진 절, 남은 내부 말, 빈 검수 표를 찾음. 〈OPEN〉 의 수와 목록, 검수 지적의 처리를 냄 | 도구 |
| [scripts/md2docx.py](scripts/md2docx.py) | md→docx 변환(한국어 폰트·고정폭 표·페이지번호). pandoc/soffice 부재 환경용 → python-docx | 도구 |

## 워크플로우 (도구 오케스트레이션)
**안쪽 스킬이 끝나도 턴을 끝내지 않는다.** `lfm`, `ralplan`, `deep-research` 의 결과나 끝 글을 답으로 보내지 않고 같은 턴에서 다음 단계로 간다.

RFP 저작은 **저작 lane과 검수 lane을 분리**(자기승인 금지). 권장 순서:

0. **전문가 작업 방식 조사** — `lfm` 을 두 분야로 한 번씩 차례로 부른다. 인자는 `--no-questions` 와, ①은 `--next "rfp-author 0단계로 돌아가 넘길 글을 references/expert-practices.md 에 적고, 분야 ②로 lfm 을 부름"`, ②는 `--next "rfp-author 0단계로 돌아가 넘길 글을 references/expert-practices.md 에 더하고, 1단계를 시작함"` 이다. `lfm` 의 스크립트가 끝에 그 할 일을 알리면 답을 보내지 않고 그 일을 한다. `lfm` 은 도구가 아니라 함께 설치된 스킬이다: Claude Code `Skill("banker:lfm")`, Codex `$banker-lfm`(플러그인 설치는 `$banker:lfm`. 스킬 목록의 그 `SKILL.md` 를 읽고 이 세션이 절차를 직접 한다). 도구 목록에 없다는 까닭으로 없다고 적지 않는다. ① 과업의 분야(그 종류의 시스템을 잘 만드는 그룹이 어떤 단계, 산출물, 품질 기준, 검수로 일하는지) ② 소프트웨어 외주 발주와 제안 평가(공공 SW 사업 관리 지침을 내는 기관, 조달 기관 등). 결과는 `references/expert-practices.md` 에 내부 추적용으로 둔다. ①의 계획 적용 항목은 기능, 기술, 보안, 비기능 요건과 산출물, 검수 기준 후보가 되고, ②는 평가 기준, 마일스톤, 검수 절차 후보가 된다. 2단계 합의에서 `M-n` 마다 적용, 조정, 제외를 정한다. 벤더 발송본에는 그룹 이름, 출처, `lfm` 이라는 말을 넣지 않는다(노출 게이트). `lfm` 이 "웹 조사 불가" 로 끝나거나 정한 만큼(분야마다 그룹 6곳) 열고도 결과를 내지 못하면 "전문가 작업 방식 조사 못 함: <까닭>" 과 `lfm` 이 연 주소마다의 결과를 `references/expert-practices.md` 에 적고 진행한다. 연 것만 적는다. `lfm` 을 부르지 않은 것과 시간이 걸린다는 것은 까닭이 아니다.
1. **과업내용 추출** — 현 코드/spec → 요구사항. `research`(OMC 5 에서 삭제된 `deep-dive` 의 대체) 또는 agent `feature-dev:code-explorer` 로 화면·API·데이터·외부연계를 SFR/INR/DAR로 도출 → `references/this-project-scope.md` 채움(file:LINE 동반). 디자인은 PDF/이미지 추출 도구로 `<DesignRef(page-section)>` 형태 인용키 추출.
2. **구조·범위·배점 합의** — `ralplan --deliberate`로 RFP 구조·15유형 범위·평가 정성/정량 배점을 Planner→Architect→Critic 합의(Planner는 SoT word-for-word 인용 의무). broad/risky 결정만. 틀과 배점표는 발주 방식으로 함께 하나만 고른다: 직발주(기본 모드)는 `templates/rfp-skeleton.md`(vendor-rfp-structure §1 의 10절)와 간이배점(기술 40, 보안 30, 일정·사업관리·수행인력 20, 가격 10. 같은 문서 §2), 공공 입찰은 `templates/rfp-skeleton-public.md`(korean-rfp-framework §5)와 기술 80, 가격 20(같은 문서 §3). 자료에 공공 입찰이라는 말이 없으면 직발주다. 두 방식을 섞지 않는다. `references/expert-practices.md` 의 `M-n` 마다 판정(적용, 조정, 제외)과 이유를 합의에 포함한다.
   - 부르기 전에 검토 기준을 계획 폴더에 복사한다. 아무도 기준을 옮겨 적지 않게 하려는 것이다. `<RQ>` 는 ralph-qa 의 `references` 폴더다(아래 `codex-plan.md` 가 있는 폴더. Claude Code 는 `<S>/../ralph-qa/references`). `<R>` 은 사본의 절대 경로 `<저장소>/.omc/plans/rules-for-review.md`(Codex `<저장소>/.omx/plans/rules-for-review.md`)다.
     ```bash
     node -e "const f=require('fs'),p=require('path'),[,a,b]=process.argv;f.mkdirSync(p.dirname(b),{recursive:true});f.copyFileSync(a,b)" "<RQ>/rules-for-review.md" "<R>"
     ```
   - 인자 끝에 아래 글을 글자 그대로 붙인다. `<R>` 만 실제 경로로 바꾼다(Codex 의 OMX `$ralplan` 도 같다. `codex-plan.md` 에는 들어 있다).
     ```text
     검토자에게(회차마다 Architect 와 Critic 의 지시 맨 앞에 글자 그대로 넣음): 먼저 <R> 를 끝까지 읽고 그 파일의 `검토자` 절로 판정하라. 읽지 못하면 판정하지 말고 읽지 못했다고만 답하라.
     그 줄 뒤에 넣을 것: 사용자의 요청 원문(줄이거나 바꿔 쓰지 않음), 계획과 함께 볼 자료의 경로, deliberate 인지, 2회차부터 앞 회차의 blocker 와 처리, Critic 이면 Architect 의 답. 넣지 않을 것: 기준을 줄여 옮긴 글, 새 blocker 를 찾으라는 말, 살펴볼 위험, 바라는 판정.
     계획을 쓰고 고치는 쪽: 쓰기 전과 고치기 전마다 <R> 의 `계획을 쓰고 고치는 쪽` 절을 읽고 그대로 지킨다.
     ```
   - `ITERATE` 나 `REJECT` 는 계획의 끝이 아니다. 고친 안을 Architect 와 Critic 에게 다시 보여 합의하거나 5회를 다 쓸 때까지 한다. 합의는 Critic 이 `APPROVE` 이고 Architect 가 `BLOCK` 이 아닌 것이다. `codex-plan.md` 로 했으면 같은 회차의 둘이 모두 `VERDICT: APPROVE` 인 것이다. 검토자의 blocker 를 스스로 참고로 낮추지 않는다. 판정은 검토자의 판정 줄로만 읽는다. 그 줄이 `APPROVE` 가 아니면 "고치면 재검토 없이 승인" 같은 말이 붙어 있어도 승인이 아니다. 그런 답을 받으면 고친 뒤 그 검토자에게 고친 곳을 다시 보여 `APPROVE` 판정 줄을 받는다(`codex-plan.md` 로 계획했으면 그 절차의 새 회차로 받는다). 합의하지 못하면 가장 나은 안과 남은 지적, 실제로 돌린 회차 수(한도가 아님)를 보이고 묻는다. 합의했다고 적지 않는다.
   - Codex: 이 세션의 `spawn_agent` 인자에 `agent_type` 이 있으면 OMX `$ralplan --deliberate` 를 부르고 계획만 쓰고 멈추라고 넘긴다(`$ultragoal` 로 넘어가지 않음). 없으면 OMX `$ralplan` 을 부르지 않고 대체 절차 `codex-plan.md`(Codex npm 길 `<S>/../banker-ralph-qa/references/codex-plan.md`, 플러그인 길 `<S>/../ralph-qa/references/codex-plan.md`, `<S>` 는 이 스킬 폴더)를 읽어 `--deliberate` 로 따른 뒤 3단계로 이어 간다. OMX `$ralplan` 은 역할을 지정할 수 없으면 멈추기 때문이다. 부른 OMX `$ralplan` 이 검토자 판정이 하나도 나오기 전에 실행 오류로 끝나도 같은 대체 절차로 이어 간다. 합의 실패나 사용자의 결정이 필요한 멈춤은 해당하지 않는다.
3. **섹션 병렬 작성** — 5+ 섹션이면 `team`(워커별 절 담당), 소규모는 agent `oh-my-claudecode:writer`. 각 절은 2단계에서 고른 틀을 채우고 `references/`를 인용. 틀의 절은 이름과 차례를 지켜 모두 두고, 합치거나 빼지 않는다.
4. **미검증 보강** — OPEN 항목(특히 망분리/PIPA/보안성심의/secure-coding)은 `autoresearch`/`deep-research`(0단계의 `lfm` 처럼 `banker` 이름으로 부른다) 또는 agent `document-specialist`로 **추가 리서치 후** SER에 반영. 미보강 시 〈OPEN〉 유지.
5. **검수(별도 lane)** — 변환 전에 반드시 한다. 이 스킬이 하위 에이전트를 명시해 요청하는 단계다. 저자가 아닌 에이전트에 원고와 입력 자료와 `references/` 의 경로, 아래 목록만 넘긴다. Claude Code 는 agent `oh-my-claudecode:critic` 또는 `verify`, 그 이름이 목록에 없으면(OMC 가 없는 세션) `general-purpose` 를 부른다. Codex 는 `spawn_agent`(`agent_type` 과 `model` 없이. v2 는 `fork_turns="none"`, v1 은 `fork_context` 를 주지 않음).
   - 넘기기 전과 지적을 고친 뒤마다 `node "<S>/scripts/vendor-check.mjs" <발송본.md>` 를 돌린다(`<S>` 는 이 스킬 폴더. 2단계에서 공공 입찰을 골랐을 때만 파일 앞에 `--public`). 빠진 절도 알린다. 종료 0 이면 넘기고, 1 이면 나온 줄을 고친 뒤 다시 돌린다. 업체가 봐도 되어 둔 줄은 까닭과 함께 넘긴다. 2 는 확인하지 못한 것이다.
   - ① 반증 항목 미혼입 ② currency(2020 진흥법) ③ 인용 추적성: 조문 번호마다 references 의 조문 제목과 문장 내용이 맞는지, 적용 대상을 모르면 〈OPEN〉 이 있는지 ④ 기밀 누출 0
   - ⑤ 절 구성과 배점표가 발주 방식과 맞고(직발주는 vendor-rfp-structure §1 의 10절과 간이배점, 공공 입찰은 korean-rfp-framework §5 와 80+20) 배점의 합이 100
   - ⑥ 발송본의 규모 수치와 배경 문장이 하나씩 입력 자료에 있음. 없는 것은 〈OPEN〉
   - ⑦ 계약 조건에 산출물의 권리를 발주자에게 양도한다는 단정 문장이 있음. "계약서에서 정한다" 만 있으면 불합격
   - ⑧ 산출물마다 검수 방법과 합격 조건이 표에 있음. "검수 기준을 명시한다" 만 있거나 합격 조건으로 맞고 틀림을 가릴 수 없으면 불합격
   - ⑨ 요구사항마다 되어야 할 결과와 확인 방법이 있음. "범위와 권한을 제안한다" 로만 끝나면 불합격
   - ⑩ 업체가 모르는 내부 자료, 작성 지시, 결재나 검토 사정을 가리키는 말이 없음. 출처 열과 〈OPEN〉 안도 봄. "법무 확인" 같은 말과, 이름이 무엇이든 발주자가 정할 것을 모은 부록이나 절이 있으면 불합격
   - 검수하는 쪽에 지적마다 1부터 번호를 매기고(가벼운 것도 셈) 끝에 `지적 <수>건` 을 적으라고 한다. 답을 받으면 지적을 모두 `references/review-findings.json`(내부용, 발송하지 않음)에 적고, 고치면서 채운다. `total` 은 검수 답의 수다. 파일은 UTF-8 로 쓴다.
     ```json
     {"total": 2, "items": [
       {"no": 1, "what": "지적한 내용", "done": true, "before": "없어져야 할 글", "after": "원고에 새로 쓴 글"},
       {"no": 2, "what": "지적한 내용", "done": false, "why": "반영하지 않은 까닭"}]}
     ```
     `before` 와 `after` 는 원고의 글자 그대로 쓰고, 여러 곳이면 배열로 쓴다. 지적한 말이 다른 줄에도 있으면 `before` 에는 그 말만 짧게 적어 남은 곳까지 찾게 한다. 더하기만 했으면 `before` 를, 지우기만 했으면 `after` 를 뺀다. `what` 은 검수 답의 말을 뜻을 바꾸지 않고 옮긴다. 따르지 않았거나 일부만 고쳤으면 `false` 로 두고 까닭과 남은 것을 `why` 에 적는다. 빼라는 글을 두고 제목만 바꾼 것은 반영이 아니다.
   - 하위 에이전트를 부르는 도구가 없거나 부름이 실패한 때만 건너뛴다. 위 이름이 목록에 없는 것은 건너뛸 까닭이 아니다. 그때는 마지막 글에 "별도 검수를 하지 않음" 과 까닭을 적는다. 저자가 직접 한 점검은 검수로 치지 않는다.
6. **산출물 변환** — 5단계의 검수 답을 받았거나, 부를 도구가 없거나 부름이 실패한 뒤에만 `md2docx.py` 를 돌린다. 5단계의 지적을 고친 원고로 한다. 아래 §산출물.
   - 변환 직전에 `node "<S>/scripts/vendor-check.mjs" --findings references/review-findings.json --decisions references/open-items.md <발송본.md>` 를 돌린다(공공 입찰은 `--public` 도. 검수를 하지 못했으면 `--findings` 를 뺌). 지적이 남았다고 나오면 고치거나 `false` 와 까닭으로 바꾸고 다시 돌린다. 원고를 또 고치면 이 명령과 변환을 다시 한다.
   - 마지막 글과 그 뒤의 답에 적는 〈OPEN〉 의 수, 정할 것의 목록과 그 파일의 경로, 예산과 개인정보 처리 위탁의 상태, 지적의 처리는 마지막으로 돌린 출력의 "답에 그대로 옮길 줄" 만 글자 그대로 옮긴다. 마지막 글에는 그 줄을 하나도 빼지 않는다. 직접 세거나 다른 명령으로 세지 않는다. `반영 안 함` 이 0건이 아니면 "모두 반영했다" 고 쓰지 않고, 반영하지 않은 지적의 줄도 빠짐없이 옮긴다.

| 작업 | 권장 도구 |
|---|---|
| 전문가 작업 방식(과업 분야, 외주 발주) | `lfm` |
| 과업내용 추출(코드→요구) | `research`(구 `deep-dive`) / `feature-dev:code-explorer` / PDF·이미지 추출 도구 |
| 구조·배점 합의 | `ralplan --deliberate`(Codex 에서 `agent_type` 이 없거나 판정 전에 실행 오류로 끝나면 2단계의 `codex-plan.md`) |
| 섹션 병렬 저작 | `team` / `oh-my-claudecode:writer` |
| OPEN 추가 리서치 | `autoresearch` / `deep-research` / `document-specialist` |
| 검수(반증·인용·기밀) | `oh-my-claudecode:critic` / `verify` / `general-purpose`(앞의 이름이 없을 때) / `pr-review-toolkit:comment-analyzer` |
| 산출물(.docx) | 번들 `scripts/md2docx.py` · (.xlsx/.pptx는 python-openpyxl/python-pptx) |

## 산출물 변환 (md → docx)
**pandoc/soffice 부재 환경 + Anthropic docx/pptx Agent Skill 미동작**(claude.ai/API/AWS/Foundry 런타임 전용)일 때 → 번들 **`scripts/md2docx.py`**(python-docx) 사용:
- 먼저 확인: `(cd ~ && python -c "import docx")`. 실행에 쓸 `python` 과 같은 것으로. 종료 0 이면 설치하지 않음. 실패할 때만 설치 명령 `(cd ~ && python -m pip install python-docx)` 을 보이고, 사용자가 승인한 뒤 설치.
- 실행: `python scripts/md2docx.py <in.md> <out.docx> [폰트]`. 처리: 한국어 폰트(`w:rFonts` ascii/hAnsi/**eastAsia**/cs — eastAsia 누락 시 한글 깨짐)·헤딩(`#`~`######`)·타이틀 20pt·blockquote 8pt italic·불릿(2단계까지)·**굵게**·**고정폭 표**·footer **페이지번호**(PAGE 필드). 번호 목록은 번호를 글로 남기고, 가로줄(`---`)은 옮기지 않음. 코드펜스와 링크는 처리하지 않으니 원고에서 뺌.
- ★**표 컬럼폭 함정**: 고정 레이아웃(`w:tblLayout type=fixed`)에서 Word는 `cell.width`가 아니라 **`w:tblGrid/w:gridCol@w:w`(twips=inch×1440)**로 렌더 → gridCol에 직접 set해야 비균등폭(미설정 시 균등폭으로 보임). 맨왼쪽 컬럼은 셀 텍스트 길이로 fit-content(CJK ~0.14"/ascii ~0.08"), 나머지 균등(합은 본문 폭, 기본 쪽 설정에서 6.0").
- xlsx 평가배점표·pptx 요약은 python-openpyxl/python-pptx 직접. Anthropic docx/xlsx/pptx/pdf Agent Skill은 API/claude.ai 런타임에서만 동작.

## 함정 (반드시 확인)
- **반증 혼입**: ±10점 가감·구법 제20조③·`SIR` — 그럴듯해서 새어들기 쉬움. 검수 lane에서 grep.
- **stale citation**: "spec 정합"식 빈말 금지 — file:LINE/`<DesignRef(page-section)>`/조문번호 직접 인용.
- **source-strength 혼동**: 한국 규제·NIST=primary, 국제 계약절=template+법무 secondary(한국법 검토 전 mandate처럼 단정 금지). IP-assignment default는 반대.
- **배포 환경 혼동**: 운영 타깃 구성(웹서버/WAS/HTTP 버전 등)을 ECR로, dev simple-run divergence는 참고로만(this-project §운영/dev 구분).
- **벤더 문서 내부누출**: 요건 발의형 벤더 RFP에 내부 SoT `file:LINE`·실제 호스트/포트·내부식별자(보안필터 제품명·내부 테이블 prefix·모델ID)·"deep-research"·"lfm"/추적박스 **절대 비포함**. 내부 추적은 `references/`에만(검수 lane grep).
- **md→docx 표 균등폭**: §산출물 gridCol 함정 — `cell.width`만 set 시 표가 균등폭으로 렌더. `w:gridCol@w:w` 직접 set.

References: `references/*` (5종 — vendor-rfp-structure 포함) · `templates/rfp-skeleton.md`, `templates/rfp-skeleton-public.md` · `scripts/vendor-check.mjs` · `scripts/md2docx.py`.
