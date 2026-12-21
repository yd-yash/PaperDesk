from collections.abc import AsyncIterator
import os
from pathlib import Path
from typing import Protocol

from fastapi import HTTPException, UploadFile
from fastapi.responses import FileResponse, RedirectResponse, Response

from app.config import Settings


class PdfStorageBackend(Protocol):
    async def save_upload(
        self,
        document_id: str,
        upload: UploadFile,
        max_bytes: int,
    ) -> tuple[str, int]:
        """Validate `%PDF-` header, enforce size limit, store PDF, return (storage_key, size_bytes)."""
        ...

    def delete_pdf(self, document_id: str, storage_key: str) -> None:
        """Delete stored PDF if present."""
        ...

    def serve_pdf(self, document_id: str, storage_key: str) -> Response:
        """Return FastAPI Response (FileResponse locally or presigned/streamed S3 response)."""
        ...


class LocalDiskPdfStorage:
    def __init__(self, storage_dir: Path):
        self.storage_dir = storage_dir.resolve()
        self.storage_dir.mkdir(parents=True, exist_ok=True)

    def _safe_path(self, document_id: str) -> Path:
        file_path = (self.storage_dir / f"{document_id}.pdf").resolve()
        if os.path.commonpath([str(self.storage_dir), str(file_path)]) != str(
            self.storage_dir
        ):
            raise HTTPException(status_code=400, detail="Invalid document storage path.")
        return file_path

    async def save_upload(
        self,
        document_id: str,
        upload: UploadFile,
        max_bytes: int,
    ) -> tuple[str, int]:
        self.storage_dir.mkdir(parents=True, exist_ok=True)
        target_path = self._safe_path(document_id)
        relative_key = os.path.join("storage", "pdfs", f"{document_id}.pdf")

        file_size = 0
        header_checked = False
        try:
            with open(target_path, "wb") as out_file:
                while True:
                    chunk = await upload.read(64 * 1024)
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
                    if file_size > max_bytes:
                        raise HTTPException(
                            status_code=413,
                            detail="PDF exceeds maximum allowed upload size.",
                        )
                    out_file.write(chunk)

            if file_size == 0 or not header_checked:
                raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
        except Exception:
            if target_path.exists():
                target_path.unlink()
            raise

        return relative_key, file_size

    def delete_pdf(self, document_id: str, _storage_key: str) -> None:
        target_path = self._safe_path(document_id)
        if target_path.is_file():
            target_path.unlink()

    def serve_pdf(self, document_id: str, _storage_key: str) -> Response:
        target_path = self._safe_path(document_id)
        if not target_path.is_file():
            raise HTTPException(status_code=404, detail="Document not found.")
        return FileResponse(
            path=str(target_path),
            media_type="application/pdf",
            content_disposition_type="inline",
        )


class S3CompatiblePdfStorage:
    """S3 / Cloudflare R2 object storage backend for multi-instance cloud deployments."""

    def __init__(self, settings: Settings):
        if not settings.s3_bucket:
            raise RuntimeError(
                "PAPERDESK_S3_BUCKET must be configured when PAPERDESK_STORAGE_BACKEND=s3."
            )
        try:
            import boto3
            from botocore.config import Config as BotoConfig
        except ImportError as exc:
            raise RuntimeError(
                "Install boto3 (`uv pip install boto3`) to use PAPERDESK_STORAGE_BACKEND=s3."
            ) from exc

        self.bucket = settings.s3_bucket
        self.prefix = settings.s3_prefix or "pdfs"
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url or None,
            region_name=settings.s3_region or "auto",
            aws_access_key_id=settings.s3_access_key_id or None,
            aws_secret_access_key=settings.s3_secret_access_key or None,
            config=BotoConfig(signature_version="s3v4"),
        )

    def _object_key(self, document_id: str) -> str:
        return f"{self.prefix}/{document_id}.pdf"

    async def save_upload(
        self,
        document_id: str,
        upload: UploadFile,
        max_bytes: int,
    ) -> tuple[str, int]:
        chunks: list[bytes] = []
        file_size = 0
        header_checked = False

        while True:
            chunk = await upload.read(64 * 1024)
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
            if file_size > max_bytes:
                raise HTTPException(
                    status_code=413,
                    detail="PDF exceeds maximum allowed upload size.",
                )
            chunks.append(chunk)

        if file_size == 0 or not header_checked:
            raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")

        key = self._object_key(document_id)
        self.client.put_object(
            Bucket=self.bucket,
            Key=key,
            Body=b"".join(chunks),
            ContentType="application/pdf",
        )
        return key, file_size

    def delete_pdf(self, document_id: str, storage_key: str) -> None:
        key = storage_key if storage_key.startswith(self.prefix) else self._object_key(document_id)
        self.client.delete_object(Bucket=self.bucket, Key=key)

    def serve_pdf(self, document_id: str, storage_key: str) -> Response:
        key = storage_key if storage_key.startswith(self.prefix) else self._object_key(document_id)
        presigned_url = self.client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.bucket,
                "Key": key,
                "ResponseContentType": "application/pdf",
                "ResponseContentDisposition": "inline",
            },
            ExpiresIn=3600,
        )
        return RedirectResponse(url=presigned_url, status_code=302)


def build_storage_backend(settings: Settings) -> PdfStorageBackend:
    if settings.storage_backend == "s3":
        return S3CompatiblePdfStorage(settings)
    return LocalDiskPdfStorage(settings.storage_dir)
