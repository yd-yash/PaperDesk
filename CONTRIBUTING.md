# Contributing to PaperDesk

Thank you for your interest in contributing to **PaperDesk**! PaperDesk is built for students, mathematicians, researchers, and self-hosters who study from PDFs and write structured Markdown + LaTeX notes.

## Development Setup

### Prerequisites
- **Python 3.11+** (recommended via [`uv`](https://docs.astral.sh/uv/))
- **Node.js 20+ / LTS** (recommended via [`fnm`](https://github.com/Schniz/fnm) or `nvm`)

### 1. Backend
```bash
uv venv .venv --python 3.12
VIRTUAL_ENV=.venv uv pip install -e ".[dev]"
.venv/bin/pytest -v
.venv/bin/python run.py
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev      # Starts Vite HMR dev server on http://127.0.0.1:5173
npm run build    # Runs strict TypeScript check (tsc --noEmit) + Vite production build
```

## Architecture Overview

- `app/` — FastAPI backend:
  - `app/routers/` — REST endpoints (`auth.py`, `documents.py`, `notes.py`, `bookmarks.py`, `annotations.py`, `ocr.py`)
  - `app/services/pdf_exporter.py` — Markdown + LaTeX → Typst (`@preview/mitex`) academic PDF compiler
  - `app/services/latex_ocr.py` — Local CPU ONNX Math OCR (`RapidLaTeXOCR`) & Unicode math converter
  - `app/services/storage.py` — Pluggable `local` disk and `s3` / Cloudflare R2 PDF storage adapters
  - `app/services/auth.py` — Dual-mode `local` / `multi_user` session authentication
- `frontend/` — React 18 + TypeScript + Vite SPA:
  - `src/components/PdfReaderPane.tsx` — Virtualized continuous PDF.js viewer, multi-color text & box highlighting (with Undo/Redo), and `Alt + Drag` equation snipper
  - `src/components/NotesEditorPane.tsx` — CodeMirror 6 Markdown + LaTeX editor with live KaTeX split preview
- `tests/` — Isolated `pytest` integration tests (`TestClient` with temporary storage & database)

## Pull Request Checklist

1. Keep dependencies permissive (`MIT`, `Apache-2.0`, `BSD`, `MPL-2.0`) so PaperDesk remains cleanly MIT-licensed.
2. Add or update `pytest` tests in `tests/test_api.py` for any new API behavior.
3. Ensure `pytest -v` and `cd frontend && npm run build` both pass with zero errors.
4. Use clear Conventional Commit messages (e.g., `feat: ...`, `fix: ...`, `docs: ...`).
