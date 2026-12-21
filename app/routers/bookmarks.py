from datetime import datetime, timezone
import sqlite3
import uuid

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_db
from app.schemas import (
    BookmarkListResponse,
    CreateBookmarkRequest,
    RenameBookmarkRequest,
)
from app.services.auth import AuthenticatedUser, get_current_user

router = APIRouter(tags=["bookmarks"])


def _validate_bookmark_label(raw_label: str) -> str:
    label = raw_label.strip()
    if not label:
        raise HTTPException(status_code=400, detail="Bookmark label cannot be empty.")
    if len(label) > 120:
        raise HTTPException(
            status_code=400,
            detail="Bookmark label must be 120 characters or fewer.",
        )
    return label


def _verify_owned_document(
    db: sqlite3.Connection,
    doc_id: str,
    user_id: str,
) -> None:
    doc = db.execute(
        "SELECT id FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user_id),
    ).fetchone()
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found.")


@router.get(
    "/api/documents/{document_id}/bookmarks",
    response_model=BookmarkListResponse,
)
def list_bookmarks(
    document_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc_id = str(document_id)
    _verify_owned_document(db, doc_id, user.id)

    rows = db.execute(
        """
        SELECT id, document_id, page_number, label, created_at
        FROM bookmarks
        WHERE document_id = ?
        ORDER BY page_number ASC
        """,
        (doc_id,),
    ).fetchall()

    bookmarks = [
        {
            "id": row["id"],
            "document_id": row["document_id"],
            "page_number": row["page_number"],
            "label": row["label"],
            "created_at": row["created_at"],
        }
        for row in rows
    ]
    return {"bookmarks": bookmarks, "total": len(bookmarks)}


@router.post("/api/documents/{document_id}/bookmarks", status_code=201)
def create_bookmark(
    document_id: uuid.UUID,
    payload: CreateBookmarkRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc_id = str(document_id)
    _verify_owned_document(db, doc_id, user.id)

    label = _validate_bookmark_label(payload.label)
    created_at = datetime.now(timezone.utc).isoformat()

    try:
        cursor = db.execute(
            """
            INSERT INTO bookmarks (document_id, page_number, label, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (doc_id, payload.page_number, label, created_at),
        )
        db.commit()
    except sqlite3.IntegrityError as exc:
        db.rollback()
        if "UNIQUE constraint failed" in str(exc):
            raise HTTPException(
                status_code=409,
                detail="This page is already bookmarked.",
            ) from exc
        raise HTTPException(status_code=500, detail="Unable to create bookmark.") from exc

    return {
        "message": "Bookmark created successfully.",
        "bookmark": {
            "id": cursor.lastrowid,
            "document_id": doc_id,
            "page_number": payload.page_number,
            "label": label,
            "created_at": created_at,
        },
    }


@router.patch("/api/bookmarks/{bookmark_id}")
def rename_bookmark(
    bookmark_id: int,
    payload: RenameBookmarkRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    label = _validate_bookmark_label(payload.label)
    cursor = db.execute(
        """
        UPDATE bookmarks
        SET label = ?
        WHERE id = ?
          AND document_id IN (SELECT id FROM documents WHERE user_id = ?)
        """,
        (label, bookmark_id, user.id),
    )
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Bookmark not found.")
    db.commit()

    return {
        "message": "Bookmark renamed successfully.",
        "id": bookmark_id,
        "label": label,
    }


@router.delete("/api/bookmarks/{bookmark_id}")
def delete_bookmark(
    bookmark_id: int,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    cursor = db.execute(
        """
        DELETE FROM bookmarks
        WHERE id = ?
          AND document_id IN (SELECT id FROM documents WHERE user_id = ?)
        """,
        (bookmark_id, user.id),
    )
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Bookmark not found.")
    db.commit()

    return {
        "message": "Bookmark deleted successfully.",
        "id": bookmark_id,
    }
