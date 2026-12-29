---
name: pdf-vision-extract
description: "그림 위주의 PDF 를 쪽마다 고해상도 PNG 로 바꿔 레이아웃 손실 없이 비전 입력으로 읽음. 'pdf-vision-extract'/'PDF를 이미지로'/'디자인 PDF 추출' 시 사용."
---

If the Korean in this file looks garbled, read this file again with `Get-Content -Encoding UTF8` before you go on. Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`. PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.

# pdf-vision-extract

**Answer language:** write every message to the user in Korean (technical tokens, paths and commands as they are). Text taken from the PDF keeps its own language, in quotes and in `text.md`; translate it only when the user asks.

## When to use

Trigger this skill when:
- A PDF contains **UI mockups, screen designs, wireframes, dashboards, or diagrams**
- The user wants Claude to **"see"** the PDF the way a human would, not read a flattened markdown
- Text-only extraction (`pdftotext`, `pdf2md`) would lose meaning
- The PDF exceeds the inline Read tool limit (10+ pages) and per-page vision is preferred

Do **not** use for plain text PDFs (papers, contracts) — `Read pages: "1-20"` is faster.

## Why this works

Claude's PDF support already renders each page to an image internally (per Anthropic docs), but for **UI fidelity** you want:
1. Explicit DPI control (PDF rendering can be at any DPI; native Read pipeline uses defaults)
2. Pages sized to just fit the model's image limits, so nothing is downscaled again
3. Pages addressable individually so context only holds what's needed

Claude image limits (https://platform.claude.com/docs/en/build-with-claude/vision, read 2026-12-25):

| Models | Max long edge | Max visual tokens |
|---|---|---|
| Claude 4.7 and later | 2576 px | 4784 |
| Older models | 1568 px | 1568 |

- Cost of an image: `ceil(width / 28) * ceil(height / 28)` visual tokens. An image over either limit is downscaled first.
- For most pages the token limit decides, not the edge: A4 fits up to a long edge of 2296 px, 4:3 up to 2212 px, 16:9 up to 2576 px. So size each page from its own shape (step 3) instead of one fixed long edge.
- A request with more than 20 images takes at most 3000 px per side. The sizes above stay under it.

## Workflow

### 1. Verify input

```bash
ls -lh <pdf-path>
python3 "<S>/scripts/pdf_pages.py" "<pdf-path>"   # pages: N
```

`<S>` is the absolute path of this skill folder. On Windows write `py` or `python` for `python3` (there is no `python3`). Any Python 3 can start the script: it picks one in which PyMuPDF renders. When there is none, it installs PyMuPDF into `~/.local/share/banker-pymupdf` and checks that it renders. Do not install `pymupdf` or `pymupdf4llm` with pip yourself: an old Python gets a broken or empty package. The first install can take minutes, so give the command a long timeout. In a Codex sandbox it needs approval.

### 2. Choose output directory

Save the PNGs inside the project, not in a temp folder: later turns and sessions read them again. Use another place only if the user names one or the project is not writable. Take the first that applies:
1. The project already has a folder of design assets: a subfolder there, named after the PDF (or `UI/` for a single source-of-truth PDF).
2. Otherwise: `docs/design/<pdf-stem>/`. Create it.

Tell the user the folder in the answer.

### 3. Convert (PyMuPDF — preferred)

PyMuPDF is the most reliable single-dependency path (no Poppler, no ImageMagick).

```bash
python3 "<S>/scripts/pdf_pages.py" "<pdf-path>" "<output-dir>"   # the folder of step 2; add --older-models for models before Claude 4.7
```

`NOT RENDERED: <reason>` (exit 3) means no Python here can do it: use section 4 and give the reason in the answer. If no Python starts at all, do the same with "no Python"; the `setup-python` skill installs one.

Offline (no network): do not install; look for the fallback tools of section 4 (`pdftoppm`, ImageMagick) instead and say "오프라인이라 설치하지 않음(필요한 것: pymupdf)". Add `--no-install` to the command; a PyMuPDF that is already there still works.

### 4. Fallback toolchain

If Python/PyMuPDF unavailable:

| Tool | Command | Notes |
|------|---------|-------|
| `pdftoppm` (poppler-utils) | `pdftoppm -png -r 190 in.pdf out/page` | Fastest, very stable |
| `pdf2image` (Python) | wraps pdftoppm | Needs Poppler binary too. Its list starts at 0: save page 1 as `page-001.png` |
| ImageMagick | `magick -density 190 in.pdf -scene 1 out/page-%03d.png` | Slow. Linux and macOS without `magick` (ImageMagick 6): the same with `convert`. Not on Windows, where `convert` is a disk tool |

The number in a file name is the page number, from 1. `pdftoppm` pads it only to the width of the page count (`page-1.png`, `page-01.png`), so take the names from `ls <OUT>`.

190 DPI keeps A4 (about 1571×2222 px), Letter and 13.33 in wide 16:9 slides inside the limits. 200 DPI on A4 (1654×2339 px, 5040 tokens) is already over and gets downscaled.

### 5. Verify

```bash
ls <OUT> | wc -l                # same number as the "pages:" line
```

The script prints the size of each page. Expect a long edge of about 2270-2300 px for A4 and about 2575 px for 16:9 (`ceil(w/28) * ceil(h/28)` at most 4784).

### 6. Read pages

Now invoke the `Read` tool on individual PNGs — Claude sees them as native vision input:

```
Read /absolute/path/to/page-001.png
```

For multiple pages in one turn, batch multiple `Read` calls in parallel.

## Gotchas

- **Color/font issues**: If the PDF uses uncommon embedded fonts, vectors still render correctly via PyMuPDF; OCR is not needed.
- **Scanned PDFs**: If pages are themselves images (no text layer), DPI in the source bitmap caps quality — bumping render DPI above source DPI won't add information. Run `ocrmypdf` first if you also need searchable text.
- **Very tall/wide pages** (long-form scroll designs): Long edge clamp may shrink details. Consider splitting tall pages into vertical tiles before rendering.
- **Storage**: PNGs of this size run ~0.5–1.5 MB each. A 100-page UI deck = ~100 MB. Add `*.png` under the output dir to `.gitignore` if these shouldn't be tracked.

## Companion artifacts (optional)

For a hybrid pipeline (visual + searchable text), also extract markdown:

```bash
python3 "<S>/scripts/pdf_pages.py" "<pdf-path>" --markdown "<output-dir>/text.md"
```

This installs `pymupdf4llm` the same way and needs the network once; offline or on `NOT RENDERED`, leave the markdown companion out and say so.

Then `grep` the `.md` for labels and cross-reference with the PNGs.

## Example invocation history

- `docs/UI_260515.pdf` (95 p, 9.3 MB) → `docs/design/UI/page-001.png` … `page-095.png`, each page sized as in step 3
