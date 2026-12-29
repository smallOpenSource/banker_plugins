# Claude Code 의 settings.json 에 sandbox 의 두 키(enabled, failIfUnavailable)만 합침. 다른 설정과 이미 있는 failIfUnavailable 은 그대로 둠.
# 쓰기: python3 claude-sandbox.py <settings.json 의 절대 경로>   (Python 3.6 부터). 종료 0 켰거나 켜져 있고 다시 읽어 확인함, 1 쓰지 않았거나 확인하지 못함
# 지금 세션이 다른 macOS 샌드박스 안이면 쓰지 않음. 켜는 순간 이 세션의 Bash 가 모두 종료 71 로 막힘
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True  # 스킬 폴더에 __pycache__ 를 남기지 않음
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # PYTHONSAFEPATH 가 있으면 이 폴더를 보지 않음
from sandbox_record import recall, record  # noqa: E402

PROBE = ["-p", "(version 1)(allow default)", "/usr/bin/true"]
OFF = "sandbox.enabled 를 false 로 바꿈"


def end(line, code=0):  # 셸의 로캘이 C 여도 한글을 냄
    sys.stdout.buffer.write(("답에 그대로 옮길 줄: " + line + "\n").encode("utf-8", "surrogateescape"))
    sys.exit(code)


def blocked(tool):
    """macOS 의 sandbox-exec 를 겹쳐 띄우지 못하면 그 까닭"""
    try:
        r = subprocess.run([tool] + PROBE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=20)
    except (OSError, subprocess.SubprocessError) as e:
        return str(e)
    said = r.stdout.decode("utf-8", "replace").strip().split("\n")[0]
    return "종료 %d, 오류: %s" % (r.returncode, said) if r.returncode else ""


def write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".settings-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        if os.path.exists(path):
            shutil.copymode(path, tmp)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def reread(path, data):
    """쓴 파일을 다시 읽어 넣은 것과 다르면 그 까닭"""
    try:
        with open(path, encoding="utf-8-sig") as f:
            return "" if json.dumps(json.load(f)) == json.dumps(data) else "넣은 값과 다름"
    except (OSError, ValueError) as e:
        return str(e)


def changed(before):
    """한 일과 되돌리는 법"""
    if before.get("enabled") is True:
        return "failIfUnavailable 만 더함(sandbox.enabled 는 이미 true)", "sandbox.failIfUnavailable 을 지움"
    old = json.dumps(before["enabled"], ensure_ascii=False) if "enabled" in before else "없음"
    return "켬(앞의 sandbox.enabled: " + old + ")", OFF


def main(path):
    data = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
    box = data.setdefault("sandbox", {}) if isinstance(data, dict) else None
    if not isinstance(box, dict):
        end("Claude Code sandbox 설정을 쓰지 않음: " + path + " 이나 그 안의 sandbox 가 객체가 아님", 1)
    before = dict(box)
    box["enabled"] = True
    box.setdefault("failIfUnavailable", False)
    seatbelt = shutil.which("sandbox-exec")
    if box != before:
        why = blocked(seatbelt) if seatbelt else ""
        if why:
            end("Claude Code sandbox 설정을 쓰지 않음: 이 세션에서 macOS 샌드박스를 띄우지 못함(" + why + "). 켜면 이 세션의 Bash 가 모두 막힘. "
                "바깥 샌드박스가 없는 터미널에서 칠 명령: python3 " + shlex.quote(os.path.abspath(__file__)) + " " + shlex.quote(path), 1)
        write(path, data)
    wrong = reread(path, data)
    if wrong:
        end("Claude Code sandbox 설정: 확인 실패. 파일을 다시 읽었으나 켜졌다고 볼 수 없음: " + path + " (" + wrong + ")", 1)
    if box == before:
        state, undo = recall("claude", path)
        state, undo = state or "이미 켜져 있어 바꾸지 않음(이 스킬이 바꾼 기록은 없음)", undo or OFF
    else:
        state, undo = changed(before)
        record("claude", path, state, undo)
    line = "Claude Code sandbox 설정: " + state + ". 파일: " + path + " (enabled=true, failIfUnavailable=" + json.dumps(box["failIfUnavailable"]) + "). 파일을 다시 읽어 확인함(JSON 이 맞고 두 값이 들어 있음). 실제로 격리되는지는 미확인(새로 띄운 Claude Code 에서만 알 수 있음). 되돌리려면 이 파일의 " + undo
    end(line + (". 이 뒤로 Bash 가 sandbox_apply 오류(종료 71)로 막히면 이 설정이 방아쇠임" if seatbelt else ""))


if len(sys.argv) != 2:
    end("Claude Code sandbox 설정을 쓰지 않음: settings.json 의 경로 하나를 줌", 1)
target = os.path.realpath(sys.argv[1])  # 링크면 가리키는 파일에 씀
try:
    main(target)
except (OSError, ValueError) as e:
    end("Claude Code sandbox 설정을 쓰지 못함: " + target + " (" + str(e) + ")", 1)
