import {
  BlendMode,
  PDFArray,
  PDFDocument,
  PDFHexString,
  PDFName,
  rgb,
} from "pdf-lib";
import type { AnnotationItem, HighlightColor } from "../types";

const PDF_HIGHLIGHT_RGB: Record<HighlightColor, [number, number, number]> = {
  yellow: [0.99, 0.88, 0.24],
  green: [0.29, 0.87, 0.5],
  blue: [0.38, 0.65, 0.98],
  pink: [0.96, 0.45, 0.71],
};

/**
 * Bake all saved text & area highlights (plus optional comment popups) directly
 * into a downloadable PDF file using `pdf-lib`.
 */
export async function buildAnnotatedPdfBlob(
  pdfUrl: string,
  annotations: AnnotationItem[]
): Promise<Blob> {
  const response = await fetch(pdfUrl);
  if (!response.ok) {
    throw new Error("Unable to fetch original PDF file.");
  }
  const existingBytes = await response.arrayBuffer();
  const pdfDoc = await PDFDocument.load(existingBytes, {
    ignoreEncryption: true,
  });

  const pages = pdfDoc.getPages();

  for (const ann of annotations) {
    const pageIndex = ann.page_number - 1;
    if (pageIndex < 0 || pageIndex >= pages.length) continue;

    const page = pages[pageIndex];
    const { width, height } = page.getSize();
    const [rCol, gCol, bCol] = PDF_HIGHLIGHT_RGB[ann.color] ?? PDF_HIGHLIGHT_RGB.yellow;
    const fillColor = rgb(rCol, gCol, bCol);

    for (const rect of ann.rects) {
      const rx = rect.x * width;
      const rw = rect.w * width;
      const rh = rect.h * height;
      const ry = (1 - rect.y - rect.h) * height;

      page.drawRectangle({
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        color: fillColor,
        opacity: ann.kind === "area" ? 0.22 : 0.36,
        blendMode: BlendMode.Multiply,
        borderColor: ann.kind === "area" ? fillColor : undefined,
        borderWidth: ann.kind === "area" ? 1.4 : undefined,
        borderOpacity: ann.kind === "area" ? 0.85 : undefined,
      });
    }

    // Attach a standard PDF popup note annotation if the highlight has a comment
    if (ann.comment.trim() && ann.rects.length > 0) {
      const first = ann.rects[0];
      const noteX = Math.min(width - 18, (first.x + first.w) * width);
      const noteY = Math.max(18, (1 - first.y) * height - 14);

      const noteAnnot = pdfDoc.context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [noteX, noteY, noteX + 16, noteY + 16],
        Contents: PDFHexString.fromText(ann.comment.trim()),
        T: PDFHexString.fromText("PaperDesk"),
        C: [rCol, gCol, bCol],
        Open: false,
      });

      const noteRef = pdfDoc.context.register(noteAnnot);
      let annots = page.node.lookup(PDFName.of("Annots"), PDFArray);
      if (!annots) {
        annots = pdfDoc.context.obj([]) as PDFArray;
        page.node.set(PDFName.of("Annots"), annots);
      }
      annots.push(noteRef);
    }
  }

  const modifiedBytes = await pdfDoc.save();
  return new Blob([new Uint8Array(modifiedBytes)], { type: "application/pdf" });
}
