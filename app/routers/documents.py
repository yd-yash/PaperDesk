from datetime import datetime, timezone
import os
import re
import sqlite3
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile

from app.database import get_db
from app.schemas import DocumentListResponse, RenameDocumentRequest
from app.services.auth import (
    AuthenticatedUser,
    get_current_user,
    get_user_storage_usage,
)

router = APIRouter(prefix="/api/documents", tags=["documents"])


def _sanitize_filename(filename: str) -> str:
    base = os.path.basename(filename.strip())
    cleaned = re.sub(r"[^A-Za-z0-9._ -]+", "_", base).strip(" .")
    return cleaned or "document.pdf"


@router.get("", response_model=DocumentListResponse)
def list_documents(
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    rows = db.execute(
        """
        SELECT id, filename, display_name, file_size, uploaded_at
        FROM documents
        WHERE user_id = ?
        ORDER BY uploaded_at DESC
        """,
        (user.id,),
    ).fetchall()
    documents = [
        {
            "id": row["id"],
            "filename": row["filename"],
            "display_name": row["display_name"] or row["filename"],
            "file_size": row["file_size"],
            "uploaded_at": row["uploaded_at"],
        }
        for row in rows
    ]
    return {"documents": documents, "total": len(documents)}


@router.post("", status_code=201)
async def upload_document(
    request: Request,
    pdf: UploadFile = File(...),
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    if not pdf.filename:
        raise HTTPException(status_code=400, detail="No file selected.")

    filename = _sanitize_filename(pdf.filename)
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are allowed.")

    settings = request.app.state.settings
    storage = request.app.state.storage

    # Enforce per-user storage quota when configured (> 0)
    quota = settings.user_storage_quota_bytes
    used_bytes = get_user_storage_usage(db, user.id) if quota > 0 else 0
    if quota > 0 and used_bytes >= quota:
        raise HTTPException(
            status_code=413,
            detail="Storage quota reached. Delete an existing PDF to free space.",
        )

    effective_max = (
        min(settings.max_upload_bytes, quota - used_bytes)
        if quota > 0
        else settings.max_upload_bytes
    )

    document_id = str(uuid.uuid4())
    storage_key, file_size = await storage.save_upload(
        document_id=document_id,
        upload=pdf,
        max_bytes=effective_max,
    )

    uploaded_at = datetime.now(timezone.utc).isoformat()
    try:
        db.execute(
            """
            INSERT INTO documents
                (id, user_id, filename, display_name, storage_path, file_size, uploaded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                document_id,
                user.id,
                filename,
                filename,
                storage_key,
                file_size,
                uploaded_at,
            ),
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        try:
            storage.delete_pdf(document_id, storage_key)
        except Exception:
            pass
        raise HTTPException(status_code=500, detail="Unable to save PDF.") from exc

    return {
        "message": "PDF uploaded and registered successfully.",
        "document_id": document_id,
        "filename": filename,
        "display_name": filename,
        "file_size": file_size,
        "uploaded_at": uploaded_at,
    }


@router.patch("/{document_id}/rename")
def rename_document(
    document_id: uuid.UUID,
    payload: RenameDocumentRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    display_name = payload.display_name.strip()
    if not display_name:
        raise HTTPException(status_code=400, detail="Display name cannot be empty.")
    if len(display_name) > 255:
        raise HTTPException(
            status_code=400,
            detail="Display name must be 255 characters or fewer.",
        )
    if "/" in display_name or "\\" in display_name:
        raise HTTPException(
            status_code=400,
            detail="Display name cannot contain path separators.",
        )

    cursor = db.execute(
        """
        UPDATE documents
        SET display_name = ?
        WHERE id = ? AND user_id = ?
        """,
        (display_name, str(document_id), user.id),
    )
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Document not found.")
    db.commit()

    return {
        "message": "Document renamed successfully.",
        "document_id": str(document_id),
        "display_name": display_name,
    }


@router.delete("/{document_id}")
def delete_document(
    document_id: uuid.UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc_id = str(document_id)
    row = db.execute(
        "SELECT id, storage_path FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    storage = request.app.state.storage
    try:
        storage.delete_pdf(doc_id, row["storage_path"])
        db.execute(
            "DELETE FROM documents WHERE id = ? AND user_id = ?",
            (doc_id, user.id),
        )
        db.commit()
    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail="Unable to delete document.") from exc

    return {
        "message": "Document deleted successfully.",
        "document_id": doc_id,
    }


@router.get("/{document_id}/file")
def get_document_file(
    document_id: uuid.UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc_id = str(document_id)
    row = db.execute(
        "SELECT id, storage_path FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    return request.app.state.storage.serve_pdf(doc_id, row["storage_path"])
