"""시험이 쓰는 가짜 HyperFrames 와 그것을 돌리는 node. 배포되지 않는다.

node 가 하듯 NODE_OPTIONS 의 프리로드를 먼저 본다. 프리로드가 끝내라고 하면 판과 자리만 적고 끝난다.
그 뒤의 일은 진짜와 같은 자리에 같은 이름의 파일을 낸다. 화면은 읽지 않고 한 가지 색으로 그린다.

EMG_FAKE_HYPER_LOG  HyperFrames 의 코드가 돌 때마다 {args, env} 를 한 줄씩 적을 파일
EMG_FAKE_NODE       node 의 판
EMG_FAKE_HYPER      HyperFrames 의 판
EMG_FAKE_BROWSER    `browser path` 가 답할 파일. 없으면 내려받지 못한 것처럼 끝난다
EMG_FAKE_BLIND      1 이면 깨진 화면을 알아보지 못한다. 보통은 자가 점검의 깨진 화면만 알아본다
EMG_FAKE_HANG       1 이면 그리는 일을 끝내지 않는다
"""

import json
import os
import pathlib
import re
import sys
import time

# headless shell 이 없고 프록시가 닫힌 PC 에서 0.8.216 이 내는 글 그대로
NO_BROWSER = """Failed to install chrome-headless-shell 152.0.7977.30: All providers failed for chrome-headless-shell 152.0.7977.30:
  - DefaultProvider: connect ECONNREFUSED 127.0.0.1:9

Point hyperframes at an already-installed Chrome/Chromium instead:

  export HYPERFRAMES_BROWSER_PATH="/usr/bin/google-chrome"

Run `hyperframes doctor` to see which Chrome was found. Then re-run your command. Any Chrome build works for the screenshot capture path; install a real chrome-headless-shell later if you need the perf-optimized BeginFrame path. Alternatively, run inside the hyperframes Docker image which ships a compatible headless-shell."""


def preload():
    """NODE_OPTIONS 의 --require 하나. 진짜 node 처럼 따옴표와 \\ 를 푼다."""
    hit = re.search(
        r'--require "((?:\\.|[^"\\])*)"', os.environ.get("NODE_OPTIONS", "")
    )
    if not hit:
        return
    script = pathlib.Path(re.sub(r"\\(.)", r"\1", hit[1]))
    answer = [os.environ.get("EMG_FAKE_NODE", "v24.13.1"), "fake-node"]
    script.with_name("node.json").write_text(json.dumps(answer), "utf-8")
    if "process.exit" in script.read_text("utf-8"):
        sys.exit()


def log(args):
    if os.environ.get("EMG_FAKE_HYPER_LOG"):
        with open(os.environ["EMG_FAKE_HYPER_LOG"], "a", encoding="utf-8") as f:
            f.write(json.dumps({"args": args, "env": dict(os.environ)}) + "\n")


def draw(page, files):
    from PIL import Image

    text = (pathlib.Path(page) / "index.html").read_text("utf-8")
    size = [int(re.search(rf'data-{x}="(\d+)"', text)[1]) for x in ("width", "height")]
    image = Image.new("RGB", size, "#ffffff")
    for path in files:
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path)


def work(args):
    """check, snapshot, render. emg.py 가 주는 인자만 안다."""
    if os.environ.get("EMG_FAKE_HANG") == "1":
        time.sleep(600)
    command, page = args[:2]
    text = (pathlib.Path(page) / "index.html").read_text("utf-8")
    seen = "emg-smoke" in text and os.environ.get("EMG_FAKE_BLIND") != "1"
    said = "EMG-PAGE-ERROR 예외: emg-smoke"
    if command == "check":
        found = [{"severity": "error", "message": said}] if seen else []
        report = {"browserSkipped": False, "lint": {"findings": []}}
        print(json.dumps({**report, "runtime": {"findings": found}}))
        return
    if seen:
        print(f"[Browser:ERROR] {said}")
    folder = pathlib.Path(args[args.index("-o") + 1])
    if command == "snapshot":
        times = args[args.index("--at") + 1].split(",")
        draw(page, [folder / f"at-{t}s.png" for t in times])
        return
    length = float(re.search(r'data-duration="([\d.]+)"', text)[1])
    count = round(length * int(args[args.index("-f") + 1]))
    draw(page, [folder / f"frame_{i:06d}.png" for i in range(count)])


def main():
    preload()
    args = sys.argv[1:]
    log(args)
    if args == ["--version"]:
        print(os.environ.get("EMG_FAKE_HYPER", "0.8.216"))
    elif args == ["browser", "path"]:
        if not os.environ.get("EMG_FAKE_BROWSER"):
            sys.exit(NO_BROWSER)
        print(os.environ["EMG_FAKE_BROWSER"])
    else:
        work(args)


if __name__ == "__main__":
    main()
