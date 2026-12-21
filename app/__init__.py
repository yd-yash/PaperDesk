from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import Settings
from app.database import checkpoint_db, init_db
from app.routers import annotations, bookmarks, documents, notes, ocr


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    resolved_settings = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        resolved_settings.database_path.parent.mkdir(parents=True, exist_ok=True)
        resolved_settings.storage_dir.mkdir(parents=True, exist_ok=True)
        init_db(resolved_settings.database_path)
        try:
            yield
        finally:
            checkpoint_db(resolved_settings.database_path)

    app = FastAPI(
        title="PaperDesk API",
        description="Side-by-side PDF reader and Markdown + LaTeX academic workspace.",
        version="0.4.0",
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
        ],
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
        return {"status": "ok", "version": "0.4.0"}

    @app.post("/api/system/flush", tags=["system"])
    def flush_system_state():
        checkpoint_db(resolved_settings.database_path)
        return {"status": "flushed"}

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
                "hint": "Build frontend with `cd frontend && npm run build` or run Vite dev server.",
            },
        )

    return app
