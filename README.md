# PaperDesk

PaperDesk is a local-first and web-deployable academic study workspace for reading PDF documents side-by-side with Markdown + LaTeX mathematical notes, and compiling notes into publication-grade PDFs.

## Phase 1 Features (v0.2)

- **Continuous Virtualized PDF.js Reader**: Multi-page vertical scrolling with viewport virtualization, high-DPI rendering, selectable text layer, scroll-synced page tracking, zoom/fit-width, persistent page bookmarks, and one-click **"Quote to Notes"**.
- **Math-First CodeMirror 6 Editor**:
  - Markdown + LaTeX syntax highlighting with `Edit`, live side-by-side `Split`, and `Preview` modes (rendered via KaTeX without Markdown underscore/matrix escaping bugs).
  - Instant `\` LaTeX command autocomplete (`\frac`, `\int`, `\sum`, `\mathbb{R}`, `\begin{pmatrix}`, `\begin{aligned}`, Greek symbols, etc.).
  - Toggleable **Math Shortcuts** inside `$...$` and `$$...$$` (`//` → `\frac{}{}`, `=>` → `\implies`, `<=>` → `\iff`, `oo` → `\infty`, `RR` → `\mathbb{R}`, etc.).
  - Resilient debounced autosave + `localStorage` draft crash recovery.
- **Instant Academic PDF Export**: Server-side compilation of Markdown + native LaTeX equations into clean A4 PDFs via **Typst + MiTeX**, plus `.md` download and browser print fallback.
- **Draggable Split-Pane Workspace & Collapsible Library**: Drag-and-drop PDF upload, live library search, inline rename, and cascading deletion.

## Technology Stack

- **Backend**: Python 3.12, FastAPI, Uvicorn, SQLite (WAL mode), Typst (`typst` + `@preview/mitex`)
- **Frontend**: TypeScript, React 18, Vite, PDF.js (`pdfjs-dist`), CodeMirror 6, KaTeX, Marked, DOMPurify

## Clean Development Setup (Ubuntu 24.04)

Dependencies stay strictly isolated outside system OS packages (`~/envs/paperdesk` via `uv` for Python, and `fnm` + local `frontend/node_modules` for Node.js):

### 1. Backend (`~/envs/paperdesk`)

```bash
uv venv ~/envs/paperdesk --python 3.12
VIRTUAL_ENV=~/envs/paperdesk uv pip install -e ".[dev]"

# Run tests
~/envs/paperdesk/bin/pytest

# Start FastAPI server (http://127.0.0.1:8000)
~/envs/paperdesk/bin/python run.py
```

### 2. Frontend (`frontend/`)

```bash
cd frontend
npm install

# Build production SPA served directly by FastAPI at http://127.0.0.1:8000
npm run build

# Or run Vite HMR dev server at http://127.0.0.1:5173 (proxies /api -> :8000)
npm run dev
```

## Quick Launch CLI (`paperdesk`)

Symlink the launcher into `~/.local/bin` once:

```bash
chmod +x ~/projects/helpers/PaperDesk/scripts/paperdesk
ln -sf ~/projects/helpers/PaperDesk/scripts/paperdesk ~/.local/bin/paperdesk
```

Then from **any directory**:

```bash
paperdesk            # Saves/flushes DB, rebuilds UI if changed, reloads server & opens browser
paperdesk --rebuild  # Forces a full frontend rebuild, reloads server & opens browser
paperdesk status     # Checks running server status
paperdesk logs       # Tails instance/paperdesk.log
paperdesk stop       # Flushes SQLite WAL to disk and stops the server
```

## License

[MIT](LICENSE)
