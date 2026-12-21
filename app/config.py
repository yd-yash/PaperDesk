from dataclasses import dataclass
import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    database_path: Path = PROJECT_ROOT / "instance" / "paperdesk.db"
    storage_dir: Path = PROJECT_ROOT / "storage" / "pdfs"
    frontend_dist_dir: Path = PROJECT_ROOT / "frontend" / "dist"
    max_upload_bytes: int = 100 * 1024 * 1024  # 100 MB

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            database_path=Path(
                os.environ.get(
                    "PAPERDESK_DATABASE_PATH",
                    str(PROJECT_ROOT / "instance" / "paperdesk.db"),
                )
            ).resolve(),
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
            max_upload_bytes=int(
                os.environ.get(
                    "PAPERDESK_MAX_UPLOAD_BYTES",
                    str(100 * 1024 * 1024),
                )
            ),
        )
