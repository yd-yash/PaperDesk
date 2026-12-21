from datetime import datetime, timezone
import json
import sqlite3
import uuid

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_db
from app.schemas import (
    AnnotationListResponse,
    CreateAnnotationRequest,
    UpdateAnnotationRequest,
)
from app.services.auth import AuthenticatedUser, get_current_user

router = APIRouter(tags=["annotations"])


def _row_to_annotation(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "document_id": row["document_id"],
        "page_number": row["page_number"],
        "kind": row["kind"],
        "color": row["color"],
        "rects": json.loads(row["rects_json"]),
        "selected_text": row["selected_text"],
        "comment": row["comment"],
        "created_at": row["created_at"],
    }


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
    "/api/documents/{document_id}/annotations",
    response_model=AnnotationListResponse,
)
def list_annotations(
    document_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc_id = str(document_id)
    _verify_owned_document(db, doc_id, user.id)

    rows = db.execute(
        """
        SELECT id, document_id, page_number, kind, color, rects_json,
               selected_text, comment, created_at
        FROM annotations
        WHERE document_id = ?
        ORDER BY page_number ASC, id ASC
        """,
        (doc_id,),
    ).fetchall()

    items = [_row_to_annotation(r) for r in rows]
    return {"annotations": items, "total": len(items)}


@router.post("/api/documents/{document_id}/annotations", status_code=201)
def create_annotation(
    document_id: uuid.UUID,
    payload: CreateAnnotationRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    doc_id = str(document_id)
    _verify_owned_document(db, doc_id, user.id)

    if len(payload.comment) > 2000:
        raise HTTPException(
            status_code=400,
            detail="Annotation comment must be 2000 characters or fewer.",
        )

    rects_data = [
        {
            "x": round(r.x, 6),
            "y": round(r.y, 6),
            "w": round(r.w, 6),
            "h": round(r.h, 6),
        }
        for r in payload.rects
    ]
    rects_json = json.dumps(rects_data)
    selected_text = payload.selected_text.strip()[:5000]
    comment = payload.comment.strip()
    created_at = datetime.now(timezone.utc).isoformat()

    use_explicit_id = False
    if payload.restore_id is not None:
        existing_id = db.execute(
            "SELECT id FROM annotations WHERE id = ?",
            (payload.restore_id,),
        ).fetchone()
        if existing_id is None:
            use_explicit_id = True

    if use_explicit_id:
        db.execute(
            """
            INSERT INTO annotations
                (id, document_id, page_number, kind, color, rects_json,
                 selected_text, comment, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.restore_id,
                doc_id,
                payload.page_number,
                payload.kind,
                payload.color,
                rects_json,
                selected_text,
                comment,
                created_at,
            ),
        )
        new_id = payload.restore_id
    else:
        cursor = db.execute(
            """
            INSERT INTO annotations
                (document_id, page_number, kind, color, rects_json,
                 selected_text, comment, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                doc_id,
                payload.page_number,
                payload.kind,
                payload.color,
                rects_json,
                selected_text,
                comment,
                created_at,
            ),
        )
        new_id = cursor.lastrowid
    db.commit()

    return {
        "message": "Annotation created successfully.",
        "annotation": {
            "id": new_id,
            "document_id": doc_id,
            "page_number": payload.page_number,
            "kind": payload.kind,
            "color": payload.color,
            "rects": rects_data,
            "selected_text": selected_text,
            "comment": comment,
            "created_at": created_at,
        },
    }


@router.patch("/api/annotations/{annotation_id}")
def update_annotation(
    annotation_id: int,
    payload: UpdateAnnotationRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    existing = db.execute(
        """
        SELECT a.id, a.document_id, a.page_number, a.kind, a.color, a.rects_json,
               a.selected_text, a.comment, a.created_at
        FROM annotations a
        JOIN documents d ON d.id = a.document_id
        WHERE a.id = ? AND d.user_id = ?
        """,
        (annotation_id, user.id),
    ).fetchone()
    if existing is None:
        raise HTTPException(status_code=404, detail="Annotation not found.")

    new_color = payload.color if payload.color is not None else existing["color"]
    new_comment = (
        payload.comment.strip() if payload.comment is not None else existing["comment"]
    )

    if len(new_comment) > 2000:
        raise HTTPException(
            status_code=400,
            detail="Annotation comment must be 2000 characters or fewer.",
        )

    db.execute(
        "UPDATE annotations SET color = ?, comment = ? WHERE id = ?",
        (new_color, new_comment, annotation_id),
    )
    db.commit()

    updated = db.execute(
        """
        SELECT id, document_id, page_number, kind, color, rects_json,
               selected_text, comment, created_at
        FROM annotations
        WHERE id = ?
        """,
        (annotation_id,),
    ).fetchone()

    return {
        "message": "Annotation updated successfully.",
        "annotation": _row_to_annotation(updated),
    }


@router.delete("/api/annotations/{annotation_id}")
def delete_annotation(
    annotation_id: int,
    user: AuthenticatedUser = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    cursor = db.execute(
        """
        DELETE FROM annotations
        WHERE id = ?
          AND document_id IN (SELECT id FROM documents WHERE user_id = ?)
        """,
        (annotation_id, user.id),
    )
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Annotation not found.")
    db.commit()

    return {
        "message": "Annotation deleted successfully.",
        "id": annotation_id,
    }
