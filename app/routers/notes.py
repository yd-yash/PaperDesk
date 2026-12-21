from datetime import datetime, timezone
import re
import sqlite3
import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from app.database import get_db
from app.schemas import ExportPdfRequest, NotesResponse, SaveNotesRequest
from app.services.auth import AuthenticatedUser, get_current_user
from app.services.pdf_exporter import compile_notes_to_pdf

router = APIRouter(prefix="/api/documents", tags=["notes"])


def _get_owned_document_or_404(
    db: sqlite3.Connection,
    document_id: uuid.UUID,
    user_id: str,
) -> sqlite3.Row:
    row = db.execute(
        """
        SELECT id, filename, display_name
        FROM documents
        WHERE id = ? AND user_id = ?
        """,
        (str(document_id), user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Document not found.")
    return row


def _safe_export_stem(name: str) -> str:
    stem = re.sub(r"\.pdf$", "", name.strip(), flags=re.IGNORECASE)
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")
    return cleaned or "paperdesk_notes"


@router.get("/{document_id}/notes", response_model=NotesResponse)
def get_document_notes(
    document_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    _get_owned_document_or_404(db, document_id, user.id)
    doc_id = str(document_id)

    notes = db.execute(
        """
        SELECT content, updated_at
        FROM notes
        WHERE document_id = ?
        """,
        (doc_id,),
    ).fetchone()

    if notes is None:
        return {
            "document_id": doc_id,
            "content": "",
            "updated_at": None,
        }

    return {
        "document_id": doc_id,
        "content": notes["content"],
        "updated_at": notes["updated_at"],
    }


@router.put("/{document_id}/notes")
def save_document_notes(
    document_id: uuid.UUID,
    payload: SaveNotesRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    _get_owned_document_or_404(db, document_id, user.id)
    doc_id = str(document_id)
    updated_at = datetime.now(timezone.utc).isoformat()

    db.execute(
        """
        INSERT INTO notes (document_id, content, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(document_id)
        DO UPDATE SET
            content = excluded.content,
            updated_at = excluded.updated_at
        """,
        (doc_id, payload.content, updated_at),
    )
    db.commit()

    return {
        "message": "Notes saved successfully.",
        "document_id": doc_id,
        "updated_at": updated_at,
    }


@router.post("/{document_id}/notes/export/pdf")
def export_document_notes_pdf(
    document_id: uuid.UUID,
    payload: ExportPdfRequest | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc = _get_owned_document_or_404(db, document_id, user.id)
    doc_id = str(document_id)

    if payload and payload.content is not None:
        markdown_content = payload.content
    else:
        notes_row = db.execute(
            "SELECT content FROM notes WHERE document_id = ?",
            (doc_id,),
        ).fetchone()
        markdown_content = notes_row["content"] if notes_row else ""

    raw_title = (
        payload.title.strip()
        if payload and payload.title and payload.title.strip()
        else (doc["display_name"] or doc["filename"])
    )
    title = re.sub(r"\.pdf$", "", raw_title, flags=re.IGNORECASE) or "Study Notes"

    try:
        pdf_bytes = compile_notes_to_pdf(markdown_content, title=title)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail="Failed to compile notes to PDF.",
        ) from exc

    download_name = f"{_safe_export_stem(title)}-notes.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{download_name}"',
        },
    )


@router.get("/{document_id}/notes/export/markdown")
def export_document_notes_markdown(
    document_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc = _get_owned_document_or_404(db, document_id, user.id)
    doc_id = str(document_id)

    notes_row = db.execute(
        "SELECT content FROM notes WHERE document_id = ?",
        (doc_id,),
    ).fetchone()
    content = notes_row["content"] if notes_row else ""

    raw_title = doc["display_name"] or doc["filename"]
    download_name = f"{_safe_export_stem(raw_title)}-notes.md"
    return Response(
        content=content.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{download_name}"',
        },
    )
