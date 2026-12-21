from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets
import sqlite3
from typing import Optional

from fastapi import Depends, HTTPException, Request

from app.database import LOCAL_USER_EMAIL, LOCAL_USER_ID, get_db

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PBKDF2_ITERATIONS = 310_000


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    email: str
    display_name: str


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        bytes.fromhex(salt),
        PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${dk.hex()}"


def verify_password(password: str, encoded_hash: str) -> bool:
    try:
        algo, iter_str, salt, expected_hex = encoded_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt),
            iterations,
        )
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def hash_session_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_user_session(
    db: sqlite3.Connection,
    user_id: str,
    ttl_days: int = 30,
) -> str:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_session_token(raw_token)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=ttl_days)

    db.execute(
        """
        INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
        VALUES (?, ?, ?, ?)
        """,
        (token_hash, user_id, now.isoformat(), expires.isoformat()),
    )
    db.commit()
    return raw_token


def delete_user_session(db: sqlite3.Connection, raw_token: str) -> None:
    token_hash = hash_session_token(raw_token)
    db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
    db.commit()


def validate_email(raw_email: str) -> str:
    email = raw_email.strip().lower()
    if not email or len(email) > 254 or not EMAIL_REGEX.match(email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    return email


def resolve_optional_user(
    request: Request,
    db: sqlite3.Connection,
) -> Optional[AuthenticatedUser]:
    settings = request.app.state.settings
    if settings.auth_mode == "local":
        return AuthenticatedUser(
            id=LOCAL_USER_ID,
            email=LOCAL_USER_EMAIL,
            display_name="Local Workspace",
        )

    cookie_name = settings.session_cookie_name
    raw_token = request.cookies.get(cookie_name)
    if not raw_token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.lower().startswith("bearer "):
            raw_token = auth_header[7:].strip()

    if not raw_token:
        return None

    token_hash = hash_session_token(raw_token)
    row = db.execute(
        """
        SELECT u.id, u.email, u.display_name, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
        """,
        (token_hash,),
    ).fetchone()
    if row is None:
        return None

    now_iso = datetime.now(timezone.utc).isoformat()
    if row["expires_at"] <= now_iso:
        db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
        db.commit()
        return None

    return AuthenticatedUser(
        id=row["id"],
        email=row["email"],
        display_name=row["display_name"],
    )


def get_current_user(
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
) -> AuthenticatedUser:
    user = resolve_optional_user(request, db)
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required.")
    return user


def get_user_storage_usage(db: sqlite3.Connection, user_id: str) -> int:
    row = db.execute(
        "SELECT COALESCE(SUM(file_size), 0) AS used FROM documents WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    return int(row["used"]) if row else 0
