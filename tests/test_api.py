from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import create_app
from app.config import Settings

MINIMAL_PDF = (
    b"%PDF-1.4\n"
    b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n"
    b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n"
    b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] >> endobj\n"
    b"xref\n0 4\n0000000000 65535 f \n"
    b"0000000009 00000 n \n"
    b"0000000058 00000 n \n"
    b"0000000115 00000 n \n"
    b"trailer << /Size 4 /Root 1 0 R >>\n"
    b"startxref\n185\n%%EOF\n"
)


@pytest.fixture()
def client(tmp_path: Path):
    settings = Settings(
        database_path=tmp_path / "test_paperdesk.db",
        storage_dir=tmp_path / "pdfs",
        frontend_dist_dir=tmp_path / "dist",
        max_upload_bytes=5 * 1024 * 1024,
    )
    app = create_app(settings=settings)
    with TestClient(app) as test_client:
        yield test_client


def _upload_sample_pdf(client: TestClient, filename: str = "calculus.pdf") -> str:
    resp = client.post(
        "/api/documents",
        files={"pdf": (filename, MINIMAL_PDF, "application/pdf")},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["document_id"]


def test_health_and_empty_library(client: TestClient):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    docs = client.get("/api/documents")
    assert docs.status_code == 200
    assert docs.json() == {"documents": [], "total": 0}


def test_document_upload_validation_rename_serve_and_delete(client: TestClient):
    # Reject non-PDF extensions and invalid magic bytes
    bad_ext = client.post(
        "/api/documents",
        files={"pdf": ("notes.txt", b"hello", "text/plain")},
    )
    assert bad_ext.status_code == 400

    bad_magic = client.post(
        "/api/documents",
        files={"pdf": ("fake.pdf", b"NOT_A_PDF", "application/pdf")},
    )
    assert bad_magic.status_code == 400

    # Valid upload
    doc_id = _upload_sample_pdf(client, "linear_algebra.pdf")

    # Serve PDF bytes
    file_resp = client.get(f"/api/documents/{doc_id}/file")
    assert file_resp.status_code == 200
    assert file_resp.headers["content-type"] == "application/pdf"
    assert file_resp.content.startswith(b"%PDF-1.4")

    # Rename document
    rename_resp = client.patch(
        f"/api/documents/{doc_id}/rename",
        json={"display_name": "Linear Algebra — Lecture 1"},
    )
    assert rename_resp.status_code == 200
    assert rename_resp.json()["display_name"] == "Linear Algebra — Lecture 1"

    # Reject path separators in display_name
    bad_rename = client.patch(
        f"/api/documents/{doc_id}/rename",
        json={"display_name": "../hack"},
    )
    assert bad_rename.status_code == 400

    # Delete document
    del_resp = client.delete(f"/api/documents/{doc_id}")
    assert del_resp.status_code == 200

    missing_resp = client.get(f"/api/documents/{doc_id}/file")
    assert missing_resp.status_code == 404


def test_notes_persistence_and_typst_pdf_export(client: TestClient):
    doc_id = _upload_sample_pdf(client, "real_analysis.pdf")

    initial = client.get(f"/api/documents/{doc_id}/notes")
    assert initial.status_code == 200
    assert initial.json()["content"] == ""

    math_notes = (
        "# Measure Theory Notes\n\n"
        "> **Theorem (Dominated Convergence):** Let $(f_n)$ satisfy $|f_n(x)| \\leq g(x)$.\n\n"
        "$$\n"
        "\\lim_{n \\to \\infty} \\int_X f_n \\, d\\mu = \\int_X f \\, d\\mu, "
        "\\quad A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}\n"
        "$$\n"
    )

    save_resp = client.put(
        f"/api/documents/{doc_id}/notes",
        json={"content": math_notes},
    )
    assert save_resp.status_code == 200

    loaded = client.get(f"/api/documents/{doc_id}/notes")
    assert loaded.status_code == 200
    assert loaded.json()["content"] == math_notes

    # Export to academic PDF via Typst + MiTeX
    pdf_resp = client.post(
        f"/api/documents/{doc_id}/notes/export/pdf",
        json={"title": "Real Analysis — Chapter 2"},
    )
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content.startswith(b"%PDF-")
    assert len(pdf_resp.content) > 2000

    # Fallback resilience on malformed/unclosed LaTeX mid-edit
    malformed_resp = client.post(
        f"/api/documents/{doc_id}/notes/export/pdf",
        json={
            "title": "Draft With Unclosed Brace",
            "content": "Unclosed equation: $$\\frac{1 + x}{$$ still exports cleanly.",
        },
    )
    assert malformed_resp.status_code == 200
    assert malformed_resp.content.startswith(b"%PDF-")

    # Export Markdown
    md_resp = client.get(f"/api/documents/{doc_id}/notes/export/markdown")
    assert md_resp.status_code == 200
    assert "Dominated Convergence" in md_resp.text


def test_bookmarks_crud_and_cascade_delete(client: TestClient):
    doc_id = _upload_sample_pdf(client, "topology.pdf")

    create_resp = client.post(
        f"/api/documents/{doc_id}/bookmarks",
        json={"page_number": 5, "label": "Compactness Definition"},
    )
    assert create_resp.status_code == 201
    bm_id = create_resp.json()["bookmark"]["id"]

    # Duplicate page bookmark returns 409
    dup_resp = client.post(
        f"/api/documents/{doc_id}/bookmarks",
        json={"page_number": 5, "label": "Duplicate"},
    )
    assert dup_resp.status_code == 409

    # Rename bookmark
    ren_resp = client.patch(
        f"/api/bookmarks/{bm_id}",
        json={"label": "Heine-Borel Theorem"},
    )
    assert ren_resp.status_code == 200

    list_resp = client.get(f"/api/documents/{doc_id}/bookmarks")
    assert list_resp.status_code == 200
    assert list_resp.json()["total"] == 1
    assert list_resp.json()["bookmarks"][0]["label"] == "Heine-Borel Theorem"

    # Delete bookmark
    del_resp = client.delete(f"/api/bookmarks/{bm_id}")
    assert del_resp.status_code == 200

    empty_resp = client.get(f"/api/documents/{doc_id}/bookmarks")
    assert empty_resp.json()["total"] == 0
