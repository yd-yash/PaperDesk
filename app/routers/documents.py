from datetime import datetime, timezone
import os
from pathlib import Path
import re
import sqlite3
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from app.database import get_db
from app.schemas import DocumentListResponse, RenameDocumentRequest

router = APIRouter(prefix="/api/documents", tags=["documents"])


def _sanitize_filename(filename: str) -> str:
    base = os.path.basename(filename.strip())
    cleaned = re.sub(r"[^A-Za-z0-9._ -]+", "_", base).strip(" .")
    return cleaned or "document.pdf"


@router.get("", response_model=DocumentListResponse)
def list_documents(db: sqlite3.Connection = Depends(get_db)):
    rows = db.execute(
        """
        SELECT id, filename, display_name, file_size, uploaded_at
        FROM documents
        ORDER BY uploaded_at DESC
        """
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
    db: sqlite3.Connection = Depends(get_db),
):
    if not pdf.filename:
        raise HTTPException(status_code=400, detail="No file selected.")

    filename = _sanitize_filename(pdf.filename)
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are allowed.")

    settings = request.app.state.settings
    storage_dir: Path = settings.storage_dir
    storage_dir.mkdir(parents=True, exist_ok=True)

    document_id = str(uuid.uuid4())
    storage_filename = f"{document_id}.pdf"
    storage_path = (storage_dir / storage_filename).resolve()
    relative_storage_path = os.path.join("storage", "pdfs", storage_filename)

    file_size = 0
    header_checked = False

    try:
        with open(storage_path, "wb") as out_file:
            while True:
                chunk = await pdf.read(64 * 1024)
                if not chunk:
                    break
                if not header_checked:
                    if not chunk.lstrip().startswith(b"%PDF-"):
                        raise HTTPException(
                            status_code=400,
                            detail="Uploaded file is not a valid PDF document.",
                        )
                    header_checked = True
                file_size += len(chunk)
                if file_size > settings.max_upload_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail="PDF exceeds maximum allowed upload size.",
                    )
                out_file.write(chunk)

        if file_size == 0 or not header_checked:
            raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")

        uploaded_at = datetime.now(timezone.utc).isoformat()
        db.execute(
            """
            INSERT INTO documents
                (id, filename, display_name, storage_path, file_size, uploaded_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                document_id,
                filename,
                filename,
                relative_storage_path,
                file_size,
                uploaded_at,
            ),
        )
        db.commit()
    except HTTPException:
        if storage_path.exists():
            storage_path.unlink()
        raise
    except Exception as exc:
        db.rollback()
        if storage_path.exists():
            storage_path.unlink()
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
        WHERE id = ?
        """,
        (display_name, str(document_id)),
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
    db: sqlite3.Connection = Depends(get_db),
):
    doc_id = str(document_id)
    row = db.execute(
        "SELECT id, storage_path FROM documents WHERE id = ?",
        (doc_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    storage_dir: Path = request.app.state.settings.storage_dir.resolve()
    file_path = (storage_dir / f"{doc_id}.pdf").resolve()

    if os.path.commonpath([str(storage_dir), str(file_path)]) != str(storage_dir):
        raise HTTPException(status_code=500, detail="Invalid document storage path.")

    try:
        if file_path.is_file():
            file_path.unlink()
        db.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        db.commit()
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail="Unable to delete document.") from exc

    return {
        "message": "Document deleted successfully.",
        "document_id": doc_id,
    }


@router.get("/{document_id}/file")
def get_document_file(document_id: uuid.UUID, request: Request):
    storage_dir: Path = request.app.state.settings.storage_dir.resolve()
    file_path = (storage_dir / f"{document_id}.pdf").resolve()

    if os.path.commonpath([str(storage_dir), str(file_path)]) != str(storage_dir):
        raise HTTPException(status_code=400, detail="Invalid document identifier.")

    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Document not found.")

    return FileResponse(
        path=str(file_path),
        media_type="application/pdf",
        content_disposition_type="inline",
    )
