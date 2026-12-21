from dataclasses import dataclass
import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    database_path: Path = PROJECT_ROOT / "instance" / "paperdesk.db"
    storage_backend: str = "local"  # "local" | "s3"
    storage_dir: Path = PROJECT_ROOT / "storage" / "pdfs"
    frontend_dist_dir: Path = PROJECT_ROOT / "frontend" / "dist"

    # Auth & multi-tenancy: "local" (single-user zero-login) | "multi_user" (public web)
    auth_mode: str = "local"
    session_cookie_name: str = "paperdesk_session"
    session_ttl_days: int = 30
    cookie_secure: bool = False

    # Upload & per-user quotas
    max_upload_bytes: int = 100 * 1024 * 1024  # 100 MB per PDF
    user_storage_quota_bytes: int = 0  # 0 = unlimited in local mode; e.g. 250 MB in web mode

    # Rate limits & OCR concurrency
    ocr_max_concurrency: int = 2
    ocr_rate_limit_per_min: int = 30
    auth_rate_limit_per_min: int = 15

    # Optional S3 / Cloudflare R2 configuration (used when storage_backend == "s3")
    s3_bucket: str = ""
    s3_endpoint_url: str = ""
    s3_region: str = "auto"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_prefix: str = "pdfs"

    # CORS allowed origins (comma-separated in env)
    cors_origins: tuple[str, ...] = (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    )

    @classmethod
    def from_env(cls) -> "Settings":
        auth_mode = os.environ.get("PAPERDESK_AUTH_MODE", "local").strip().lower()
        if auth_mode not in ("local", "multi_user"):
            auth_mode = "local"

        storage_backend = (
            os.environ.get("PAPERDESK_STORAGE_BACKEND", "local").strip().lower()
        )
        if storage_backend not in ("local", "s3"):
            storage_backend = "local"

        default_quota = 250 * 1024 * 1024 if auth_mode == "multi_user" else 0

        raw_origins = os.environ.get("PAPERDESK_CORS_ORIGINS", "").strip()
        if raw_origins:
            origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())
        else:
            origins = cls.cors_origins

        return cls(
            database_path=Path(
                os.environ.get(
                    "PAPERDESK_DATABASE_PATH",
                    str(PROJECT_ROOT / "instance" / "paperdesk.db"),
                )
            ).resolve(),
            storage_backend=storage_backend,
            storage_dir=Path(
                os.environ.get(
                    "PAPERDESK_STORAGE_DIR",
                    str(PROJECT_ROOT / "storage" / "pdfs"),
                )
            ).resolve(),
            frontend_dist_dir=Path(
                os.environ.get(
                    "PAPERDESK_FRONTEND_DIST",
                    str(PROJECT_ROOT / "frontend" / "dist"),
                )
            ).resolve(),
            auth_mode=auth_mode,
            cookie_secure=os.environ.get("PAPERDESK_COOKIE_SECURE", "false").lower()
            in ("1", "true", "yes"),
            max_upload_bytes=int(
                os.environ.get(
                    "PAPERDESK_MAX_UPLOAD_BYTES",
                    str(100 * 1024 * 1024),
                )
            ),
            user_storage_quota_bytes=int(
                os.environ.get(
                    "PAPERDESK_USER_STORAGE_QUOTA_BYTES",
                    str(default_quota),
                )
            ),
            ocr_max_concurrency=max(
                1, int(os.environ.get("PAPERDESK_OCR_MAX_CONCURRENCY", "2"))
            ),
            ocr_rate_limit_per_min=max(
                1, int(os.environ.get("PAPERDESK_OCR_RATE_LIMIT_PER_MIN", "30"))
            ),
            auth_rate_limit_per_min=max(
                1, int(os.environ.get("PAPERDESK_AUTH_RATE_LIMIT_PER_MIN", "15"))
            ),
            s3_bucket=os.environ.get("PAPERDESK_S3_BUCKET", "").strip(),
            s3_endpoint_url=os.environ.get("PAPERDESK_S3_ENDPOINT_URL", "").strip(),
            s3_region=os.environ.get("PAPERDESK_S3_REGION", "auto").strip(),
            s3_access_key_id=os.environ.get("PAPERDESK_S3_ACCESS_KEY_ID", "").strip(),
            s3_secret_access_key=os.environ.get(
                "PAPERDESK_S3_SECRET_ACCESS_KEY", ""
            ).strip(),
            s3_prefix=os.environ.get("PAPERDESK_S3_PREFIX", "pdfs").strip("/"),
            cors_origins=origins,
        )
