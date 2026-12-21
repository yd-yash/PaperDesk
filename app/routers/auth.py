from datetime import datetime, timezone
import sqlite3
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from app.database import get_db
from app.schemas import AuthStatusResponse, LoginUserRequest, RegisterUserRequest
from app.services.auth import (
    create_user_session,
    delete_user_session,
    get_user_storage_usage,
    hash_password,
    resolve_optional_user,
    validate_email,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    settings = request.app.state.settings
    max_age = settings.session_ttl_days * 24 * 3600
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


@router.get("/me", response_model=AuthStatusResponse)
def get_auth_status(
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
):
    settings = request.app.state.settings
    user = resolve_optional_user(request, db)
    if user is None:
        return {
            "auth_mode": settings.auth_mode,
            "authenticated": False,
            "user": None,
            "quotas": None,
        }

    used_bytes = get_user_storage_usage(db, user.id)
    return {
        "auth_mode": settings.auth_mode,
        "authenticated": True,
        "user": {
            "id": user.id,
            "email": user.email,
            "display_name": user.display_name,
        },
        "quotas": {
            "max_upload_bytes": settings.max_upload_bytes,
            "user_storage_quota_bytes": settings.user_storage_quota_bytes,
            "used_storage_bytes": used_bytes,
        },
    }


@router.post("/register", status_code=201)
def register_user(
    payload: RegisterUserRequest,
    request: Request,
    response: Response,
    db: sqlite3.Connection = Depends(get_db),
):
    settings = request.app.state.settings
    if settings.auth_mode != "multi_user":
        raise HTTPException(
            status_code=400,
            detail="Account registration is only enabled in multi_user mode.",
        )

    request.app.state.rate_limiter.check(
        f"auth:{_client_ip(request)}",
        max_requests=settings.auth_rate_limit_per_min,
    )

    email = validate_email(payload.email)
    display_name = payload.display_name.strip()
    if not display_name or len(display_name) > 80:
        raise HTTPException(
            status_code=400,
            detail="Display name must be between 1 and 80 characters.",
        )
    if len(payload.password) < 8:
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 8 characters long.",
        )

    existing = db.execute(
        "SELECT id FROM users WHERE email = ?",
        (email,),
    ).fetchone()
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists.",
        )

    user_id = str(uuid.uuid4())
    pw_hash = hash_password(payload.password)
    created_at = datetime.now(timezone.utc).isoformat()

    db.execute(
        """
        INSERT INTO users (id, email, display_name, password_hash, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (user_id, email, display_name, pw_hash, created_at),
    )
    db.commit()

    session_token = create_user_session(db, user_id, ttl_days=settings.session_ttl_days)
    _set_session_cookie(response, request, session_token)

    return {
        "message": "Account created successfully.",
        "user": {
            "id": user_id,
            "email": email,
            "display_name": display_name,
        },
    }


@router.post("/login")
def login_user(
    payload: LoginUserRequest,
    request: Request,
    response: Response,
    db: sqlite3.Connection = Depends(get_db),
):
    settings = request.app.state.settings
    if settings.auth_mode != "multi_user":
        raise HTTPException(
            status_code=400,
            detail="Login is not required in local single-user mode.",
        )

    request.app.state.rate_limiter.check(
        f"auth:{_client_ip(request)}",
        max_requests=settings.auth_rate_limit_per_min,
    )

    email = validate_email(payload.email)
    row = db.execute(
        "SELECT id, email, display_name, password_hash FROM users WHERE email = ?",
        (email,),
    ).fetchone()

    if row is None or not row["password_hash"] or not verify_password(
        payload.password, row["password_hash"]
    ):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    session_token = create_user_session(
        db, row["id"], ttl_days=settings.session_ttl_days
    )
    _set_session_cookie(response, request, session_token)

    return {
        "message": "Signed in successfully.",
        "user": {
            "id": row["id"],
            "email": row["email"],
            "display_name": row["display_name"],
        },
    }


@router.post("/logout")
def logout_user(
    request: Request,
    response: Response,
    db: sqlite3.Connection = Depends(get_db),
):
    settings = request.app.state.settings
    raw_token = request.cookies.get(settings.session_cookie_name)
    if raw_token:
        delete_user_session(db, raw_token)
    response.delete_cookie(key=settings.session_cookie_name, path="/")
    return {"message": "Signed out successfully."}
