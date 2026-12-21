# =========================================================
# Stage 1: Build React + TypeScript Frontend
# =========================================================
FROM node:22-alpine AS frontend-builder

WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

# =========================================================
# Stage 2: Python 3.12 + FastAPI + Typst + ONNX Math OCR
# =========================================================
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PAPERDESK_DATABASE_PATH=/app/instance/paperdesk.db \
    PAPERDESK_STORAGE_DIR=/app/storage/pdfs \
    PAPERDESK_FRONTEND_DIST=/app/frontend/dist

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --shell /bin/bash paperdesk

WORKDIR /app

COPY pyproject.toml requirements.txt README.md LICENSE run.py ./
COPY app/ ./app/
COPY --from=frontend-builder /build/frontend/dist ./frontend/dist

RUN pip install --no-cache-dir ".[cloud]" \
    && mkdir -p /app/instance /app/storage/pdfs \
    && chown -R paperdesk:paperdesk /app /usr/local/lib/python3.12/site-packages/rapid_latex_ocr

USER paperdesk

# Pre-cache Typst MiTeX package and RapidLaTeXOCR ONNX weights at image build time
RUN python -c "import typst; typst.compile(b'#import \"@preview/mitex:0.2.6\": *\n#mi(\"x^2\")'); from rapid_latex_ocr import LaTeXOCR; LaTeXOCR()"

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8000/api/health || exit 1

CMD ["uvicorn", "run:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
