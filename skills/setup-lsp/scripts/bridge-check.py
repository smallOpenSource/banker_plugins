"""Codex 의 lsp-mcp 브리지로 어떤 파일 종류가 답하는지 재고, 답에 옮길 줄을 낸다. 내려받지 않고 받은 파일을 바꾸지 않는다.

사용: python3.11 bridge-check.py <깐 서버마다 그 언어의 파일 하나>...
종료: 0 받은 파일이 모두 브리지로 답함, 1 답하지 않은 파일이 있거나 받은 파일이 없음, 2 잴 수 없음(브리지나 파이썬 3.11 이 없음)
"""

import os
import subprocess
import sys
from pathlib import Path
from shutil import which

BRIDGE = Path.home() / ".local" / "src" / "lsp-mcp"
CONFIG = BRIDGE / "config" / "default.toml"
SMOKE = BRIDGE / "scripts" / "lsp_smoke_test.py"
# 이 스킬이 까는 실행 파일. 깔려 있어도 브리지 설정이 부르지 않으면 lsp_bridge 로는 쓰지 못한다
INSTALLED = (
    "ruff",
    "basedpyright-langserver",
    "vtsls",
    "bash-language-server",
    "jdtls",
)


def say(text):
    print("답에 그대로 옮길 줄: " + text, flush=True)


def extensions(server):
    return [str(e).lower().lstrip(".") for e in server.get("file_extensions", [])]


def label(name, server):
    return f"{name}({' '.join('.' + e for e in extensions(server))})"


def missing(server):
    """서버를 띄우는 데 없는 것의 이름. 다 있으면 빈 글"""
    if not which(server["command"]):
        return server["command"]
    return next(
        (
            Path(a).name
            for a in server.get("args", [])
            if a.endswith(".jar") and not Path(a).is_file()
        ),
        "",
    )


def ask(file):
    """브리지로 그 파일의 심볼을 물어 (답했는지, 근거가 되는 줄)"""
    env = {**os.environ, "PYTHONPATH": str(BRIDGE / "src"), "PYTHONIOENCODING": "utf-8"}
    command = [
        sys.executable,
        str(SMOKE),
        "--config",
        str(CONFIG),
        "--timeout",
        "60",
        "--file",
        str(file),
    ]
    try:
        run = subprocess.run(
            command,
            cwd=str(file.parent),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=540,
        )
    except subprocess.TimeoutExpired:
        return False, "540초 안에 끝나지 않아 멈춤"
    lines = [
        line.strip()
        for line in run.stdout.decode("utf-8", "replace").splitlines()
        if line.strip()
    ]
    symbols = next((line for line in lines if line.startswith("document_symbols:")), "")
    return symbols.startswith("document_symbols: ok list("), (
        symbols or (lines or ["출력이 없음"])[-1]
    )[:300]


def check(file, servers):
    """파일 하나를 잰다. (맡은 서버의 이름, 답했는지)"""
    name = next(
        (
            n
            for n, s in servers.items()
            if file.suffix.lower().lstrip(".") in extensions(s)
        ),
        None,
    )
    if not file.is_file():
        say(f"{file}: 파일이 없어 재지 못함")
        return None, False
    if name is None:
        say(
            f"{file.name}: 이 파일 종류를 맡은 서버가 브리지 설정에 없어 lsp_bridge 에 연결되지 않음"
        )
        return None, False
    if missing(servers[name]):
        return name, False  # 까닭은 "서버가 없어" 줄에 나온다
    ok, line = ask(file)
    say(
        f"lsp_bridge {label(name, servers[name])}: {'브리지로 답함' if ok else '브리지로 답하지 않음'}. {file.name} 에서 {line}"
    )
    return name, ok


def unconnected(tool, absent):
    """깔려 있으나 브리지가 부르지 않는 실행 파일의 줄"""
    if tool == "ruff" and absent.get("python", "").startswith("basedpyright"):
        # 이 자리에 할 일이 없으면 모델이 고르지 않은 basedpyright 를 빠진 것으로 보고 더 깔았다
        by = "uv tool" if which("uv") and not which("pipx") else "pipx"
        return (
            "ruff 는 lsp_bridge 에 연결되지 않아 .py 는 브리지로 쓰지 못함. 브리지는 .py 에 basedpyright 를 부르는데 깔려 있지 않음. "
            f"원하면 사용자가 칠 명령: {by} install basedpyright"
        )
    return f"{tool} 는 lsp_bridge 에 연결되지 않음. 바이너리만 있고 브리지 설정의 어느 서버도 부르지 않음"


def report_rest(servers, tried):
    """돌리지 않은 종류, 서버가 없는 종류, 브리지가 부르지 않는 실행 파일"""
    absent = {n: missing(s) for n, s in servers.items() if missing(s)}
    for name, server in servers.items():
        if name not in tried and name not in absent:
            say(
                f"lsp_bridge {label(name, server)}: 확인 안 함. {server['command']} 는 있으나 이 종류의 파일로 돌리지 않음"
            )
    if absent:
        say(
            "서버가 없어 lsp_bridge 에 연결되지 않음: "
            + ", ".join(f"{name}({need})" for name, need in absent.items())
        )
    called = {Path(s["command"]).name.lower().split(".")[0] for s in servers.values()}
    for tool in INSTALLED:
        if which(tool) and tool not in called:
            say(unconnected(tool, absent))


def main(files):
    sys.stdout.reconfigure(encoding="utf-8")  # Windows 의 기본은 CP949
    try:
        import tomllib
    except ImportError:
        say(
            f"브리지 연결은 확인 안 함. 파이썬 3.11 이상이 필요함(지금 {sys.version.split()[0]})"
        )
        return 2
    if not (CONFIG.is_file() and SMOKE.is_file()):
        say(f"브리지 연결은 확인 안 함. {BRIDGE} 에 브리지가 없음")
        return 2
    servers = tomllib.loads(CONFIG.read_text(encoding="utf-8")).get("servers", {})
    results = [check(Path(f).expanduser().resolve(), servers) for f in files]
    report_rest(servers, {name for name, _ in results})
    return 0 if results and all(ok for _, ok in results) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
