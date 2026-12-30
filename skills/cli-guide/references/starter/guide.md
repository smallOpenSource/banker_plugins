# 예시: 정적 사이트 배포

- 틀의 예시. 제목, 자리, 단계, 명령을 실제 작업으로 바꿈
- 처음 배포: [소스 받기](#소스 받기) 부터
- 다시 배포: [최신 소스 받기](#최신 소스 받기) 부터. 먼저 [묶기](#묶기) 의 "묶음 이름" 과 [풀기](#풀기) 의 "새 판 이름" 을 새 이름으로 바꿈
- 앞에서 가져올 값: [묶기](#묶기) 의 해시, [전환](#전환) 의 앞 판 이름

## 개발 PC

소스를 고치는 PC. 터미널에서 실행

### 소스 받기

처음 한 번만

```bash 새 터미널
mkdir -p {{work}} && cd {{work}} && LC_ALL=C git clone -b {{branch}} {{repo}} {{name}}
```

- 정상: `Cloning into '{{name}}'...` 뒤에 `fatal` 없이 끝남
- `already exists and is not an empty directory`: 이미 받은 PC. [최신 소스 받기](#최신 소스 받기) 로 감

### 최신 소스 받기

이미 받은 PC 에서

1. 커밋하지 않은 내용이 있는지 봄

```bash {{work}}/{{name}}
cd {{work}}/{{name}} && git status --short
```

- 정상: 출력 없음
- 파일 이름이 나옴: 멈춤. 커밋할지 버릴지 먼저 정함

2. 최신 소스를 받음

```bash {{work}}/{{name}}
cd {{work}}/{{name}} && LC_ALL=C git pull --ff-only origin {{branch}}
```

- 정상: `Already up to date.` 나 `Fast-forward`
- `Not possible to fast-forward`: 멈춤. 저장소에 없는 커밋이 이 PC 에 있음. 그 커밋을 다른 브랜치로 올려 `{{branch}}` 에 병합한 뒤 이 명령을 다시 실행

### 묶기

```bash {{work}}/{{name}}
cd {{work}}/{{name}} && git archive --format=tar.gz -o ../{{file}} HEAD && sha256sum ../{{file}}
```

- 정상: 64 글자의 해시와 `../{{file}}` 이 나옴. 해시를 적어 둠

### 보내기

```bash {{work}}
cd {{work}} && scp {{file}} {{account}}@{{host}}:/tmp/
```

- 정상: `100%`. 다음은 서버의 [해시 확인](#해시 확인)
- `Permission denied`: 계정이나 키가 틀림. 서버 담당자에게 확인

### 화면 확인

서버의 [전환](#전환) 이나 [되돌리기](#되돌리기) 뒤에 함

```bash 새 터미널
curl -s -o /dev/null -w "%{http_code}\n" {{url}}
```

- 정상: `200`. 끝
- 전환 뒤에 다른 값: 서버의 [되돌리기](#되돌리기)
- 되돌린 뒤에도 다른 값: 멈춤. 나온 값을 서버 담당자에게 알림

## 서버

`{{account}}` 계정으로 접속한 창에서 실행

### 해시 확인

```bash /tmp [+sha]
sha256sum /tmp/{{file}}
```

- 정상: `{{sha}}`
- 다른 값: 중단. 개발 PC 의 [보내기](#보내기) 를 다시 함

### 풀기

```bash {{root}}
mkdir -p {{root}} && LC_ALL=C mkdir {{root}}/{{release}} && tar -xzf /tmp/{{file}} -C {{root}}/{{release}} && LC_ALL=C ls {{root}}/{{release}}/index.html
```

- 정상: `{{root}}/{{release}}/index.html`
- `File exists`: 이미 쓴 판 이름. "새 판 이름" 을 바꾸고 다시 함
- `tar` 로 시작하는 오류: 묶음이 없거나 깨짐. "새 판 이름" 을 바꾸고 [보내기](#보내기) 부터 다시 함
- `ls` 로 시작하는 오류: 묶음에 `index.html` 이 없음. 전환하지 않고 멈춤

### 전환

경고: 2번부터 사용자가 새 화면을 봄. 되돌릴 때 쓸 앞 판 이름을 1번에서 먼저 적음

1. 지금 판의 이름을 적음

```bash {{root}}
readlink {{root}}/current
```

- 정상: `{{root}}/` 뒤의 이름이 앞 판 이름. 처음 배포면 출력 없음

2. 새 판으로 바꿈

```bash {{root}}
LC_ALL=C ls {{root}}/{{release}}/index.html && ln -sfn {{root}}/{{release}} {{root}}/current && readlink {{root}}/current
```

- 정상: 마지막 줄이 `{{root}}/{{release}}`. 다음은 개발 PC 의 [화면 확인](#화면 확인)
- `No such file or directory`: 바뀌지 않음. [풀기](#풀기) 부터 다시 함

### 되돌리기

[화면 확인](#화면 확인) 에서 `200` 이 아닌 값이 나왔을 때만. 처음 배포면 앞 판이 없어 되돌릴 수 없음

```bash {{root}}
LC_ALL=C ls {{root}}/{{old}}/index.html && ln -sfn {{root}}/{{old}} {{root}}/current && readlink {{root}}/current
```

- 정상: 마지막 줄이 `{{root}}/{{old}}`. 다음은 개발 PC 의 [화면 확인](#화면 확인)
- `No such file or directory`: 바뀌지 않음. "앞 판 이름" 이 [전환](#전환) 의 1번에서 적은 이름인지 봄

## 부록

### 확인 범위

| 단계 | 확인한 방법 |
|---|---|
| 개발 PC | 실제로 실행했는지, 어떤 OS 와 판에서 했는지 적음 |
| 서버 | 실행하지 못했으면 그렇다고 적음 |
