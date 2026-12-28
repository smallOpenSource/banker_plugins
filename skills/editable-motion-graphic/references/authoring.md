# 소스 쓰기

목차
1. 프로젝트 폴더
2. `project.json`
3. `scene.py`
4. 그림을 본떠 입체로 만들기
5. 화면
6. 보기 좋게 만드는 기준
7. 사이트에 넣기
8. 막혔을 때
9. 한계

## 1. 프로젝트 폴더

```
<프로젝트>/
  project.json              값
  scene.py                  물건과 움직임
  screens/<이름>/index.html  판에 비치는 화면. 글자가 있으면 움직이지 않아도 이것
  screens/<이름>.png         받은 사진이나 화면을 그대로 비출 때만
  ref/                      장면이 읽는 그림. 본뜰 그림과 재질 그림. 없어도 됨
  cache/                    렌더한 그림. 지우면 다시 만듦
  out/                      결과
```

- 버전 관리에는 `cache/` 와 `out/` 을 뺀 나머지를 넣는다.
- Blender 가 없는 PC 로 옮겨 화면만 고치려면 `cache/` 도 함께 옮긴다. 두 PC 의 스킬 판이 같아야 한다.
- 장면이 읽는 파일은 `ref/` 에 둔다. `from_png` 와 `match` 에는 `"ref/mark.png"` 로, Blender 함수에는 `str(pathlib.Path(__file__).parent / "ref/paint.png")` 로 준다. 프로젝트 밖이나 `screens/` 의 그림은 종료 2 로 막는다. 내용이 바뀌어도 알아챌 수 없기 때문이다.
- 렌더하는 동안 소스를 고쳐도 된다. `project.json` 은 `build` 를 시작할 때, 화면과 장면은 그것을 렌더하기 시작할 때의 소스로 나온다. 그 뒤에 고친 것은 다음 `build` 에 들어간다. `build` 는 화면을 먼저, 입체 층을 나중에 렌더한다.
- `cache/middle.png` 는 영상의 길이 절반인 장이다. `build` 가 영상에서 풀어 낸다.
- 다른 PC 로 옮기다 잘린 층은 다음 `build` 가 알아보고 그 장만 다시 그린다. "그림이 깨져 읽지 못했습니다" 가 나오면 메시지가 말하는 파일을 지우고 다시 실행한다.
- `cache/` 는 저절로 줄지 않는다. 크면 지운다. 크기는 `out/report.json` 의 `cacheBytes` 에 있다.

## 2. `project.json`

| 칸 | 뜻 | 기본 |
|---|---|---|
| `size` | 그림 크기 `[가로, 세로]`. 짝수 | `[1440, 900]` |
| `fps` | 초당 장 수. 정수 | `30` |
| `length` | 길이(초) | `4.5` |
| `params` | `scene.py` 에 그대로 넘기는 값. 색, 시각, 크기 | `{}` |
| `camera` | `{"elev": 4, "lens": 100}`. `elev`(내려다보는 각도, 도), `lens`(mm) | `4`, `100` |
| `samples` | 표본 수 `{"motion": 16, "still": 64}`. `motion`(움직이는 장), `still`(첫 그림과 끝 그림) | `16`, `64` |
| `stillScale` | 첫 그림과 끝 그림의 배율. 고밀도 화면에서 또렷하게 | `1.5` |
| `screens` | 화면 이름마다 `src`(파일), `size`(픽셀. PNG 는 적지 않음), `start`(틀기 시작할 초) | `start` 는 `0` |
| `shadow` | `color`, `floor`(바닥 그림자의 진하기), `screen`(판 위 그림자의 진하기) | `#16233f`, `0.8`, `0.45` |
| `film` | `maxBytes`(영상 용량 상한, 바이트) | `240000` |
| `alt` | 끝 그림의 대체 글. 꼭 적음 | 없음 |

- 모르는 칸이 있으면 종료 2 로 멈춘다. 오타가 말없이 기본값이 되지 않게 하기 위해서다.
- 용량 상한에 들지 못하면 메시지가 가장 작은 결과의 크기와 권할 `maxBytes` 를 말한다.
- `start` 와 `shadow` 는 합성에서만 쓰므로 고쳐도 렌더하지 않는다.

## 3. `scene.py`

```python
from emg_blend import ball, glide, plastic, screen, stand


def build(p):
    return {"ball": ball(.8, plastic(p["ball"])), "main": screen("main", 5.4)}


def pose(s, t, p):
    k = glide(t, p["enter"], p["enter"] + .9)
    s["ball"].location = (-3 * k, -1, 0)
    stand(s["ball"])
    s["main"].location = (1.5, .9, 0)
    stand(s["main"])
```

- `build(p)` 는 한 번 불린다. 물건을 만들어 돌려주면 `pose` 의 `s` 로 들어온다. `p` 는 `params` 다.
- `pose(s, t, p)` 는 `t` 초의 자세를 놓는다. 장마다 차례 없이 불리므로 앞 자세에 기대면 안 된다. 기대면 종료 2 로 멈춘다.
- `p["..."]` 로 읽는 값은 `project.json` 의 `params` 에 모두 있어야 한다. 빠지면 종료 2 로 멈춘다.
- 난수를 쓰면 seed 를 고정한다. `build` 안의 난수는 검사가 잡지 못한다.

### 자리

- 화면 가로가 늘 14.4 단위다. 세로는 `14.4 * 세로 / 가로` 다. 1440x900 이면 9 다.
- +X 는 오른쪽, +Z 는 위, 앞은 -Y 다. 앞에 둘 물건의 y 를 작게 준다.
- 바닥에 놓을 물건은 자리, 크기, 각도를 정한 뒤 `stand` 를 부른다. 뛰어오르는 높이는 그 뒤에 더한다.
- 다른 물건 위에 얹을 물건은 받침을 먼저 놓고 `stand(o, on=받침)` 을 부른다: `stand(s["base"])`, `stand(s["box"], on=s["base"])`. `on` 이 없으면 무대 바닥에 놓여 받침 속에 묻힌다. 받침의 가장 높은 점에 닿으므로 받침은 윗면이 평평한 것을 쓴다.
- `stand` 는 맨 위 물건에만 쓴다. `group` 으로 묶은 조각에 쓰면 종료 2 로 멈춘다.
- 물건과 그림자는 그림의 가장자리에서 떨어져야 한다. 네 구석이 투명하지 않으면 종료 2 로 멈춘다.

### 함수

| 함수 | 만드는 것 |
|---|---|
| `box(size, r, mat, loc, rot, name)` | 둥근 모서리 상자. `size` 는 (가로, 두께, 세로) |
| `ball(radius, mat, loc, rot, name)` | 공. `radius` 를 셋으로 주면 타원체 |
| `blob(balls, mat, res, relax, name)` | 공들을 매끈하게 이은 덩어리. `balls` 는 `((x, y, z), (rx, ry, rz))` 의 목록 |
| `tube(points, radius, mat, closed, name)` | 점들을 지나는 둥근 관 |
| `plate(loops, height, mat, thick, bevel, loc, rot, name)` | 닫힌 고리들을 채운 판. 안쪽 고리는 구멍 |
| `from_png(path, height, mat, thick, bevel, colors, pick, iou, name)` | PNG 의 윤곽을 따라 만든 입체 |
| `screen(name, width, frame, r, rim, thick)` | 화면을 담는 판. `name` 은 `screens` 의 이름 |
| `group(name, parts)` | 조각들을 하나로 묶음. 묶은 것을 돌리고 옮김 |
| `plastic(color, rough, shade, spec, lift)` | 부드러운 플라스틱. 정면은 준 색 그대로 나옴. 흰 물건은 `.45, .12, .25, .57` 이 좋음 |
| `emit(color)` | 빛을 받지 않고 준 색 그대로인 면 |

| 함수 | 돌려주는 것 |
|---|---|
| `glide(t, a, b)` | `a` 초에서 `b` 초까지 0 에서 1. 천천히 떠나 길게 멎음 |
| `bump(t, a, d)` | `a` 초에 떠서 `d` 초 뒤 내려앉는 높이. 0 에서 1 을 지나 0 |

- `bpy`, `math`, `Vector` 도 `emg_blend` 에서 가져온다. 직접 만든 메시도 물건으로 다룬다.
- 손수 만드는 메시는 `from_pydata` 로 만든다. `bpy.ops` 나 `bmesh` 의 공은 실행마다 면의 차례가 달라, 고칠 때마다 그 층을 모두 다시 렌더한다.
- 숨길 때는 `obj.hide_render = True` 를 쓴다. 묶음을 숨기면 조각도 숨는다. `pose` 에서 숨겼으면 보일 때 `False` 도 놓는다.
- 아래는 종료 2 로 막는다. 바뀐 것을 알아낼 수 없어 옛 그림이 남기 때문이다.
  - 입자, 부피 재질, 인스턴스, 바깥 연결 파일, 물건을 고르는 빛
  - 숨기거나 뷰 레이어에서 뺀 컬렉션, `hide_viewport`, 눈 단추(`hide_set`), 화면과 렌더에서 다르게 켠 변형
  - 컴포지터, 영상 편집기, Freestyle, 뷰 레이어의 재질과 환경 덮기
  - 메시의 `texture_mesh`, 프로젝트 폴더 밖의 글꼴 파일

## 4. 그림을 본떠 입체로 만들기

`from_png("ref/mark.png", 3, plastic("#336699"))` 는 PNG 의 투명하지 않은 자리를 높이 3 인 입체로 만든다.

- 배경을 지운 PNG 를 쓴다. 배경이 있으면 `colors` 에 그림의 색들을 주고 `pick` 으로 몇 번째 색을 쓸지 고른다.
- 색이 여럿인 그림은 색마다 한 번씩 부르고 `group` 으로 묶는다.
- 큰 그림일수록 윤곽이 매끈하다. 짧은 변이 500픽셀을 넘는 그림을 권한다.

공이나 덩어리로 손수 만든 물건에는 기준 그림을 붙인다: `match(obj, "ref/mark.png")`.

- `draft` 가 물건을 정면에서 그려 기준 그림과 윤곽을 견준다. 크기와 자리는 맞춘 뒤 잰다.
- 겹친 넓이의 비(IoU)가 `iou`(기본 0.95)보다 낮으면 종료 1 이다. `out/match.png` 의 붉은 곳은 기준에만, 푸른 곳은 물건에만 있는 자리다.
- 눈대중으로 만들지 않는다. 비슷한 모양은 0.8 대에 머물고, 사람은 그 차이를 알아본다.

## 5. 화면

화면은 HTML 로 쓴다. 움직이지 않아도, 글자 한 줄뿐이어도 같다.
글자를 PNG 로 그려 넣지 않는다. 나중에 글자를 고칠 원본이 남지 않는다. PNG 는 받은 사진이나 화면을 그대로 비출 때만 쓴다.

글자 한 줄만 있는 판은 예제의 `screens/main/index.html` 을 아래로 바꾼다. 글꼴 파일은 지우지 않는다. 움직이지 않으므로 스크립트가 없고 길이도 짧다.

```html
<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<style>
  @font-face { font-family: "Screen"; src: url("NotoSansKR-Bold.woff2"); }
  body { margin: 0; }
  #root { display: grid; place-items: center; width: 1280px; height: 800px;
    background: #f4f6f9; color: #1d2433; font: 220px "Screen", sans-serif; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="0.1" data-width="1280"
  data-height="800">출고 완료</div>
</body>
</html>
```

움직이는 화면은 시각을 받아 그린다.

```html
<div id="root" data-composition-id="main" data-start="0" data-duration="3"
  data-width="1280" data-height="800">...</div>
<script>
  window.addEventListener("hf-seek", (e) => draw(e.detail.time));
  draw(0);
</script>
```

- 그림은 `e.detail.time`(초) 하나로 정해진다. 시계, 타이머, 난수를 쓰지 않는다.
- `data-width` 와 `data-height` 는 `project.json` 의 화면 `size` 와 같아야 한다.
- 그림, 스타일, 글꼴은 화면 폴더 안에 둔다. `http` 주소, `/` 로 시작하는 경로, 폴더 밖의 `../`, 없는 파일은 종료 2 로 막는다. 이름이 점으로 시작하는 파일과 폴더도 막는다. 렌더할 사본에 들어가지 않기 때문이다.
- 화면이 끝나면 마지막 장에서 멈춘다. 길이는 움직임이 끝나는 데까지만 잡는다.
- 판은 그림에서 실제 화면보다 작게 보인다. 글자는 크게, 줄은 적게 쓴다. `draft` 에서 읽히지 않으면 키운다.

### 잘못 찾기

깨진 화면은 종료 2 로 멈추고 까닭을 말한다. 멈춘 화면은 캐시에 남지 않고 `out/` 은 그대로다.

| 언제 | 보는 것 |
|---|---|
| `draft` 와 `build` 를 시작할 때 | HTML 과 CSS 에 적힌 파일과 글꼴 이름 |
| `draft` 가 Blender 를 부르기 전 | 시안에 쓸 시각에서 스크립트의 예외, 읽지 못한 파일과 글꼴, `@font-face` 가 없는 글꼴 이름, 글꼴에 없는 글자 |
| `build` 가 화면을 렌더할 때 | 같은 것을 모든 장에서. 입체 층은 그 뒤에 렌더함 |

- 선언한 `@font-face` 는 모두 읽혀야 한다. 화면에 쓰지 않는 것이어도 읽지 못하면 멈춘다. 쓰지 않으면 지운다.
- 파일을 읽지 못했을 때 `onerror` 로 다른 그림을 보이는 화면도 막는다. 없는 파일을 부르지 않게 고친다.
- `draft` 는 잘못이 없던 화면과 시각을 `cache/checked.json` 에 적어 두고 다시 보지 않는다.
- 캔버스에 그린 글자, CSS `content` 의 글자, SVG 그림 파일 안의 글자는 살피지 못한다. 시안에서 눈으로 본다.

### 글꼴

HyperFrames 는 `@font-face` 가 없는 글꼴을 인터넷에서 받는다. 이때 화면의 글자를 요청 주소에 싣는다.
그래서 `emg.py` 는 네 겹으로 막는다.
- `src` 가 있는 `@font-face` 로 정하지 않은 글꼴 이름이 있거나 첫 이름이 `system-ui` 같은 일반 이름이면 종료 2 로 멈춘다. SVG 의 `font-family` 속성도 같다. `var()` 는 같은 화면의 CSS 에 적힌 값으로 푼다. 스크립트로 넣는 값은 읽지 못하므로 이름을 바로 적는다.
- 스크립트가 준 글꼴은 그리는 동안 본다. 글자의 첫 이름이 `@font-face` 에 없으면 종료 2 로 멈춘다. 스크립트가 준 `sans-serif` 같은 일반 이름과, 글꼴을 정하지 않은 글자는 막지 못한다. PC 마다 모양이 다르므로 화면의 루트에 글꼴을 정한다.
- HyperFrames 의 node 프로세스에 닫힌 프록시를 준다. 이 프록시를 모르는 Node 로는 HyperFrames 를 부르지 않는다.
- 화면을 그리는 브라우저에는 CSP 를 건다. 스크립트나 스타일이 화면 폴더 밖을 읽으려 하면 요청이 막힌다. `draft` 와 `build` 는 그 주소를 말하고 종료 2 로 멈춘다.

글꼴 파일을 화면 폴더에 두고 읽는 것이 정석이다.

```css
@font-face { font-family: "Screen"; src: url("screen.woff2"); }
#root { font-family: "Screen", sans-serif; }
```

예제에는 Noto Sans KR 의 보통과 굵게가 들어 있다. KS X 1001 의 한글 2,350자와 자모, 영문, 숫자, 부호만 남긴 것이다.
그 밖의 글자(예: 한자)를 쓰면 그 글자가 든 글꼴 파일로 바꾼다. 글꼴에 없는 글자는 PC 에 깔린 다른 글꼴로 나오고,
그 글자가 든 글꼴이 PC 에도 없으면 종료 2 로 멈춘다. 글꼴을 함께 배포할 때는 `OFL-NotoSansKR.md` 도 함께 둔다.

`src: local("...")` 로 PC 의 글꼴을 읽지 않는다. PC 마다 글자 모양이 다르고, 글꼴이 바뀌어도 다시 렌더하지 않는다.

## 6. 보기 좋게 만드는 기준

- 한 장면에 말 하나. 물건은 셋 안팎, 화면은 하나나 둘.
- 움직임은 한 번에 하나씩 이어 간다. 다 함께 움직이면 무엇을 볼지 모른다.
- 처음 0.5초쯤은 멈춰 둔다. 첫 그림에서 영상으로 바뀌는 순간이 드러나지 않는다.
- 마지막 0.5초도 멈춰 둔다. 끝 그림이 오래 보이므로 끝 자세를 가장 공들여 잡는다.
- 색은 셋이나 넷. 넣을 페이지의 색에서 고른다.
- 물건 사이에 그림자가 겹칠 자리를 둔다. 떠 있는 물건은 그림자가 있어야 자리가 읽힌다.

## 7. 사이트에 넣기

`film.webm`, `first.webp`, `last.webp`, `player.js`, `player.css` 를 옮기고 `out/index.html` 의 `<figure>` 를 붙인다.

```html
<link rel="stylesheet" href="player.css">
<script src="player.js" defer></script>
```

| 항목 | 약속 |
|---|---|
| 붙이기 | `player.js` 가 `[data-emg]` 를 모두 찾음. 나중에 넣은 것은 `EMG.mount(el)` |
| 돌려주는 것 | `replay()`, `destroy()`, `state` |
| 상태 | `waiting`, `playing`, `ended`, `fallback` |
| 알림 | `emg:state` 이벤트. `detail.state` 와 `detail.reason` |
| 재생 | 화면에 보일 때 한 번. 끝 그림에서 멈춤 |
| 멈추기 | `data-length`(초)가 5를 넘으면 재생하는 동안 단추가 "멈춤" 으로 보임. 누르면 끝 그림으로 감. 5 이하면 재생하는 동안 단추를 숨김 |
| 움직임 줄이기 | 이 설정을 켠 방문자에게는 끝 그림과 "다시 보기" 단추만 보임. 누르면 재생. 늘 저절로 재생하려면 `data-reduced="play"` 를 붙임 |
| CSP | 인라인 코드와 `eval` 을 쓰지 않음. `script-src 'self'` 와 `style-src 'self'` 로 충분 |

- 영상을 읽지 못하거나, 재생이 막히거나, 투명 영상을 풀지 못하는 브라우저면 첫 그림이 끝 그림으로 바뀐다.
- 영상은 페이지와 같은 출처에 둔다. 다른 출처나 `file://` 의 영상은 투명한지 알아낼 수 없어, 풀지 못하는 브라우저에서 불투명한 네모로 보인다.
- 확인용 페이지의 `lang="ko"` 와 단추의 글은 정해져 있다. 다른 언어의 사이트에서는 옮긴 `<figure>` 에서 아래의 글을 그 언어로 고친다. `build` 는 `out/index.html` 만 다시 쓴다.

| 단추 글 | 고칠 자리 | 보이는 때 |
|---|---|---|
| 다시 보기 | `<button>` 안의 글 | 끝 그림에서 멈춘 뒤 |
| 멈춤 | `<button>` 의 `data-stop` | 5초를 넘는 영상을 재생하는 동안 |

- 그래픽을 둘 이상 넣으면 폴더를 나눈다. 파일 이름이 늘 같기 때문이다. 옮긴 `<figure>` 의 `src` 를 그 폴더로 고치고 `player.js` 와 `player.css` 는 한 번만 넣는다.
- 설명 글은 `<figure data-emg>` 밖에 둔다. 안에 두면 그림 자리와 겹친다.
- 크기는 `<figure>` 를 담은 상자가 정한다. 비율은 `width` 와 `height` 를 따른다.

## 8. 막혔을 때

| 증상 | 할 일 |
|---|---|
| "안쪽으로 옮기라" | 그 시각의 물건을 가운데로 옮기거나 줄임. 그림자가 길면 물건을 낮춤 |
| 얹은 물건이 받침에 묻히거나 뜸 | `stand(o, on=받침)` 으로 얹었는지, 받침의 자리와 크기를 그 앞에서 정했는지 봄 |
| 두 판이 서로 뚫음 | 한 판의 y 를 바꾸거나 각도를 비슷하게 함. 물건으로 가려도 됨 |
| 용량 상한 초과 | `maxBytes` 를 메시지가 권한 값으로 올리거나, 길이나 크기를 줄임. ffmpeg 4.4 면 새 판으로 바꿔도 줄어듦 |
| `pose 가 앞 호출에 기댐` | 더하는 값을 없애고 `t` 로 정함 |
| 정면 색이 준 색과 다름 | 비스듬한 면이나 그늘임. 재질의 색을 미리 밝히지 않음 |
| 판의 글자가 흐림 | 화면 글자를 키우거나 판의 폭을 키움 |
| 다른 실행이 진행 중 | 끝나기를 기다림. 같은 프로젝트는 한 번에 하나만 렌더 |
| "앞 실행의 Blender 가 아직 끝나지 않음" | `emg.py` 만 강제로 끝나고 Blender 가 남은 것임. 그리던 장을 마치면 스스로 끝나므로 기다렸다 다시 실행함 |
| "초 동안 끝나지 않아 Blender 를 끝냄" | 메시지가 말하는 `scene.py` 의 줄에 끝나지 않는 반복이 있는지 봄. 정말 오래 걸리는 장면이면 `EMG_STALL` 을 늘림 |
| "초 안에 끝나지 않아 끝냄" | 화면의 스크립트에 끝나지 않는 반복이 있는지 봄. 느린 PC 면 `EMG_TOOL_LIMIT` 를 늘림 |
| "판을 읽지 못함" | Blender 가 뜨지 못한 것임. 메시지의 라이브러리 이름이 든 배포판 꾸러미를 설치함 |
| "점검에 실패함" | 돌려 보지 않은 판이 이 스킬의 일을 맞게 하지 못함. 돌려 본 판을 설치하고 `EMG_BLENDER` 나 `EMG_HYPERFRAMES` 로 줌 |
| "글꼴에 없는 글자" | 그 글자가 든 글꼴 파일을 화면 폴더에 두거나 글을 고침 |
| "이 폴더에 없는 글꼴" | 스크립트가 준 이름임. 그 이름의 `@font-face` 를 두거나 이름을 고침 |
| "읽지 못한 글꼴" | `@font-face` 의 `src` 가 가리키는 파일을 확인함. Linux 에서 파일이 있는데도 나오면 PC 에 글꼴이 하나도 없는 것임. 브라우저가 화면에 실은 글꼴까지 읽지 못하므로 `dejavu-sans-mono-fonts` 같은 글꼴을 하나 설치함 |
| "예외", "Promise 오류" | 화면의 스크립트가 던진 오류임. 그 뒤의 그림이 멈춰 보이므로 스크립트를 고침 |

### 기다리는 시간

| 환경변수 | 뜻 | 기본 |
|---|---|---|
| `EMG_STALL` | Blender 가 자세 하나나 그림 한 장에 쓸 수 있는 초. 넘으면 Blender 를 끝냄 | `1200` |
| `EMG_TOOL_LIMIT` | HyperFrames 와 ffmpeg 를 한 번 부를 때마다 기다리는 초. 넘으면 끝냄 | 300초에 장마다 10초를 더함 |

- 렌더를 멈추려면 `emg.py` 에 Ctrl-C 나 SIGTERM 을 준다. Blender, HyperFrames, ffmpeg 도 함께 끝난다. 그때까지 그린 장은 다음 `build` 가 다시 쓴다.
- SIGKILL 이나 Windows 의 작업 끝내기로 `emg.py` 만 끝내면 Blender 가 남을 수 있다. 남은 Blender 가 끝날 때까지 같은 프로젝트의 다음 실행은 종료 1 로 멈춘다.

## 9. 한계

- 화면 하나의 글자를 고치면 그 화면의 그림을 모두 다시 렌더한다. 입체 층은 다시 렌더하지 않는다.
- 판과 물건은 층으로 나누어 겹친다. 유리처럼 뒤가 비치는 재질은 판의 화면을 비추지 못한다.
- 볼록하게 부풀리기와 스크롤로 돌리기는 없다.
- 끝 그림은 합친 한 장이다. 물건과 판을 앞뒤로 나눈 그림은 내지 않으므로, 끝난 뒤 둘을 따로 움직이는 효과는 만들 수 없다.
- 시간이 넘은 도구를 끝낼 때 macOS 와 Linux 에서는 `emg.py` 가 띄운 프로세스 하나만 끝낸다. Windows 에서는 그 아래까지 끝낸다. `EMG_HYPERFRAMES` 에 node 를 자식으로 띄우는 셸 스크립트를 주면 macOS 와 Linux 에서 node 가 남을 수 있다. 스크립트의 마지막 줄을 `exec` 로 부르면 남지 않는다.
- 투명 VP9 를 풀지 못하는 브라우저에서는 영상 대신 그림 둘로 보인다. 영상이 페이지와 같은 출처에 있을 때만 그렇다.
- 화면의 글꼴 검사는 HTML 의 글자만 본다. `canvas` 에 그린 글자는 보지 못하므로, 그 글자의 모양은 시안에서 눈으로 본다.
- 캐시를 운영체제가 다른 PC 로 옮기면 입체 층을 다시 렌더할 수 있다.
