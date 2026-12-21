# PaperDesk Deployment Guide

PaperDesk runs in two modes from the exact same codebase:

1. **Local / Self-Hosted Single-User Mode (`PAPERDESK_AUTH_MODE=local`)**: Zero login screen, zero cloud dependencies, local disk storage + SQLite.
2. **Public Multi-User Web Mode (`PAPERDESK_AUTH_MODE=multi_user`)**: Account registration & sign-in (`HttpOnly` sessions), strict per-user document isolation, per-user storage quotas, rate limiting, and optional S3 / Cloudflare R2 object storage.

---

## Option 1: Self-Hosting with Docker Compose (1 Command)

```bash
cp .env.example .env
docker compose up -d --build
```

PaperDesk will be available at `http://localhost:8000` with persistent volumes (`paperdesk_instance` and `paperdesk_storage`) and pre-cached Typst + ONNX Math OCR models.

---

## Option 2: Public Multi-User Web Deployment (Fly.io / Render / Railway / VPS)

For public internet hosting behind HTTPS, set these environment variables (or configure `.env` on your VPS behind Caddy / Nginx):

```env
PAPERDESK_AUTH_MODE=multi_user
PAPERDESK_COOKIE_SECURE=true
PAPERDESK_MAX_UPLOAD_BYTES=52428800           # 50 MB max per PDF
PAPERDESK_USER_STORAGE_QUOTA_BYTES=262144000  # 250 MB per user account
PAPERDESK_OCR_MAX_CONCURRENCY=2
PAPERDESK_OCR_RATE_LIMIT_PER_MIN=20
```

### Connecting Cloudflare R2 (or AWS S3) for PDF Storage

Using **Cloudflare R2** avoids losing uploaded PDFs across container redeploys and charges **\$0 egress bandwidth** when users reload textbooks:

1. Create a bucket in Cloudflare R2 (e.g., `paperdesk-pdfs`) and generate an R2 S3 API token with Object Read & Write permissions.
2. Add these variables to your deployment environment:

```env
PAPERDESK_STORAGE_BACKEND=s3
PAPERDESK_S3_BUCKET=paperdesk-pdfs
PAPERDESK_S3_ENDPOINT_URL=https://<YOUR_ACCOUNT_ID>.r2.cloudflarestorage.com
PAPERDESK_S3_REGION=auto
PAPERDESK_S3_ACCESS_KEY_ID=<YOUR_R2_ACCESS_KEY_ID>
PAPERDESK_S3_SECRET_ACCESS_KEY=<YOUR_R2_SECRET_ACCESS_KEY>
```

3. Persist `/app/instance` on a mounted persistent volume (e.g., Fly Volume, Railway Volume, or Render Disk) so `paperdesk.db` persists across container updates.
