from collections.abc import Generator
from datetime import datetime, timezone
from pathlib import Path
import sqlite3

from fastapi import Request

LOCAL_USER_ID = "local"
LOCAL_USER_EMAIL = "local@paperdesk.local"


def connect_db(database_path: Path) -> sqlite3.Connection:
    database_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(database_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def get_db(request: Request) -> Generator[sqlite3.Connection, None, None]:
    settings = request.app.state.settings
    conn = connect_db(settings.database_path)
    try:
        yield conn
    finally:
        conn.close()


def init_db(database_path: Path) -> None:
    """Initialize PaperDesk schema while preserving all existing local data."""
    conn = connect_db(database_path)
    try:
        # 1. Users table (supports both single-user local owner and multi-user web accounts)
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )

        # Ensure the default 'local' owner row always exists for local mode & legacy docs
        now_iso = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT OR IGNORE INTO users (id, email, display_name, password_hash, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (LOCAL_USER_ID, LOCAL_USER_EMAIL, "Local Workspace", "", now_iso),
        )

        # 2. Sessions table (for multi_user web authentication)
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                FOREIGN KEY (user_id)
                    REFERENCES users(id)
                    ON DELETE CASCADE
            )
            """
        )

        # 3. Documents table
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL DEFAULT 'local',
                filename TEXT NOT NULL,
                storage_path TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                uploaded_at TEXT NOT NULL,
                display_name TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (user_id)
                    REFERENCES users(id)
                    ON DELETE CASCADE
            )
            """
        )

        columns = conn.execute("PRAGMA table_info(documents)").fetchall()
        column_names = {col["name"] for col in columns}
        if "display_name" not in column_names:
            conn.execute(
                """
                ALTER TABLE documents
                ADD COLUMN display_name TEXT NOT NULL DEFAULT ''
                """
            )
        if "user_id" not in column_names:
            conn.execute(
                """
                ALTER TABLE documents
                ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'
                """
            )

        conn.execute(
            """
            UPDATE documents
            SET display_name = filename
            WHERE display_name = ''
            """
        )
        conn.execute(
            """
            UPDATE documents
            SET user_id = 'local'
            WHERE user_id IS NULL OR user_id = ''
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_documents_user_id ON documents(user_id)"
        )

        # 4. Notes table
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS notes (
                document_id TEXT PRIMARY KEY,
                content TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL,
                FOREIGN KEY (document_id)
                    REFERENCES documents(id)
                    ON DELETE CASCADE
            )
            """
        )

        # 5. Bookmarks table
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id TEXT NOT NULL,
                page_number INTEGER NOT NULL,
                label TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (document_id)
                    REFERENCES documents(id)
                    ON DELETE CASCADE,
                UNIQUE (document_id, page_number),
                CHECK (page_number >= 1)
            )
            """
        )

        # 6. Annotations table
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS annotations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id TEXT NOT NULL,
                page_number INTEGER NOT NULL,
                kind TEXT NOT NULL DEFAULT 'text',
                color TEXT NOT NULL DEFAULT 'yellow',
                rects_json TEXT NOT NULL,
                selected_text TEXT NOT NULL DEFAULT '',
                comment TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (document_id)
                    REFERENCES documents(id)
                    ON DELETE CASCADE,
                CHECK (page_number >= 1),
                CHECK (kind IN ('text', 'area'))
            )
            """
        )

        conn.commit()
    finally:
        conn.close()


def checkpoint_db(database_path: Path) -> None:
    """Flush and checkpoint SQLite WAL frames safely to disk."""
    if not database_path.exists():
        return
    conn = connect_db(database_path)
    try:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conn.commit()
    finally:
        conn.close()
