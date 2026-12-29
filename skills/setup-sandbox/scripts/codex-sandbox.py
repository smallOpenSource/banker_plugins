# Codex 의 config.toml 에 sandbox_mode = "workspace-write" 와 [sandbox_workspace_write] 의 network_access 를 적음. 다른 설정은 그대로 둠.
# 쓰기: python3 codex-sandbox.py   (Python 3.6 부터). 자리는 $CODEX_HOME, 없으면 ~/.codex. 종료 0 적었거나 적혀 있음, 1 쓰지 않았거나 되돌림
# [profiles.*] 아래의 같은 이름은 건드리지 않음. 고친 글은 tomllib(3.11 부터), 없으면 `codex mcp list` 가 읽는지로 확인함
import os
import re
import shutil
import subprocess
import sys

try:
    import tomllib
except ImportError:
    tomllib = None
sys.dont_write_bytecode = True  # 스킬 폴더에 __pycache__ 를 남기지 않음
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # PYTHONSAFEPATH 가 있으면 이 폴더를 보지 않음
from sandbox_record import recall, record  # noqa: E402

NAME = "Codex sandbox 설정"


def end(line, code=0):  # 셸의 로캘이 C 여도 한글을 냄
    sys.stdout.buffer.write(("답에 그대로 옮길 줄: " + NAME + ": " + line + "\n").encode("utf-8", "surrogateescape"))
    sys.exit(code)


def patched(text):
    """고친 글과 앞의 sandbox_mode"""
    first = re.search(r"(?m)^\[", text)  # 첫 [ 앞만 최상위임
    cut = first.start() if first else len(text)
    head, tail = text[:cut], text[cut:]
    old = re.search(r"(?m)^sandbox_mode[ \t]*=[ \t]*([^\n]*)$", head)
    if old:
        head = head[:old.start()] + 'sandbox_mode = "workspace-write"' + head[old.end():]
    else:
        head = 'sandbox_mode = "workspace-write"\n' + head
    text = head + tail
    if "[sandbox_workspace_write]" not in text:
        text += "\n[sandbox_workspace_write]\nnetwork_access = true\n"
    return text, old.group(1) if old else "없음"


def undoing(text, before):
    """고치기 전의 글로 되돌리는 법"""
    steps = []
    if before == "없음":
        steps.append('첫 표 앞의 `sandbox_mode = "workspace-write"` 줄을 지움')
    elif before != '"workspace-write"':
        steps.append("첫 표 앞의 `sandbox_mode` 를 `" + before + "` 로 바꿈")
    if "[sandbox_workspace_write]" not in text:
        steps.append("`[sandbox_workspace_write]` 표(network_access)를 지움")
    return ", ".join(steps) or "할 것 없음(값은 그대로임)"


def network(text):
    """[sandbox_workspace_write] 에 지금 적힌 network_access"""
    table = re.search(r"(?ms)^\[sandbox_workspace_write\][^\n]*\n(.*?)(?=^\[|\Z)", text)
    value = re.search(r"(?m)^network_access[ \t]*=[ \t]*(\w+)", table.group(1)) if table else None
    return value.group(1) if value else "없음(기본값은 막음)"


def by_codex(home):
    """tomllib 가 없을 때. 읽지 못했으면 (까닭, True)"""
    codex = shutil.which("codex")
    if not codex:
        return "TOML 은 미확인(codex 를 찾지 못함)", False
    try:
        r = subprocess.run([codex, "mcp", "list"], env=dict(os.environ, CODEX_HOME=home), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60)
    except (OSError, subprocess.SubprocessError) as e:
        return "TOML 은 미확인(codex 를 돌리지 못함: %s)" % e, False
    if r.returncode in (126, 127):
        return "TOML 은 미확인(codex 를 돌리지 못함, 종료 %d)" % r.returncode, False
    said = " ".join(r.stdout.decode("utf-8", "replace").split())[-400:]
    return ("`codex mcp list` 종료 %d" % r.returncode + (", 오류: " + said if r.returncode else "")), r.returncode != 0


def write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def main(path):
    text = ""
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            text = f.read()
    if tomllib:
        tomllib.loads(text)
    new, before = patched(text)
    if tomllib:
        tomllib.loads(new)
    if new != text:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        write(path, new)
    how, broken = ("tomllib 로 읽음", False) if tomllib else by_codex(os.path.dirname(path))
    if broken:
        if new != text:
            write(path, text)
        end("쓰지 않음. codex 가 고친 글을 읽지 못해 원래 글로 둠: " + path + " (" + how + ")", 1)
    if new != text:
        state, undo = "적음(앞의 sandbox_mode: " + before + ")", undoing(text, before)
        record("codex", path, state, undo)
    else:
        state, undo = recall("codex", path)
    state = state or "이미 적혀 있어 바꾸지 않음(이 스킬이 바꾼 기록은 없음)"
    end(state + ". 파일: " + path + " (sandbox_mode=workspace-write, network_access=" + network(new) + "). 확인: " + how + ", Python %d.%d" % sys.version_info[:2] + (". 되돌리려면 이 파일에서 " + undo if undo else ""))


target = os.path.join(os.path.abspath(os.environ.get("CODEX_HOME") or os.path.join(os.path.expanduser("~"), ".codex")), "config.toml")
try:
    main(target)
except (OSError, ValueError) as e:  # TOMLDecodeError 도 ValueError
    end("쓰지 못함: " + target + " (" + " ".join(str(e).split()) + ")", 1)
