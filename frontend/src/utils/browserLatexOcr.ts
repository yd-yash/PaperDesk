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

/* =========================================================
   Pure Browser WebAssembly RapidLaTeXOCR Engine
   Uses onnxruntime-web + cached RapidLaTeXOCR ONNX weights
   ========================================================= */

const ORT_CDN_MJS =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.mjs";
const ORT_WASM_DIR =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/";
const MODEL_BASE_URL =
  "https://huggingface.co/inYourOwnBrowser/rapid-latex-ocr-onnx/resolve/main";
const MODEL_CACHE_NAME = "paperdesk-rapid-latex-ocr-v1";

const MAX_WIDTH = 672;
const MAX_HEIGHT = 192;
const MIN_WIDTH = 32;
const MIN_HEIGHT = 32;
const BOS_TOKEN = 1;
const EOS_TOKEN = 2;
const MAX_DEC_STEPS = 256;

interface OrtTensor {
  data: Float32Array | BigInt64Array | Uint8Array;
  dims: readonly number[];
}

interface OrtSession {
  run: (feeds: Record<string, OrtTensor>) => Promise<Record<string, OrtTensor>>;
}

interface OrtModule {
  env: {
    wasm: {
      wasmPaths: string;
      numThreads: number;
    };
  };
  InferenceSession: {
    create: (
      buffer: ArrayBuffer,
      options?: { executionProviders?: string[] }
    ) => Promise<OrtSession>;
  };
  Tensor: new (
    type: "float32" | "int64" | "bool",
    data: Float32Array | BigInt64Array | Uint8Array,
    dims: number[]
  ) => OrtTensor;
}

interface BrowserRapidEngine {
  ort: OrtModule;
  resizer: OrtSession;
  encoder: OrtSession;
  decoder: OrtSession;
  idToToken: Map<number, string>;
}

let enginePromise: Promise<BrowserRapidEngine> | null = null;

async function fetchWithBrowserCache(url: string): Promise<Response> {
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return hit;

      const fresh = await fetch(url, { mode: "cors" });
      if (!fresh.ok) {
        throw new Error(`Failed to download ${url} (HTTP ${fresh.status})`);
      }
      await cache.put(url, fresh.clone());
      return fresh;
    } catch {
      // Fall back to direct fetch if CacheStorage is unavailable (e.g. private window quota)
    }
  }
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) {
    throw new Error(`Failed to download ${url} (HTTP ${res.status})`);
  }
  return res;
}

async function getBrowserRapidEngine(): Promise<BrowserRapidEngine> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const ortMod = (await import(/* @vite-ignore */ ORT_CDN_MJS)) as {
        default?: OrtModule;
      } & OrtModule;
      const ort: OrtModule = ortMod.InferenceSession
        ? ortMod
        : (ortMod.default as OrtModule);

      // Single-threaded SIMD WASM works on GitHub Pages without COOP/COEP SharedArrayBuffer headers
      ort.env.wasm.wasmPaths = ORT_WASM_DIR;
      ort.env.wasm.numThreads = 1;

      const [tokRes, resizerRes, encoderRes, decoderRes] = await Promise.all([
        fetchWithBrowserCache(`${MODEL_BASE_URL}/tokenizer.json`),
        fetchWithBrowserCache(`${MODEL_BASE_URL}/image_resizer.onnx`),
        fetchWithBrowserCache(`${MODEL_BASE_URL}/encoder.onnx`),
        fetchWithBrowserCache(`${MODEL_BASE_URL}/decoder.onnx`),
      ]);

      const tokJson = (await tokRes.json()) as {
        model?: { vocab?: Record<string, number> };
        added_tokens?: Array<{ id: number; content: string }>;
      };
      const idToToken = new Map<number, string>();
      const vocab = tokJson.model?.vocab ?? {};
      for (const [tok, idx] of Object.entries(vocab)) {
        idToToken.set(Number(idx), tok);
      }
      for (const item of tokJson.added_tokens ?? []) {
        idToToken.set(Number(item.id), item.content);
      }

      const [resizerBuf, encoderBuf, decoderBuf] = await Promise.all([
        resizerRes.arrayBuffer(),
        encoderRes.arrayBuffer(),
        decoderRes.arrayBuffer(),
      ]);

      const opts = { executionProviders: ["wasm"] };
      const [resizer, encoder, decoder] = await Promise.all([
        ort.InferenceSession.create(resizerBuf, opts),
        ort.InferenceSession.create(encoderBuf, opts),
        ort.InferenceSession.create(decoderBuf, opts),
      ]);

      return { ort, resizer, encoder, decoder, idToToken };
    })().catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

interface GrayImage {
  width: number;
  height: number;
  pixels: Uint8Array; // length = width * height, values 0..255
}

function nextDivisible(val: number, div = 32): number {
  const rem = val % div;
  return rem === 0 ? val : val + (div - rem);
}

/**
 * Exact port of RapidLaTeXOCR `PreProcess.pad` (contrast stretch, invert dark backgrounds,
 * crop tight ink bounding box, and pad to multiple of 32 with white 255).
 */
function padAndCropGray(img: GrayImage, divable = 32): GrayImage {
  const n = img.width * img.height;
  let minV = 255;
  let maxV = 0;
  for (let i = 0; i < n; i++) {
    const v = img.pixels[i];
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const range = maxV - minV || 1;
  const stretched = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = ((img.pixels[i] - minV) / range) * 255;
    stretched[i] = v;
    sum += v;
  }
  const mean = sum / Math.max(1, n);
  const threshold = 128;

  const normData = new Uint8Array(n);
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const idx = y * img.width + x;
      let val = stretched[idx];
      let isInk: boolean;
      if (mean > threshold) {
        isInk = val < threshold;
      } else {
        isInk = val > threshold;
        val = 255 - val;
      }
      normData[idx] = Math.max(0, Math.min(255, Math.round(val)));
      if (isInk) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    minX = 0;
    minY = 0;
    maxX = img.width - 1;
    maxY = img.height - 1;
  }

  const cropW = Math.max(1, maxX - minX + 1);
  const cropH = Math.max(1, maxY - minY + 1);
  const padW = nextDivisible(cropW, divable);
  const padH = nextDivisible(cropH, divable);

  const out = new Uint8Array(padW * padH);
  out.fill(255);

  for (let y = 0; y < cropH; y++) {
    for (let x = 0; x < cropW; x++) {
      out[y * padW + x] = normData[(minY + y) * img.width + (minX + x)];
    }
  }

  return { width: padW, height: padH, pixels: out };
}

function resizeGrayCanvas(
  img: GrayImage,
  targetW: number,
  targetH: number
): GrayImage {
  const tw = Math.max(1, Math.floor(targetW));
  const th = Math.max(1, Math.floor(targetH));
  if (tw === img.width && th === img.height) return img;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = img.width;
  srcCanvas.height = img.height;
  const sctx = srcCanvas.getContext("2d")!;
  const sImgData = sctx.createImageData(img.width, img.height);
  for (let i = 0; i < img.pixels.length; i++) {
    const g = img.pixels[i];
    sImgData.data[i * 4] = g;
    sImgData.data[i * 4 + 1] = g;
    sImgData.data[i * 4 + 2] = g;
    sImgData.data[i * 4 + 3] = 255;
  }
  sctx.putImageData(sImgData, 0, 0);

  const dstCanvas = document.createElement("canvas");
  dstCanvas.width = tw;
  dstCanvas.height = th;
  const dctx = dstCanvas.getContext("2d")!;
  dctx.imageSmoothingEnabled = true;
  dctx.imageSmoothingQuality = "high";
  dctx.fillStyle = "#ffffff";
  dctx.fillRect(0, 0, tw, th);
  dctx.drawImage(srcCanvas, 0, 0, tw, th);

  const dData = dctx.getImageData(0, 0, tw, th).data;
  const out = new Uint8Array(tw * th);
  for (let i = 0; i < out.length; i++) {
    out[i] = dData[i * 4];
  }
  return { width: tw, height: th, pixels: out };
}

function minMaxSizeGray(img: GrayImage): GrayImage {
  let cur = img;
  const rx = cur.width / MAX_WIDTH;
  const ry = cur.height / MAX_HEIGHT;
  const maxRatio = Math.max(rx, ry);
  if (maxRatio > 1) {
    cur = resizeGrayCanvas(
      cur,
      Math.max(1, Math.floor(cur.width / maxRatio)),
      Math.max(1, Math.floor(cur.height / maxRatio))
    );
  }

  const nw = Math.max(cur.width, MIN_WIDTH);
  const nh = Math.max(cur.height, MIN_HEIGHT);
  if (nw !== cur.width || nh !== cur.height) {
    const padded = new Uint8Array(nw * nh);
    padded.fill(255);
    for (let y = 0; y < cur.height; y++) {
      for (let x = 0; x < cur.width; x++) {
        padded[y * nw + x] = cur.pixels[y * cur.width + x];
      }
    }
    cur = { width: nw, height: nh, pixels: padded };
  }
  return cur;
}

function grayToNormalizedFloatTensor(
  ort: OrtModule,
  img: GrayImage
): OrtTensor {
  const mean = 0.7931 * 255.0;
  const std = 0.1738 * 255.0;
  const floatData = new Float32Array(img.pixels.length);
  for (let i = 0; i < img.pixels.length; i++) {
    floatData[i] = (img.pixels[i] - mean) / std;
  }
  return new ort.Tensor("float32", floatData, [1, 1, img.height, img.width]);
}

async function blobToGrayImage(blob: Blob): Promise<GrayImage> {
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, bmp.width);
  canvas.height = Math.max(1, bmp.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();

  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const gray = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < gray.length; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return { width: canvas.width, height: canvas.height, pixels: gray };
}

function postProcessLatex(raw: string): string {
  const textReg = /(\\(?:operatorname|mathrm|text|mathbf)\s?\*? \{.*?\})/g;
  const savedNames: string[] = [];
  let s = raw.replace(textReg, (m) => {
    savedNames.push(m.replace(/ /g, ""));
    return `@@PDOP_${savedNames.length - 1}@@`;
  });

  const letter = "[a-zA-Z]";
  const noletter = "[\\W_^\\d]";
  const r1 = new RegExp(`(?!\\\\ )(${noletter})\\s+?(${noletter})`, "g");
  const r2 = new RegExp(`(?!\\\\ )(${noletter})\\s+?(${letter})`, "g");
  const r3 = new RegExp(`(${letter})\\s+?(${noletter})`, "g");

  let next = s;
  for (let iter = 0; iter < 15; iter++) {
    s = next;
    next = s.replace(r1, "$1$2").replace(r2, "$1$2").replace(r3, "$1$2");
    if (next === s) break;
  }

  return next
    .replace(/@@PDOP_(\d+)@@/g, (_m, idx) => savedNames[Number(idx)] ?? "")
    .trim();
}

async function recognizeBlobWithRapidOcr(blob: Blob): Promise<string> {
  const engine = await getBrowserRapidEngine();
  const rawGray = await blobToGrayImage(blob);

  const initialPad = padAndCropGray(rawGray);
  const inputImage = minMaxSizeGray(initialPad);

  let r = 1;
  let w = inputImage.width;
  let h = inputImage.height;
  let finalTensor: OrtTensor = grayToNormalizedFloatTensor(
    engine.ort,
    inputImage
  );

  for (let step = 0; step < 10; step++) {
    h = Math.max(1, Math.floor(h * r));
    const resized = resizeGrayCanvas(inputImage, w, h);
    const padImg = padAndCropGray(minMaxSizeGray(resized));
    finalTensor = grayToNormalizedFloatTensor(engine.ort, padImg);

    const resOut = await engine.resizer.run({ input: finalTensor });
    const scores = resOut.output.data as Float32Array;
    let bestIdx = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < scores.length; i++) {
      if (scores[i] > bestScore) {
        bestScore = scores[i];
        bestIdx = i;
      }
    }

    w = (bestIdx + 1) * 32;
    if (w === padImg.width) break;
    r = w / padImg.width;
  }

  const encOut = await engine.encoder.run({ input: finalTensor });
  const context = encOut.output;

  const tokens: number[] = [BOS_TOKEN];
  for (let step = 0; step < MAX_DEC_STEPS; step++) {
    const tLen = tokens.length;
    const xArr = new BigInt64Array(tLen);
    const mArr = new Uint8Array(tLen);
    for (let i = 0; i < tLen; i++) {
      xArr[i] = BigInt(tokens[i]);
      mArr[i] = 1;
    }

    const xTensor = new engine.ort.Tensor("int64", xArr, [1, tLen]);
    const maskTensor = new engine.ort.Tensor("bool", mArr, [1, tLen]);

    const decOut = await engine.decoder.run({
      x: xTensor,
      mask: maskTensor,
      context,
    });
    const logits = decOut.output.data as Float32Array;
    const vocabDim = decOut.output.dims[2] ?? 8000;
    const offset = (tLen - 1) * vocabDim;

    let bestTok = EOS_TOKEN;
    let bestLogit = Number.NEGATIVE_INFINITY;
    for (let v = 0; v < vocabDim; v++) {
      const val = logits[offset + v];
      if (val > bestLogit) {
        bestLogit = val;
        bestTok = v;
      }
    }

    if (bestTok === EOS_TOKEN) break;
    tokens.push(bestTok);
  }

  const pieces = tokens
    .slice(1)
    .map((tid) => engine.idToToken.get(tid) ?? "");
  const decoded = pieces
    .join("")
    .replace(/Ġ/g, " ")
    .replace(/\[EOS\]|\[BOS\]|\[PAD\]/g, "")
    .trim();

  return postProcessLatex(decoded);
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
      ocrLatex = await recognizeBlobWithRapidOcr(params.imageBlob);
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
    Boolean(ocrLatex) &&
    (mode === "ocr" || !looksLikeLongProse(params.selectedText));

  return {
    latex: preferOcr ? ocrLatex : textLatex || ocrLatex,
    ocr_latex: ocrLatex,
    text_latex: textLatex,
    recommended_source: preferOcr ? "ocr" : "text",
    elapsed_ms: elapsedMs,
  };
}
