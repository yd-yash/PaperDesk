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
    assert empty_resp.status_code == 200
    assert empty_resp.json()["total"] == 0


def test_annotations_crud_citation_pdf_export_and_cascade(client: TestClient):
    doc_id = _upload_sample_pdf(client, "functional_analysis.pdf")

    # Create a text highlight
    create_text = client.post(
        f"/api/documents/{doc_id}/annotations",
        json={
            "page_number": 3,
            "kind": "text",
            "color": "yellow",
            "rects": [
                {"x": 0.12, "y": 0.25, "w": 0.65, "h": 0.028},
                {"x": 0.12, "y": 0.285, "w": 0.42, "h": 0.028},
            ],
            "selected_text": "Every Hilbert space is reflexive.",
        },
    )
    assert create_text.status_code == 201, create_text.text
    annot_id = create_text.json()["annotation"]["id"]

    # Create an area / equation box highlight
    create_area = client.post(
        f"/api/documents/{doc_id}/annotations",
        json={
            "page_number": 2,
            "kind": "area",
            "color": "blue",
            "rects": [{"x": 0.2, "y": 0.4, "w": 0.5, "h": 0.14}],
            "comment": "Parseval identity box",
        },
    )
    assert create_area.status_code == 201, create_area.text
    area_id = create_area.json()["annotation"]["id"]

    # Reject out-of-range normalized rects
    bad_rect = client.post(
        f"/api/documents/{doc_id}/annotations",
        json={
            "page_number": 1,
            "kind": "text",
            "color": "green",
            "rects": [{"x": 1.5, "y": 0.1, "w": 0.2, "h": 0.1}],
        },
    )
    assert bad_rect.status_code == 400

    # List annotations (sorted by page_number ASC)
    listed = client.get(f"/api/documents/{doc_id}/annotations")
    assert listed.status_code == 200
    assert listed.json()["total"] == 2
    assert listed.json()["annotations"][0]["id"] == area_id
    assert listed.json()["annotations"][1]["id"] == annot_id

    # Update color and comment
    patched = client.patch(
        f"/api/annotations/{annot_id}",
        json={"color": "pink", "comment": "Riesz Representation consequence"},
    )
    assert patched.status_code == 200
    assert patched.json()["annotation"]["color"] == "pink"
    assert patched.json()["annotation"]["comment"] == "Riesz Representation consequence"

    # Export notes containing bi-directional #annot-N and #page-N links via Typst
    notes_with_citations = (
        "# Hilbert Space Notes\n\n"
        f"> Every Hilbert space is reflexive. ([p. 3](#annot-{annot_id}))\n\n"
        f"See also [Equation Box, p. 2](#annot-{area_id}) and [Overview](#page-1).\n"
    )
    export_resp = client.post(
        f"/api/documents/{doc_id}/notes/export/pdf",
        json={"title": "Functional Analysis", "content": notes_with_citations},
    )
    assert export_resp.status_code == 200
    assert export_resp.content.startswith(b"%PDF-")

    # Delete single annotation
    del_one = client.delete(f"/api/annotations/{area_id}")
    assert del_one.status_code == 200

    # Undo deletion with exact restore_id so (#annot-ID) links never break
    restored = client.post(
        f"/api/documents/{doc_id}/annotations",
        json={
            "page_number": 2,
            "kind": "area",
            "color": "blue",
            "rects": [{"x": 0.2, "y": 0.4, "w": 0.5, "h": 0.14}],
            "comment": "Parseval identity box",
            "restore_id": area_id,
        },
    )
    assert restored.status_code == 201
    assert restored.json()["annotation"]["id"] == area_id

    remaining = client.get(f"/api/documents/{doc_id}/annotations")
    assert remaining.json()["total"] == 2


def test_latex_ocr_and_unicode_math_extraction(client: TestClient):
    import io
    from PIL import Image, ImageDraw

    # 1. Text + Unicode math symbol extraction
    text_resp = client.post(
        "/api/ocr/latex",
        data={
            "selected_text": "∀ ε > 0, ∃ δ > 0 : x ∈ ℝ² ⇒ f(x) ≤ ∞",
            "mode": "text",
        },
    )
    assert text_resp.status_code == 200, text_resp.text
    body = text_resp.json()
    assert "\\forall" in body["latex"]
    assert "\\mathbb{R}" in body["latex"]
    assert "^{2}" in body["latex"]
    assert "\\implies" in body["latex"]

    # 2. Image snip ONNX Math OCR extraction
    img = Image.new("RGB", (240, 72), "white")
    draw = ImageDraw.Draw(img)
    draw.text((30, 26), "a + b = c", fill="black")
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    ocr_resp = client.post(
        "/api/ocr/latex",
        files={"image": ("snip.png", buf.getvalue(), "image/png")},
        data={"mode": "ocr"},
    )
    assert ocr_resp.status_code == 200, ocr_resp.text
    ocr_body = ocr_resp.json()
    assert isinstance(ocr_body["latex"], str) and len(ocr_body["latex"]) > 0
    assert ocr_body["elapsed_ms"] > 0


def test_multi_user_auth_isolation_quotas_and_rate_limits(tmp_path: Path):
    settings = Settings(
        database_path=tmp_path / "multi_user.db",
        storage_dir=tmp_path / "multi_pdfs",
        frontend_dist_dir=tmp_path / "dist",
        auth_mode="multi_user",
        max_upload_bytes=1024 * 1024,
        # Allow exactly 1 minimal PDF (~260 bytes), block a second upload
        user_storage_quota_bytes=450,
        ocr_rate_limit_per_min=2,
    )
    app = create_app(settings=settings)

    with TestClient(app) as alice, TestClient(app) as bob:
        # 1. Unauthenticated requests are rejected in multi_user mode
        me_anon = alice.get("/api/auth/me")
        assert me_anon.status_code == 200
        assert me_anon.json()["authenticated"] is False
        assert alice.get("/api/documents").status_code == 401

        # 2. Register Alice
        reg_alice = alice.post(
            "/api/auth/register",
            json={
                "email": "alice@math.edu",
                "display_name": "Alice Noether",
                "password": "ring-theory-password",
            },
        )
        assert reg_alice.status_code == 201, reg_alice.text

        # Duplicate registration returns 409
        dup_alice = bob.post(
            "/api/auth/register",
            json={
                "email": "ALICE@math.edu",
                "display_name": "Duplicate",
                "password": "ring-theory-password",
            },
        )
        assert dup_alice.status_code == 409

        # 3. Alice uploads a PDF, saves notes, and adds a highlight
        alice_doc_id = _upload_sample_pdf(alice, "commutative_algebra.pdf")
        assert (
            alice.put(
                f"/api/documents/{alice_doc_id}/notes",
                json={"content": "Private Noetherian ring proof"},
            ).status_code
            == 200
        )
        annot_resp = alice.post(
            f"/api/documents/{alice_doc_id}/annotations",
            json={
                "page_number": 1,
                "kind": "text",
                "color": "yellow",
                "rects": [{"x": 0.1, "y": 0.1, "w": 0.3, "h": 0.05}],
                "selected_text": "Ideal",
            },
        )
        assert annot_resp.status_code == 201
        alice_annot_id = annot_resp.json()["annotation"]["id"]

        # 4. Storage quota blocks Alice's second PDF upload (450 byte cap)
        over_quota = alice.post(
            "/api/documents",
            files={"pdf": ("second.pdf", MINIMAL_PDF, "application/pdf")},
        )
        assert over_quota.status_code == 413

        # 5. Register Bob in a separate session — strict tenant isolation!
        reg_bob = bob.post(
            "/api/auth/register",
            json={
                "email": "bob@math.edu",
                "display_name": "Bob Hilbert",
                "password": "hilbert-space-password",
            },
        )
        assert reg_bob.status_code == 201

        assert bob.get("/api/documents").json()["total"] == 0
        assert bob.get(f"/api/documents/{alice_doc_id}/file").status_code == 404
        assert bob.get(f"/api/documents/{alice_doc_id}/notes").status_code == 404
        assert bob.get(f"/api/documents/{alice_doc_id}/annotations").status_code == 404
        assert (
            bob.patch(
                f"/api/documents/{alice_doc_id}/rename",
                json={"display_name": "Stolen"},
            ).status_code
            == 404
        )
        assert bob.delete(f"/api/annotations/{alice_annot_id}").status_code == 404
        assert bob.delete(f"/api/documents/{alice_doc_id}").status_code == 404

        # 6. Sliding-window OCR rate limit per user (limit = 2/min)
        for _ in range(2):
            ok_ocr = bob.post(
                "/api/ocr/latex",
                data={"selected_text": "x ∈ ℝ", "mode": "text"},
            )
            assert ok_ocr.status_code == 200
        limited_ocr = bob.post(
            "/api/ocr/latex",
            data={"selected_text": "x ∈ ℝ", "mode": "text"},
        )
        assert limited_ocr.status_code == 429

        # 7. Logout invalidates Alice's session; logging back in restores access
        assert alice.post("/api/auth/logout").status_code == 200
        assert alice.get("/api/documents").status_code == 401

        bad_login = alice.post(
            "/api/auth/login",
            json={"email": "alice@math.edu", "password": "wrong-password"},
        )
        assert bad_login.status_code == 401

        good_login = alice.post(
            "/api/auth/login",
            json={"email": "alice@math.edu", "password": "ring-theory-password"},
        )
        assert good_login.status_code == 200
        assert alice.get("/api/documents").json()["total"] == 1



