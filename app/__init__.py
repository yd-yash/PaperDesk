from contextlib import asynccontextmanager
from typing import Optional

import anyio
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import Settings
from app.database import checkpoint_db, init_db
from app.routers import annotations, auth, bookmarks, documents, notes, ocr
from app.services.rate_limit import SlidingWindowRateLimiter
from app.services.storage import PdfStorageBackend, build_storage_backend


def create_app(
    settings: Optional[Settings] = None,
    storage_backend: Optional[PdfStorageBackend] = None,
) -> FastAPI:
    resolved_settings = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        resolved_settings.database_path.parent.mkdir(parents=True, exist_ok=True)
        if resolved_settings.storage_backend == "local":
            resolved_settings.storage_dir.mkdir(parents=True, exist_ok=True)
        app.state.ocr_limiter = anyio.CapacityLimiter(
            resolved_settings.ocr_max_concurrency
        )
        init_db(resolved_settings.database_path)
        try:
            yield
        finally:
            checkpoint_db(resolved_settings.database_path)

    app = FastAPI(
        title="PaperDesk API",
        description="Side-by-side PDF reader and Markdown + LaTeX academic workspace.",
        version="1.0.0",
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings
    app.state.storage = storage_backend or build_storage_backend(resolved_settings)
    app.state.rate_limiter = SlidingWindowRateLimiter()
    app.state.ocr_limiter = anyio.CapacityLimiter(
        resolved_settings.ocr_max_concurrency
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(resolved_settings.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )

    @app.exception_handler(HTTPException)
    async def http_exception_handler(_request: Request, exc: HTTPException):
        message = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": message, "detail": exc.detail},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(_request: Request, exc: RequestValidationError):
        return JSONResponse(
            status_code=400,
            content={
                "error": "Invalid request payload.",
                "detail": exc.errors(),
            },
        )

    @app.get("/api/health", tags=["system"])
    def health_check():
        return {
            "status": "ok",
            "version": "1.0.0",
            "auth_mode": resolved_settings.auth_mode,
            "storage_backend": resolved_settings.storage_backend,
        }

    @app.post("/api/system/flush", tags=["system"])
    def flush_system_state():
        checkpoint_db(resolved_settings.database_path)
        return {"status": "flushed"}

    app.include_router(auth.router)
    app.include_router(documents.router)
    app.include_router(notes.router)
    app.include_router(bookmarks.router)
    app.include_router(annotations.router)
    app.include_router(ocr.router)

    dist_dir = resolved_settings.frontend_dist_dir
    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        app.mount(
            "/assets",
            StaticFiles(directory=str(assets_dir)),
            name="frontend-assets",
        )

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")

        if dist_dir.is_dir():
            candidate = (dist_dir / full_path).resolve()
            if (
                full_path
                and str(candidate).startswith(str(dist_dir.resolve()))
                and candidate.is_file()
            ):
                return FileResponse(str(candidate))

            index_html = dist_dir / "index.html"
            if index_html.is_file():
                return FileResponse(str(index_html))

        return JSONResponse(
            status_code=200,
            content={
                "name": "PaperDesk API",
                "status": "running",
                "version": "1.0.0",
                "hint": "Build frontend with `cd frontend && npm run build` or run Vite dev server.",
            },
        )

    return app
