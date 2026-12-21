import io
import json
from pathlib import Path
import re
import threading
import time
from typing import Optional

from PIL import Image, ImageChops, ImageOps

# Polyfill Image.BILINEAR removed in Pillow 10+ for third-party rapid_latex_ocr compatibility
if not hasattr(Image, "BILINEAR"):
    Image.BILINEAR = Image.Resampling.BILINEAR  # type: ignore[attr-defined]

_ocr_lock = threading.Lock()
_ocr_engine = None

UNICODE_TO_LATEX_MAP: dict[str, str] = {
    "∀": r"\forall ",
    "∃": r"\exists ",
    "∄": r"\nexists ",
    "∈": r"\in ",
    "∉": r"\notin ",
    "∋": r"\ni ",
    "⊂": r"\subset ",
    "⊃": r"\supset ",
    "⊆": r"\subseteq ",
    "⊇": r"\supseteq ",
    "∪": r"\cup ",
    "∩": r"\cap ",
    "∅": r"\emptyset ",
    "∞": r"\infty ",
    "∂": r"\partial ",
    "∇": r"\nabla ",
    "√": r"\sqrt{}",
    "∑": r"\sum ",
    "∏": r"\prod ",
    "∫": r"\int ",
    "∮": r"\oint ",
    "±": r"\pm ",
    "∓": r"\mp ",
    "×": r"\times ",
    "÷": r"\div ",
    "·": r"\cdot ",
    "∘": r"\circ ",
    "⊗": r"\otimes ",
    "⊕": r"\oplus ",
    "≤": r"\leq ",
    "≥": r"\geq ",
    "≠": r"\neq ",
    "≈": r"\approx ",
    "≡": r"\equiv ",
    "∼": r"\sim ",
    "∝": r"\propto ",
    "→": r"\to ",
    "←": r"\leftarrow ",
    "↔": r"\leftrightarrow ",
    "⇒": r"\implies ",
    "⇐": r"\Leftarrow ",
    "⇔": r"\iff ",
    "↦": r"\mapsto ",
    "ℝ": r"\mathbb{R}",
    "ℕ": r"\mathbb{N}",
    "ℤ": r"\mathbb{Z}",
    "ℚ": r"\mathbb{Q}",
    "ℂ": r"\mathbb{C}",
    "𝔼": r"\mathbb{E}",
    "ℙ": r"\mathbb{P}",
    "α": r"\alpha ",
    "β": r"\beta ",
    "γ": r"\gamma ",
    "δ": r"\delta ",
    "ε": r"\varepsilon ",
    "ϵ": r"\epsilon ",
    "ζ": r"\zeta ",
    "η": r"\eta ",
    "θ": r"\theta ",
    "ϑ": r"\vartheta ",
    "ι": r"\iota ",
    "κ": r"\kappa ",
    "λ": r"\lambda ",
    "μ": r"\mu ",
    "ν": r"\nu ",
    "ξ": r"\xi ",
    "π": r"\pi ",
    "ρ": r"\rho ",
    "σ": r"\sigma ",
    "τ": r"\tau ",
    "υ": r"\upsilon ",
    "φ": r"\varphi ",
    "ϕ": r"\phi ",
    "χ": r"\chi ",
    "ψ": r"\psi ",
    "ω": r"\omega ",
    "Γ": r"\Gamma ",
    "Δ": r"\Delta ",
    "Θ": r"\Theta ",
    "Λ": r"\Lambda ",
    "Ξ": r"\Xi ",
    "Π": r"\Pi ",
    "Σ": r"\Sigma ",
    "Φ": r"\Phi ",
    "Ψ": r"\Ψ ",
    "Ω": r"\Omega ",
    "⟨": r"\langle ",
    "⟩": r"\rangle ",
    "‖": r"\|",
}

SUPERSCRIPT_DIGITS = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ", "0123456789+-ni")
SUBSCRIPT_DIGITS = str.maketrans("₀₁₂₃₄₅₆₇₈₉₊₋ᵢⱼₖₙ", "0123456789+-ijkn")


class _PureJsonBpeTokenizer:
    """Version-independent pure-Python decoder for LaTeX-OCR's 1,175-token BPE tokenizer.json."""

    def __init__(self, json_path: Path | str):
        with open(json_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        self.id_to_token: dict[int, str] = {
            int(idx): tok for tok, idx in data.get("model", {}).get("vocab", {}).items()
        }
        for item in data.get("added_tokens", []):
            self.id_to_token[int(item["id"])] = item["content"]

    def token2str(self, tokens) -> list[str]:
        rows = tokens[None, :] if len(tokens.shape) == 1 else tokens
        decoded: list[str] = []
        for row in rows:
            pieces = [self.id_to_token.get(int(tid), "") for tid in row.tolist()]
            joined = (
                "".join(pieces)
                .replace("Ġ", " ")
                .replace("[EOS]", "")
                .replace("[BOS]", "")
                .replace("[PAD]", "")
                .strip()
            )
            decoded.append(joined)
        return decoded


def _get_ocr_engine():
    global _ocr_engine
    if _ocr_engine is None:
        from rapid_latex_ocr import LaTeXOCR

        engine = LaTeXOCR()
        engine.tokenizer = _PureJsonBpeTokenizer(engine.tokenizer_json)
        _ocr_engine = engine
    return _ocr_engine


def preprocess_formula_image(image_bytes: bytes) -> bytes:
    """
    Normalize a cropped PDF equation image onto a clean white background,
    auto-trim extra whitespace, upscale tiny crops, and add uniform white padding.
    """
    with Image.open(io.BytesIO(image_bytes)) as raw_img:
        if raw_img.width < 4 or raw_img.height < 4:
            raise ValueError("Cropped region is too small to recognize.")

        # Composite RGBA onto pure white so transparent areas don't turn black
        if raw_img.mode in ("RGBA", "LA") or (
            raw_img.mode == "P" and "transparency" in raw_img.info
        ):
            rgba = raw_img.convert("RGBA")
            white_bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            img = Image.alpha_composite(white_bg, rgba).convert("RGB")
        else:
            img = raw_img.convert("RGB")

        # Trim near-white outer margins
        bg = Image.new("RGB", img.size, (255, 255, 255))
        diff = ImageChops.difference(img, bg)
        bbox = diff.getbbox()
        if bbox:
            img = img.crop(bbox)

        # Upscale small inline crops so ViT patches capture fine subscripts
        if img.height < 52:
            factor = min(3.0, 64.0 / max(1, img.height))
            new_w = max(16, int(round(img.width * factor)))
            new_h = max(16, int(round(img.height * factor)))
            img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

        # Add clean white border around the equation, then fit within LaTeX-OCR ViT max dims (672x192)
        padded = ImageOps.expand(img, border=14, fill=(255, 255, 255))
        if padded.width > 672 or padded.height > 192:
            padded.thumbnail((672, 192), Image.Resampling.LANCZOS)

        out = io.BytesIO()
        padded.save(out, format="PNG")
        return out.getvalue()


def recognize_image_to_latex(image_bytes: bytes) -> tuple[str, float]:
    """Run ONNX RapidLaTeXOCR on an equation image crop and return (latex, elapsed_ms)."""
    prepared_png = preprocess_formula_image(image_bytes)
    t0 = time.perf_counter()
    with _ocr_lock:
        engine = _get_ocr_engine()
        result, _ = engine(prepared_png)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    cleaned = (result or "").strip()
    return cleaned, elapsed_ms


def convert_selected_text_to_latex(raw_text: str) -> str:
    """
    Convert PDF-selected prose + Unicode mathematical symbols into clean
    Markdown + inline LaTeX ($...$) or pure LaTeX tokens.
    """
    text = raw_text.strip()
    if not text:
        return ""

    # Normalize common PDF ligatures
    for lig, rep in (("ﬁ", "fi"), ("ﬂ", "fl"), ("ﬀ", "ff"), ("ﬃ", "ffi"), ("−", "-")):
        text = text.replace(lig, rep)

    # Convert Unicode superscripts & subscripts
    text = re.sub(
        r"([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ]+)",
        lambda m: f"^{{{m.group(1).translate(SUPERSCRIPT_DIGITS)}}}",
        text,
    )
    text = re.sub(
        r"([₀₁₂₃₄₅₆₇₈₉₊₋ᵢⱼₖₙ]+)",
        lambda m: f"_{{{m.group(1).translate(SUBSCRIPT_DIGITS)}}}",
        text,
    )

    out_chars: list[str] = []
    for ch in text:
        if ch in UNICODE_TO_LATEX_MAP:
            out_chars.append(UNICODE_TO_LATEX_MAP[ch])
        else:
            out_chars.append(ch)

    converted = "".join(out_chars)
    converted = re.sub(r"[ \t]{2,}", " ", converted).strip()
    return converted


def looks_like_prose_paragraph(selected_text: Optional[str]) -> bool:
    """
    Heuristic: long multi-word English prose sentences should default to
    smart text+symbol conversion rather than pure single-formula ViT OCR,
    while still computing both when an image is provided.
    """
    if not selected_text:
        return False
    words = re.findall(r"[A-Za-z]{4,}", selected_text)
    return len(words) >= 9 and len(selected_text) > 70
