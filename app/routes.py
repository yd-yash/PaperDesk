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
        SELECT id, filename, file_size, uploaded_at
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
                "uploaded_at": document["uploaded_at"]
            }
            for document in documents
        ],
        "total": len(documents)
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
                (id, filename, storage_path, file_size, uploaded_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                document_id,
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
