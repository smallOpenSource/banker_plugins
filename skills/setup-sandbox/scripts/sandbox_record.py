# 이 스킬이 바꾼 것의 기록(단계, 대상, 때, 한 일, 되돌리는 법을 탭으로 나눈 줄). 다시 돌렸을 때 앞서 이 스킬이 바꾼 것인지 아는 근거. configure.sh, configure.ps1 과 같은 파일을 씀
import os
import time


def _file():
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(base, "banker", "setup-sandbox.tsv")


def _cell(text):
    return " ".join(text.split())


def record(step, target, what, undo):
    """남기지 못해도 설정은 이미 적었으므로 실패로 보지 않음"""
    row = [step, target, time.strftime("%Y-%m-%d %H:%M"), what, undo]
    try:
        os.makedirs(os.path.dirname(_file()), exist_ok=True)
        with open(_file(), "a", encoding="utf-8", errors="surrogateescape", newline="\n") as f:
            f.write("\t".join(_cell(c) for c in row) + "\n")
    except OSError:
        pass


def recall(step, target):
    """마지막 기록의 (앞서 한 일을 말하는 글, 되돌리는 법). 없으면 ("", "")"""
    found = ("", "")
    try:
        with open(_file(), encoding="utf-8", errors="surrogateescape") as f:
            for line in f:
                row = line.rstrip("\r\n").split("\t")
                if len(row) == 5 and row[:2] == [step, _cell(target)]:
                    found = ("앞서 이 스킬이 " + row[3] + ". 적은 때: " + row[2] + ". 이번에는 바꾸지 않음", row[4])
    except OSError:
        pass
    return found
