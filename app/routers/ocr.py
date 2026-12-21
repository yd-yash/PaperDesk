from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.services.latex_ocr import (
    convert_selected_text_to_latex,
    looks_like_prose_paragraph,
    recognize_image_to_latex,
)

router = APIRouter(prefix="/api/ocr", tags=["ocr"])

MAX_SNIP_BYTES = 10 * 1024 * 1024  # 10 MB


@router.post("/latex")
async def extract_latex(
    image: Optional[UploadFile] = File(default=None),
    selected_text: Optional[str] = Form(default=None),
    mode: str = Form(default="auto"),
):
    """
    Extract LaTeX from a cropped PDF equation/region image and/or selected PDF text.
    - `mode="ocr"`: Force ONNX Vision-Transformer Math OCR on `image`.
    - `mode="text"`: Convert `selected_text` Unicode math symbols into LaTeX.
    - `mode="auto"`: Uses ONNX Math OCR for equation crops, and also returns
      `text_latex` when `selected_text` is supplied so users can toggle between
      formula OCR and prose+math text conversion.
    """
    if mode not in ("auto", "ocr", "text"):
        raise HTTPException(status_code=400, detail="Invalid extraction mode.")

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
            ocr_latex, elapsed_ms = recognize_image_to_latex(image_bytes)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            if has_text and mode == "auto":
                # Gracefully fall back to text conversion if image decode failed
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
        # Auto mode: prefer formula OCR unless selection is clearly a long prose paragraph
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
