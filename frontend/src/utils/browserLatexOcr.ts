import type { LatexOcrResult } from "../types";

const UNICODE_TO_LATEX: Record<string, string> = {
  "∀": "\\forall ",
  "∃": "\\exists ",
  "∄": "\\nexists ",
  "∈": "\\in ",
  "∉": "\\notin ",
  "∋": "\\ni ",
  "⊂": "\\subset ",
  "⊃": "\\supset ",
  "⊆": "\\subseteq ",
  "⊇": "\\supseteq ",
  "∪": "\\cup ",
  "∩": "\\cap ",
  "∅": "\\emptyset ",
  "∞": "\\infty ",
  "∂": "\\partial ",
  "∇": "\\nabla ",
  "√": "\\sqrt{}",
  "∑": "\\sum ",
  "∏": "\\prod ",
  "∫": "\\int ",
  "∮": "\\oint ",
  "±": "\\pm ",
  "∓": "\\mp ",
  "×": "\\times ",
  "÷": "\\div ",
  "·": "\\cdot ",
  "∘": "\\circ ",
  "⊗": "\\otimes ",
  "⊕": "\\oplus ",
  "≤": "\\leq ",
  "≥": "\\geq ",
  "≠": "\\neq ",
  "≈": "\\approx ",
  "≡": "\\equiv ",
  "∼": "\\sim ",
  "∝": "\\propto ",
  "→": "\\to ",
  "←": "\\leftarrow ",
  "↔": "\\leftrightarrow ",
  "⇒": "\\implies ",
  "⇐": "\\Leftarrow ",
  "⇔": "\\iff ",
  "↦": "\\mapsto ",
  "ℝ": "\\mathbb{R}",
  "ℕ": "\\mathbb{N}",
  "ℤ": "\\mathbb{Z}",
  "ℚ": "\\mathbb{Q}",
  "ℂ": "\\mathbb{C}",
  "𝔼": "\\mathbb{E}",
  "ℙ": "\\mathbb{P}",
  "α": "\\alpha ",
  "β": "\\beta ",
  "γ": "\\gamma ",
  "δ": "\\delta ",
  "ε": "\\varepsilon ",
  "ϵ": "\\epsilon ",
  "ζ": "\\zeta ",
  "η": "\\eta ",
  "θ": "\\theta ",
  "ϑ": "\\vartheta ",
  "ι": "\\iota ",
  "κ": "\\kappa ",
  "λ": "\\lambda ",
  "μ": "\\mu ",
  "ν": "\\nu ",
  "ξ": "\\xi ",
  "π": "\\pi ",
  "ρ": "\\rho ",
  "σ": "\\sigma ",
  "τ": "\\tau ",
  "υ": "\\upsilon ",
  "φ": "\\varphi ",
  "ϕ": "\\phi ",
  "χ": "\\chi ",
  "ψ": "\\psi ",
  "ω": "\\omega ",
  "Γ": "\\Gamma ",
  "Δ": "\\Delta ",
  "Θ": "\\Theta ",
  "Λ": "\\Lambda ",
  "Ξ": "\\Xi ",
  "Π": "\\Pi ",
  "Σ": "\\Sigma ",
  "Φ": "\\Phi ",
  "Ψ": "\\Psi ",
  "Ω": "\\Omega ",
  "⟨": "\\langle ",
  "⟩": "\\rangle ",
  "‖": "\\|",
};

const SUPER_MAP: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁺": "+",
  "⁻": "-",
  "ⁿ": "n",
  "ⁱ": "i",
};

const SUB_MAP: Record<string, string> = {
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
  "₊": "+",
  "₋": "-",
  "ᵢ": "i",
  "ⱼ": "j",
  "ₖ": "k",
  "ₙ": "n",
};

export function convertSelectedTextToLatexBrowser(rawText: string): string {
  let text = rawText
    .trim()
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/ﬀ/g, "ff")
    .replace(/ﬃ/g, "ffi")
    .replace(/−/g, "-");

  text = text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ]+/g, (seq) => {
    const mapped = Array.from(seq)
      .map((c) => SUPER_MAP[c] ?? c)
      .join("");
    return `^{${mapped}}`;
  });

  text = text.replace(/[₀₁₂₃₄₅₆₇₈₉₊₋ᵢⱼₖₙ]+/g, (seq) => {
    const mapped = Array.from(seq)
      .map((c) => SUB_MAP[c] ?? c)
      .join("");
    return `_{${mapped}}`;
  });

  let out = "";
  for (const ch of text) {
    out += UNICODE_TO_LATEX[ch] ?? ch;
  }
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

type ImageToTextCallable = (
  input: string
) => Promise<Array<{ generated_text?: string }>>;

let browserOcrPipelinePromise: Promise<ImageToTextCallable> | null = null;

interface TransformersJsModule {
  pipeline: (
    task: string,
    model: string,
    options?: { dtype?: string }
  ) => Promise<ImageToTextCallable>;
  env: { allowLocalModels: boolean };
}

const TRANSFORMERS_CDN_URL =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0";

async function getBrowserOcrPipeline(): Promise<ImageToTextCallable> {
  if (!browserOcrPipelinePromise) {
    browserOcrPipelinePromise = (async () => {
      const mod = (await import(
        /* @vite-ignore */ TRANSFORMERS_CDN_URL
      )) as TransformersJsModule;
      mod.env.allowLocalModels = false;
      const pipe = await mod.pipeline(
        "image-to-text",
        "onnx-community/nougat-latex-base-ONNX",
        { dtype: "q8" }
      );
      return pipe;
    })().catch((err) => {
      browserOcrPipelinePromise = null;
      throw err;
    });
  }
  return browserOcrPipelinePromise;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to read formula image."));
    reader.readAsDataURL(blob);
  });
}

function looksLikeLongProse(selectedText?: string): boolean {
  if (!selectedText) return false;
  const words = selectedText.match(/[A-Za-z]{4,}/g) ?? [];
  return words.length >= 9 && selectedText.length > 70;
}

export async function runBrowserLatexExtraction(params: {
  imageBlob?: Blob | null;
  selectedText?: string;
  mode?: "auto" | "ocr" | "text";
}): Promise<LatexOcrResult> {
  const mode = params.mode ?? "auto";
  const hasText = Boolean(params.selectedText && params.selectedText.trim());
  const textLatex = hasText
    ? convertSelectedTextToLatexBrowser(params.selectedText!)
    : "";

  if (mode === "text" || (!params.imageBlob && hasText)) {
    return {
      latex: textLatex,
      ocr_latex: "",
      text_latex: textLatex,
      recommended_source: "text",
      elapsed_ms: 1,
    };
  }

  let ocrLatex = "";
  let elapsedMs = 0;

  if (params.imageBlob) {
    const t0 = performance.now();
    try {
      const pipe = await getBrowserOcrPipeline();
      const dataUrl = await blobToDataUrl(params.imageBlob);
      const output = await pipe(dataUrl);
      ocrLatex = (output?.[0]?.generated_text ?? "")
        .replace(/^\\\[|\\\]$/g, "")
        .replace(/^\$\$|\$\$$/g, "")
        .trim();
      elapsedMs = Math.round(performance.now() - t0);
    } catch (err) {
      if (hasText && mode === "auto") {
        return {
          latex: textLatex,
          ocr_latex: "",
          text_latex: textLatex,
          recommended_source: "text",
          elapsed_ms: 1,
        };
      }
      throw err;
    }
  }

  const preferOcr =
    Boolean(ocrLatex) && (mode === "ocr" || !looksLikeLongProse(params.selectedText));

  return {
    latex: preferOcr ? ocrLatex : textLatex || ocrLatex,
    ocr_latex: ocrLatex,
    text_latex: textLatex,
    recommended_source: preferOcr ? "ocr" : "text",
    elapsed_ms: elapsedMs,
  };
}
