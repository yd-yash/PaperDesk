from typing import Optional

import anyio
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from app.services.auth import AuthenticatedUser, get_current_user
from app.services.latex_ocr import (
    convert_selected_text_to_latex,
    looks_like_prose_paragraph,
    recognize_image_to_latex,
)

router = APIRouter(prefix="/api/ocr", tags=["ocr"])

MAX_SNIP_BYTES = 10 * 1024 * 1024  # 10 MB


@router.post("/latex")
async def extract_latex(
    request: Request,
    image: Optional[UploadFile] = File(default=None),
    selected_text: Optional[str] = Form(default=None),
    mode: str = Form(default="auto"),
    user: AuthenticatedUser = Depends(get_current_user),
):
    """
    Extract LaTeX from a cropped PDF equation/region image and/or selected PDF text.
    Protected by per-user sliding-window rate limiting and bounded worker concurrency.
    """
    if mode not in ("auto", "ocr", "text"):
        raise HTTPException(status_code=400, detail="Invalid extraction mode.")

    settings = request.app.state.settings
    request.app.state.rate_limiter.check(
        f"ocr:{user.id}",
        max_requests=settings.ocr_rate_limit_per_min,
    )

    has_text = bool(selected_text and selected_text.strip())
    image_bytes: Optional[bytes] = None

    if image is not None:
        image_bytes = await image.read(MAX_SNIP_BYTES + 1)
        if len(image_bytes) > MAX_SNIP_BYTES:
            raise HTTPException(
                status_code=413,
                detail="Cropped image exceeds 10 MB limit.",
            )
        if len(image_bytes) == 0:
            image_bytes = None

    if image_bytes is None and not has_text:
        raise HTTPException(
            status_code=400,
            detail="Provide a cropped PDF image or selected text to convert to LaTeX.",
        )

    text_latex = convert_selected_text_to_latex(selected_text or "") if has_text else ""
    ocr_latex = ""
    elapsed_ms = 0.0

    if mode == "text":
        if not has_text:
            raise HTTPException(status_code=400, detail="No selected text provided.")
        return {
            "latex": text_latex,
            "ocr_latex": "",
            "text_latex": text_latex,
            "recommended_source": "text",
            "elapsed_ms": 0.0,
        }

    if image_bytes is not None:
        try:
            ocr_latex, elapsed_ms = await anyio.to_thread.run_sync(
                recognize_image_to_latex,
                image_bytes,
                limiter=request.app.state.ocr_limiter,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            if has_text and mode == "auto":
                return {
                    "latex": text_latex,
                    "ocr_latex": "",
                    "text_latex": text_latex,
                    "recommended_source": "text",
                    "elapsed_ms": 0.0,
                }
            raise HTTPException(
                status_code=500,
                detail="Failed to recognize mathematical formula from image.",
            ) from exc

    if mode == "ocr":
        if not ocr_latex and image_bytes is None:
            raise HTTPException(
                status_code=400,
                detail="Image crop is required for OCR mode.",
            )
        primary = ocr_latex
        recommended = "ocr"
    else:
        if image_bytes is not None and not looks_like_prose_paragraph(selected_text):
            primary = ocr_latex or text_latex
            recommended = "ocr" if ocr_latex else "text"
        else:
            primary = text_latex or ocr_latex
            recommended = "text" if text_latex else "ocr"

    return {
        "latex": primary,
        "ocr_latex": ocr_latex,
        "text_latex": text_latex,
        "recommended_source": recommended,
        "elapsed_ms": elapsed_ms,
    }
