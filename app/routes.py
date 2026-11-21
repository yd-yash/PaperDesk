import os
import uuid

from datetime import datetime, timezone

from flask import (
    Blueprint,
    render_template,
    request,
    jsonify,
    current_app,
    send_from_directory
)

from werkzeug.utils import secure_filename

from app.database import get_db

main = Blueprint("main", __name__)


@main.route("/")
def index():
    """
    Render the PaperDesk homepage.
    """
    return render_template("index.html")


@main.route("/api/documents", methods=["GET"])
def list_documents():
    """
    Retrieve all registered documents from SQLite.
    """

    db = get_db()

    documents = db.execute(
        """
        SELECT id, filename, display_name, file_size, uploaded_at
        FROM documents
        ORDER BY uploaded_at DESC
        """
    ).fetchall()

    return jsonify({
        "documents": [
            {
                "id": document["id"],
                "filename": document["filename"],
                "file_size": document["file_size"],
                "display_name": document["display_name"],
                "uploaded_at": document["uploaded_at"]
            }
            for document in documents
        ],
        "total": len(documents)
    }), 200

@main.route(
    "/api/documents/<uuid:document_id>/rename",
    methods=["PATCH"]
)
def rename_document(document_id):
    """Update a document's display name."""

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({"error": "Invalid request body."}), 400

    display_name = data.get("display_name")

    if not isinstance(display_name, str):
        return jsonify({"error": "A valid display name is required."}), 400

    display_name = display_name.strip()

    if not display_name:
        return jsonify({"error": "Display name cannot be empty."}), 400

    if len(display_name) > 255:
        return jsonify({"error": "Display name must be 255 characters or fewer."}), 400

    if "/" in display_name or "\\" in display_name:
        return jsonify({"error": "Display name cannot contain path separators."}), 400

    db = get_db()

    cursor = db.execute(
        """
        UPDATE documents
        SET display_name = ?
        WHERE id = ?
        """,
        (display_name, str(document_id))
    )

    if cursor.rowcount == 0:
        return jsonify({"error": "Document not found."}), 404

    db.commit()

    return jsonify({
        "message": "Document renamed successfully.",
        "document_id": str(document_id),
        "display_name": display_name
    }), 200


@main.route(
    "/api/documents/<uuid:document_id>",
    methods=["DELETE"]
)
def delete_document(document_id):
    """Delete a document, its PDF, and its associated notes."""

    db = get_db()

    document = db.execute(
        """
        SELECT id, storage_path
        FROM documents
        WHERE id = ?
        """,
        (str(document_id),)
    ).fetchone()

    if document is None:
        return jsonify({"error": "Document not found."}), 404

    project_directory = os.path.abspath(
        os.path.join(current_app.root_path, "..")
    )

    storage_directory = os.path.abspath(
        os.path.join(project_directory, "storage", "pdfs")
    )

    file_path = os.path.abspath(
        os.path.join(project_directory, document["storage_path"])
    )

    if os.path.commonpath([storage_directory, file_path]) != storage_directory:
        return jsonify({"error": "Invalid document storage path."}), 500

    if not os.path.isfile(file_path):
        return jsonify({"error": "PDF file is missing from storage."}), 404

    try:
        # Remove the physical file first.
        os.remove(file_path)

        # Then delete the database record.
        # ON DELETE CASCADE removes the associated notes.
        db.execute(
            "DELETE FROM documents WHERE id = ?",
            (str(document_id),)
        )

        db.commit()

    except Exception:
        db.rollback()
        current_app.logger.exception(
            "Document deletion failed: %s",
            document_id
        )

        return jsonify({"error": "Unable to delete document."}), 500

    return jsonify({
        "message": "Document deleted successfully.",
        "document_id": str(document_id)
    }), 200


@main.route("/api/documents", methods=["POST"])
def upload_document():
    """
    Upload a PDF and register its metadata in SQLite.
    """

    if "pdf" not in request.files:
        return jsonify({"error": "No PDF file provided."}), 400

    file = request.files["pdf"]

    if not file.filename:
        return jsonify({"error": "No file selected."}), 400

    filename = secure_filename(file.filename)

    if not filename.lower().endswith(".pdf"):
        return jsonify({"error": "Only PDF files are allowed."}), 400

    document_id = str(uuid.uuid4())

    storage_directory = os.path.abspath(
        os.path.join(
            current_app.root_path,
            "..",
            "storage",
            "pdfs"
        )
    )

    os.makedirs(storage_directory, exist_ok=True)

    storage_filename = f"{document_id}.pdf"
    storage_path = os.path.join(
        storage_directory,
        storage_filename
    )

    relative_storage_path = os.path.join(
        "storage",
        "pdfs",
        storage_filename
    )

    try:
        # Save the actual PDF.
        file.save(storage_path)

        file_size = os.path.getsize(storage_path)

        # Register the document in SQLite.
        db = get_db()

        db.execute(
            """
            INSERT INTO documents
                (id, filename, display_name, storage_path,
                 file_size, uploaded_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                document_id,
                filename,
                filename,
                relative_storage_path,
                file_size,
                datetime.now(timezone.utc).isoformat()
            )
        )

        db.commit()

    except Exception:
        # Avoid leaving an unregistered PDF behind.
        if os.path.exists(storage_path):
            os.remove(storage_path)

        current_app.logger.exception("PDF upload failed")

        return jsonify({
            "error": "Unable to save PDF."
        }), 500

    return jsonify({
        "message": "PDF uploaded and registered successfully.",
        "document_id": document_id,
        "filename": filename,
        "file_size": file_size
    }), 201


@main.route("/api/documents/<uuid:document_id>/file", methods=["GET"])
def get_document_file(document_id):
    """
    Retrieve a previously uploaded PDF.
    """

    storage_directory = os.path.abspath(
        os.path.join(
            current_app.root_path,
            "..",
            "storage",
            "pdfs"
        )
    )

    filename = f"{document_id}.pdf"

    file_path = os.path.join(storage_directory, filename)

    if not os.path.isfile(file_path):
        return jsonify({
            "error": "Document not found."
        }), 404

    return send_from_directory(
        storage_directory,
        filename,
        mimetype="application/pdf",
        as_attachment=False
    )

@main.route(
    "/api/documents/<uuid:document_id>/notes",
    methods=["GET"]
)
def get_document_notes(document_id):
    """
    Retrieve notes associated with a document.
    """

    db = get_db()

    # Check whether the document exists.
    document = db.execute(
        "SELECT id FROM documents WHERE id = ?",
        (str(document_id),)
    ).fetchone()

    if document is None:
        return jsonify({"error": "Document not found."}), 404

    # Retrieve its notes.
    notes = db.execute(
        """
        SELECT content, updated_at
        FROM notes
        WHERE document_id = ?
        """,
        (str(document_id),)
    ).fetchone()

    if notes is None:
        return jsonify({
            "document_id": str(document_id),
            "content": "",
            "updated_at": None
        }), 200

    return jsonify({
        "document_id": str(document_id),
        "content": notes["content"],
        "updated_at": notes["updated_at"]
    }), 200


@main.route(
    "/api/documents/<uuid:document_id>/notes",
    methods=["PUT"]
)
def save_document_notes(document_id):
    """
    Save or update notes associated with a document.
    """

    db = get_db()

    # Check whether the document exists.
    document = db.execute(
        "SELECT id FROM documents WHERE id = ?",
        (str(document_id),)
    ).fetchone()

    if document is None:
        return jsonify({"error": "Document not found."}), 404

    data = request.get_json(silent=True)

    if not isinstance(data, dict) or not isinstance(
        data.get("content"), str
    ):
        return jsonify({
            "error": "A valid notes content string is required."
        }), 400

    content = data["content"]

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
        (str(document_id), content, updated_at)
    )

    db.commit()

    return jsonify({
        "message": "Notes saved successfully.",
        "document_id": str(document_id),
        "updated_at": updated_at
    }), 200


# =========================================
# PDF Bookmarks
# =========================================

@main.route(
    "/api/documents/<uuid:document_id>/bookmarks",
    methods=["GET"]
)
def list_bookmarks(document_id):
    """Retrieve all bookmarks belonging to a document."""

    db = get_db()

    document = db.execute(
        "SELECT id FROM documents WHERE id = ?",
        (str(document_id),)
    ).fetchone()

    if document is None:
        return jsonify({"error": "Document not found."}), 404

    bookmarks = db.execute(
        """
        SELECT id, document_id, page_number, label, created_at
        FROM bookmarks
        WHERE document_id = ?
        ORDER BY page_number ASC
        """,
        (str(document_id),)
    ).fetchall()

    return jsonify({
        "bookmarks": [
            {
                "id": bookmark["id"],
                "document_id": bookmark["document_id"],
                "page_number": bookmark["page_number"],
                "label": bookmark["label"],
                "created_at": bookmark["created_at"]
            }
            for bookmark in bookmarks
        ],
        "total": len(bookmarks)
    }), 200


@main.route(
    "/api/documents/<uuid:document_id>/bookmarks",
    methods=["POST"]
)
def create_bookmark(document_id):
    """Create a bookmark for a page in a document."""

    db = get_db()

    document = db.execute(
        "SELECT id FROM documents WHERE id = ?",
        (str(document_id),)
    ).fetchone()

    if document is None:
        return jsonify({"error": "Document not found."}), 404

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({"error": "Invalid request body."}), 400

    page_number = data.get("page_number")
    label = data.get("label")

    # bool is a subclass of int in Python, so reject it explicitly.
    if (
        not isinstance(page_number, int)
        or isinstance(page_number, bool)
        or page_number < 1
    ):
        return jsonify({"error": "A valid page number is required."}), 400

    if not isinstance(label, str):
        return jsonify({"error": "A bookmark label is required."}), 400

    label = label.strip()

    if not label:
        return jsonify({"error": "Bookmark label cannot be empty."}), 400

    if len(label) > 120:
        return jsonify({
            "error": "Bookmark label must be 120 characters or fewer."
        }), 400

    created_at = datetime.now(timezone.utc).isoformat()

    try:
        cursor = db.execute(
            """
            INSERT INTO bookmarks
                (document_id, page_number, label, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (str(document_id), page_number, label, created_at)
        )

        db.commit()

    except Exception as error:
        db.rollback()

        # The UNIQUE constraint prevents duplicate page bookmarks.
        if "UNIQUE constraint failed" in str(error):
            return jsonify({
                "error": "This page is already bookmarked."
            }), 409

        current_app.logger.exception("Bookmark creation failed")

        return jsonify({
            "error": "Unable to create bookmark."
        }), 500

    return jsonify({
        "message": "Bookmark created successfully.",
        "bookmark": {
            "id": cursor.lastrowid,
            "document_id": str(document_id),
            "page_number": page_number,
            "label": label,
            "created_at": created_at
        }
    }), 201


@main.route(
    "/api/bookmarks/<int:bookmark_id>",
    methods=["PATCH"]
)
def rename_bookmark(bookmark_id):
    """Rename an existing bookmark."""

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({"error": "Invalid request body."}), 400

    label = data.get("label")

    if not isinstance(label, str):
        return jsonify({"error": "A valid label is required."}), 400

    label = label.strip()

    if not label:
        return jsonify({"error": "Bookmark label cannot be empty."}), 400

    if len(label) > 120:
        return jsonify({
            "error": "Bookmark label must be 120 characters or fewer."
        }), 400

    db = get_db()

    cursor = db.execute(
        """
        UPDATE bookmarks
        SET label = ?
        WHERE id = ?
        """,
        (label, bookmark_id)
    )

    if cursor.rowcount == 0:
        return jsonify({"error": "Bookmark not found."}), 404

    db.commit()

    return jsonify({
        "message": "Bookmark renamed successfully.",
        "id": bookmark_id,
        "label": label
    }), 200


@main.route(
    "/api/bookmarks/<int:bookmark_id>",
    methods=["DELETE"]
)
def delete_bookmark(bookmark_id):
    """Delete an individual bookmark."""

    db = get_db()

    cursor = db.execute(
        "DELETE FROM bookmarks WHERE id = ?",
        (bookmark_id,)
    )

    if cursor.rowcount == 0:
        return jsonify({"error": "Bookmark not found."}), 404

    db.commit()

    return jsonify({
        "message": "Bookmark deleted successfully.",
        "id": bookmark_id
    }), 200

