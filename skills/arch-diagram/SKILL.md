---
name: arch-diagram
description: "시스템 아키텍처 구성도를 PlantUML과 편집 가능 PPTX로 산출. '아키텍처 다이어그램'/'plantuml'/'pptx 다이어그램'/'구성도' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# arch-diagram — PlantUML + PPTX 아키텍처 다이어그램 산출

시스템 아키텍처/계층 구성도를 **코드 산출물**(PlantUML 소스 + PNG 렌더 + 편집가능 PowerPoint)로 만든다.
self-contained: 이 `SKILL.md` + `build_pptx_template.py`(데이터 주도 pptx 빌더 템플릿) + `check-hangul.mjs`(PNG 의 한글 확인) + `render-pptx.mjs`(LibreOffice 를 찾아 PPTX 를 그림으로 바꿈).

## When to use
- "아키텍처 다이어그램", "구성도", "시스템 계층도", "plantuml", "pptx 다이어그램", "아키텍처 그림"을 만들/고칠 때
- 계층/의존 트리(FE→BE→DB, 외부 서비스 연계 등)를 소스(puml)+렌더(png)+편집가능 덱(pptx)으로 동시 산출할 때

## 환경 / 사전요구 (예시 — 대상 박스에 맞게)
- PlantUML jar: `tools/plantuml-epl-*.jar` + `java`(예: 21) + **graphviz `dot`**(component/description 레이아웃 필수. 없으면 종료 0 인데 PNG 에 `Dot executable does not exist` 글만 나옴. 그때는 렌더 명령에 `-Playout=smetana` 를 더하면 dot 없이 그려짐, 1.2026.6 실측). jar 는 `docs-setup` 이 `~/bin/plantuml.jar` 에 둠
- **python-pptx** (`python3`)
- **한글 글꼴**(예: Noto Sans CJK KR): Java 가 그릴 수 있어야 PNG 의 한글이 나옴. `fc-list` 에 있어도 안 그려질 수 있고, 없는 이름은 Java 가 말없이 바꿈. 워크플로우 4의 `check-hangul.mjs` 로만 판단. 글꼴 설치는 사용자에게 먼저 물음
- **LibreOffice**(선택): PPTX 를 그림으로 볼 때 씀. 있는지는 워크플로우 6의 `render-pptx.mjs` 가 찾음. 찾기 전에 없다고 적지 않음

## 워크플로우
1. **토폴로지 확정 (코드 실측, 넘겨짚기 금지)**: 노드·엣지를 FE 설정(예: `config.json`의 apiBaseUrl/llmBaseUrl)·BE 설정(예: `application-*.yml`의 DB/캐시)·라우팅 코드(예: LLM→외부 호출) 등 file:LINE으로 확인. 코드에 없는 외부 인프라(GPU·생성형AI플랫폼 등)는 사용자 확인 + "미검증" 표기.
2. **PlantUML 작성** → `output/architecture/<name>.puml`. **인라인 색상**(`rectangle "Frontend\n:8080" as FE #E1F5FF`). 좌→우 트리는 `left to right direction`. shape 의미: `rectangle`(서비스)·`database`(DB 실린더)·`node`(HW/GPU 큐브)·`cloud`(외부 플랫폼).
3. **문법검사**: `java -jar tools/plantuml-epl-*.jar -checkonly <puml>` (exit 0). 실패 시 `cat <puml> | java -jar <jar> -syntax`로 **오류 라인 특정**(출력의 줄 번호는 0부터 세므로 1을 더함, 1.2026.6 실측).
4. **한글 확인 -> PNG 렌더 -> 육안검사(모두 필수)**: 렌더 전에 `node "<S>/check-hangul.mjs" <jar> <puml>`(`<S>` 는 이 SKILL.md 의 폴더). 글꼴 지정을 바꿀 때마다 다시 실행.
   - 종료 0: 렌더로 감.
   - 종료 1: 한글이 네모로 나옴. 출력에 쓸 수 있는 글꼴이 있으면 `<puml>` 의 글꼴 지정을 그것으로 바꾸고 다시 확인. 없으면 깨진다고 알리고 글꼴을 설치할지 물음. 설치하지 않으면 PNG 의 한글이 깨졌다고 보고.
   - 종료 2: 확인하지 못함. "한글 확인 못 함" 으로 보고.
   - 종료 0 이 아니면 그림을 어떻게 보았든 "한글 깨짐 없음" 이라 적지 않음.
   - 렌더: `java -jar <jar> -charset UTF-8 -tpng <puml>`. PNG 는 `<puml>` 옆에 생김. `-o <폴더>` 는 지금 폴더가 아니라 `<puml>` 의 폴더 기준이라 쓰지 않음(`output/architecture/output/architecture/` 가 생김). 출력명 = `@startuml <name>` → 원하는 파일명으로 `mv`. 종료 0 이어도 `Can't create cache file!` 이 나왔거나 PNG 가 0바이트면 글꼴 문제가 아니라 Java 가 임시 폴더에 쓰지 못한 것: `java "-Djava.io.tmpdir=<puml 의 폴더>" -jar <jar> -charset UTF-8 -tpng <puml>` 로 다시 그림. Read(이미지)로 **직접 육안확인**(한글 tofu·레이아웃·shape).
5. **편집가능 PPTX 빌드**: `build_pptx_template.py` 복사·수정(NODES/EDGES/OUT/TITLE) → `python3` 실행 → `output/architecture/<name>.pptx`. 네이티브 도형이라 PowerPoint에서 이동/편집 가능.
6. **PPTX 확인(둘 다 필수)**:
   - 구조: 재오픈해 슬라이드 수·커넥터(`p:cxnSp`)·화살촉(`a:tailEnd`)·경계이탈 0·노드 텍스트 확인.
   - 그림: `node "<S>/render-pptx.mjs" <pptx>` 를 실행함. LibreOffice 를 PATH 와 OS 의 기본 설치 자리에서 찾아 새 임시 폴더에 PNG 를 만듦. 설치나 내려받기는 하지 않음.
     - 종료 0: `그림:` 의 PNG 를 열어(Read, Codex 는 `view_image`) 글자·화살표·겹침·잘림을 봄. 고칠 것이 있으면 5부터 다시.
     - 종료 1: LibreOffice 는 있으나 바꾸지 못함. "없음" 이 아니라 나온 까닭을 적음. Codex 샌드박스 안이면 같은 명령을 `sandbox_permissions: "require_escalated"` 로 한 번 다시 청함.
     - 종료 3: 찾지 못함. LibreOffice(soffice)가 없다는 말은 이때만 함.
     - 어느 쪽이든 출력의 `보고할 줄:` 을 보고에 그대로 옮김. 이 명령을 돌리지 않았으면 "PPTX 를 그림으로 보는 확인은 하지 않음" 이라고 적음.
7. **배치 + 커밋**: 산출물(puml/png/pptx) → `output/architecture/`. 커밋은 **`git add <명시경로>` → `git diff --cached --stat` 검토 → commit**(인덱스 전체가 커밋되므로 pre-staged 혼입 방지). push는 사용자 "push" 시.

## 함정 (실측, 반드시 회피)
- **★PlantUML stereotype 중첩 skinparam 금지**: `skinparam rectangle { BackgroundColor<<x>> #.. }` 블록 → "Assumed diagram type: sequence" 문법오류(exit 200. 1.2026.6 에서는 통과). → **인라인 색상** `as X #RRGGBB` 사용.
- **렌더 출력 파일명** = `@startuml` 뒤 name. 원하는 파일명과 다르면 `mv` 필요.
- **python-pptx 화살촉**: connector에 `conn._element.spPr.get_or_add_ln()` 얻어 `a:tailEnd`(type=triangle) append(line.color 설정 후). add_connector만으론 화살표 없음.
- **python-pptx 한글**: run의 `<a:latin>`+`<a:ea>`+`<a:cs>` typeface 모두 지정(ea 누락 시 일부 뷰어 tofu).
- **soffice 를 직접 부르지 않음**: `--outdir` 을 산출물 폴더로 주면 같은 이름의 PlantUML PNG 를 묻지 않고 덮어씀. 이미 떠 있으면 아무것도 하지 않고 종료 0 이 됨. `render-pptx.mjs` 는 둘 다 피함.

## verify-before-claim (DoD)
"완료" 전 4-field: ① 변경 파일(git diff --stat) ② Evidence(checkonly exit 0 / `check-hangul.mjs` 의 종료 코드와 출력 줄 / PNG 육안 / pptx 구조검증 커넥터·화살촉 수 / `render-pptx.mjs` 의 `보고할 줄:`) ③ 검증 layer ④ Unknown(종료 0 이 아닌 한글 확인과 `render-pptx.mjs`·외부 인프라 미검증). ⏳ 0일 때만 "완료".

## 참고
- 빌더 템플릿: `build_pptx_template.py`(이 디렉터리) — 데이터 주도(NODES/EDGES), 화살표 자동 라우팅(parent right-center → child left-center)
- 산출 예시: `output/architecture/<name>.{puml,png,pptx}`
