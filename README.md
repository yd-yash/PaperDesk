# PaperDesk

PaperDesk is a local-first and web-deployable academic study workspace for reading PDF documents side-by-side with Markdown + LaTeX mathematical notes, and compiling notes into publication-grade PDFs.

## Features (v1.0)

- **Three Ways to Run (Browser-Only `.github.io`, Local Laptop, or Multi-User Cloud)**:
  - **Excalidraw-Style Static Web App (`VITE_STATIC_MODE=true` on GitHub Pages):** Zero server required—stores PDFs, notes, bookmarks, and highlights privately inside each visitor's browser `IndexedDB`, and runs LaTeX Math OCR client-side in WebAssembly via `@huggingface/transformers`.
  - **Local Mode (Default):** Zero-login single-user experience powered by FastAPI + SQLite + Typst + local CPU ONNX (`paperdesk` CLI or `docker compose up`).
  - **Public Web Mode (`PAPERDESK_AUTH_MODE=multi_user`):** Account registration & sign-in (`HttpOnly` sessions), strict per-user document/note/highlight isolation, per-user storage quotas, sliding-window rate limiting, bounded async OCR workers, and **S3 / Cloudflare R2** object storage support.
- **PDF Equation Snip & Selection → LaTeX Extraction**:
  - Click **Snip LaTeX** in the PDF toolbar—or hold `Alt + Drag` anywhere on a PDF page—to crop any equation, matrix, or derivation into clean LaTeX via local CPU-friendly ONNX (`RapidLaTeXOCR`).
  - Select any text or inline formula and click **∑ LaTeX** on the floating selection menu (supports toggling between **Formula OCR** and **Text + Symbols** conversion).
  - Live editable **KaTeX preview card** with one-click `Insert Inline ($...$)`, `Insert Block ($$...$$)`, `Insert Raw`, and `Copy LaTeX`.
- **Multi-Color PDF Text & Equation Box Highlighting (with Undo / Redo)**:
  - Select any text to highlight in Yellow, Green, Blue, or Pink, or click **Box** (or hold `Shift + Drag` anytime) to draw rectangular highlights around equations, matrices, and figures.
  - Full **Undo & Redo** (`Ctrl+Z` / `Ctrl+Shift+Z` + PDF toolbar buttons) for highlight creation, deletion, color changes, and comments—preserving exact `#annot-ID` citation links.
  - Click any highlight on the page to change its color, attach an inline note/comment, cite it in notes, or delete it.
  - **Save Annotated PDF**: Exports your PDF via `pdf-lib` with all vector highlights and comment popups embedded directly in the PDF file.
- **Bi-Directional PDF ↔ Notes Citation Links**:
  - One-click **Cite** inserts clickable links like `([p. 14](#annot-42))` into your Markdown notes.
  - Clicking a citation badge in the rendered preview—or clicking the inline `↗ PDF` chip right inside the CodeMirror source editor—scrolls the PDF directly to that exact highlight and pulses it.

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

## Docker & Web Deployment

Run PaperDesk anywhere with Docker Compose:

```bash
cp .env.example .env
docker compose up -d --build
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for configuring public multi-user web hosting and Cloudflare R2 / S3 storage, and [CONTRIBUTING.md](CONTRIBUTING.md) for contributor guidelines.

## License

[MIT](LICENSE)
