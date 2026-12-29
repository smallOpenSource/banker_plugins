#!/usr/bin/env python3
"""Renders each page of a PDF to a PNG sized for Claude's image limits. --markdown writes the text as well.

Any Python 3 can start this file. It renders with the first Python in which PyMuPDF really works. When there is none, it
installs PyMuPDF into its own virtual environment first. Exit 3: no such Python, the reason is on the last line.
"""

import argparse
import math
import os
import shutil
import subprocess
import sys

HOME = os.path.expanduser("~")
OWN = os.path.join(HOME, ".local", "share", "banker-pymupdf")
DOCS = os.path.join(HOME, ".venvs", "banker-docs")  # docs-setup installs PyMuPDF here
NAMES = [
    "python3.13",
    "python3.12",
    "python3.11",
    "python3.14",
    "python3.10",
    "python3",
    "python",
    "py",
    "python3.9",
]
# pymupdf4llm 2.0 is an empty package that any Python accepts: pip ends with 0 and the import fails. PyMuPDF 2 has no
# wheel for Intel Macs, so pip would build it. Version 1 has neither problem and does everything this file needs.
RENDER, RENDER_PKGS = (
    "import pymupdf; pymupdf.open().new_page().get_pixmap()",
    ["pymupdf>=1.24.3,<2"],
)
TEXT, TEXT_PKGS = (
    RENDER + "; import pymupdf4llm; pymupdf4llm.to_markdown",
    RENDER_PKGS + ["pymupdf4llm<2"],
)
CAN_MAKE_VENV = "import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 9))"


def say(text):
    sys.stdout.buffer.write((text + "\n").encode("utf-8", "replace"))
    sys.stdout.buffer.flush()


def run(cmd, timeout=120):
    """Exit code and output. Runs from home: -c and -m import from the current folder first."""
    env = dict(os.environ, PIP_USER="0", PIP_DISABLE_PIP_VERSION_CHECK="1")
    try:
        done = subprocess.run(
            cmd,
            cwd=HOME,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=timeout,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return 1, str(error)
    return done.returncode, done.stdout.decode("utf-8", "replace")


def works(python, check):
    return run([python, "-W", "ignore", "-c", check])[0] == 0


def venv_python(folder):
    return os.path.join(
        folder, *(["Scripts", "python.exe"] if os.name == "nt" else ["bin", "python"])
    )


def install(base, packages):
    """Why it failed, or None. An environment that already renders is kept."""
    own = venv_python(OWN)
    pip = [
        own,
        "-m",
        "pip",
        "install",
        "-q",
        "--timeout",
        "15",
        "--retries",
        "1",
        "--only-binary",
        ":all:",
    ]
    steps = [pip + ["-U", "pip"], pip + packages]
    if not works(own, RENDER):
        steps.insert(0, [base, "-m", "venv", "--clear", OWN])
    for step in steps:
        code, out = run(step, 900)
        if code:
            lines = [line.strip() for line in out.splitlines() if line.strip()] or [
                "no output"
            ]
            return "%s ended with %s: %s" % (
                " ".join(step),
                code,
                ([x for x in lines if "ERROR" in x] or lines)[-1],
            )
    return None


def find_python(check, packages, may_install):
    """A Python that passes the check, or None and the reason."""
    found = [path for path in map(shutil.which, NAMES) if path] + [sys.executable]
    own = venv_python(OWN)
    for python in [own, venv_python(DOCS)] + found:
        if works(python, check):
            return python, None
    if not may_install:
        name = packages[-1].split("<")[0].split(">")[0]
        return (
            None,
            "no Python here has a working %s, and --no-install was given" % name,
        )
    base = next((python for python in found if works(python, CAN_MAKE_VENV)), None)
    if not base:
        return (
            None,
            "no Python 3.9 or later that can make a virtual environment (the setup-python skill installs one)",
        )
    why = install(base, packages)
    if not why and not works(own, check):
        error = run([own, "-c", check])[1].strip().splitlines() or [""]
        why = "pip ended with 0, but the import still fails: " + error[-1]
    return (None, why) if why else (own, None)


def zoom(w, h, max_edge, max_tokens):
    px = max_edge - 1  # one px spare on each side: the renderer rounds up
    while (
        math.ceil((px + 1) / 28) * math.ceil((px * min(w, h) / max(w, h) + 1) / 28)
        > max_tokens
    ):
        px -= 1
    return px / max(w, h)


def render(args):
    import pymupdf

    limits = (1568, 1568) if args.older_models else (2576, 4784)
    doc = pymupdf.open(args.pdf)
    if args.out:
        os.makedirs(args.out, exist_ok=True)
        for i, page in enumerate(doc, start=1):
            z = zoom(page.rect.width, page.rect.height, *limits)
            pix = page.get_pixmap(matrix=pymupdf.Matrix(z, z), alpha=False)
            pix.save(os.path.join(args.out, "page-%03d.png" % i))
            say(
                "[%d/%d] page-%03d.png %dx%d"
                % (i, doc.page_count, i, pix.width, pix.height)
            )
    if args.markdown:
        import pymupdf4llm

        text = pymupdf4llm.to_markdown(args.pdf)
        with open(args.markdown, "w", encoding="utf-8") as file:
            file.write(text)
        say("markdown: " + args.markdown)
    say("pages: %d" % doc.page_count)


def main(argv):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("pdf")
    parser.add_argument(
        "out",
        nargs="?",
        help="folder for the PNGs; without it only the page count is shown",
    )
    parser.add_argument(
        "--older-models", action="store_true", help="limits of Claude models before 4.7"
    )
    parser.add_argument(
        "--markdown", metavar="FILE", help="also write the text as markdown"
    )
    parser.add_argument(
        "--no-install", action="store_true", help="offline: use only what is there"
    )
    parser.add_argument("--here", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.here:
        return render(args)
    check, packages = (TEXT, TEXT_PKGS) if args.markdown else (RENDER, RENDER_PKGS)
    python, why = find_python(check, packages, not args.no_install)
    if not python:
        say("NOT RENDERED: " + why)
        return 3
    return subprocess.call(
        [python, "-W", "ignore", os.path.abspath(__file__), "--here"] + argv
    )


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
