import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import {
  Bookmark as BookmarkIcon,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Highlighter,
  Maximize2,
  MessageSquareQuote,
  Pencil,
  SquareDashedMousePointer,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  createAnnotation,
  createBookmark,
  deleteAnnotation,
  deleteBookmark,
  fetchAnnotations,
  fetchBookmarks,
  getDocumentFileUrl,
  renameBookmark,
  updateAnnotation,
} from "../api";
import type {
  AnnotationItem,
  BookmarkItem,
  DocumentItem,
  HighlightColor,
  NormalizedRect,
} from "../types";
import { buildAnnotatedPdfBlob } from "../utils/annotatedPdfExporter";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MIN_SCALE = 0.5;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.2;

const HIGHLIGHT_COLORS: { id: HighlightColor; label: string; hex: string }[] = [
  { id: "yellow", label: "Yellow", hex: "#facc15" },
  { id: "green", label: "Green", hex: "#4ade80" },
  { id: "blue", label: "Blue", hex: "#60a5fa" },
  { id: "pink", label: "Pink", hex: "#f472b6" },
];

export interface PdfReaderHandle {
  jumpToTarget: (target: { annotationId?: number; pageNumber?: number }) => void;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function mergeLineRects(raw: NormalizedRect[]): NormalizedRect[] {
  if (raw.length <= 1) return raw;
  const sorted = [...raw].sort((a, b) =>
    Math.abs(a.y - b.y) < 0.005 ? a.x - b.x : a.y - b.y
  );
  const merged: NormalizedRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < 0.005 &&
      Math.abs(prev.h - r.h) < 0.008 &&
      r.x <= prev.x + prev.w + 0.012
    ) {
      const right = Math.max(prev.x + prev.w, r.x + r.w);
      const top = Math.min(prev.y, r.y);
      const bottom = Math.max(prev.y + prev.h, r.y + r.h);
      prev.x = Math.min(prev.x, r.x);
      prev.y = top;
      prev.w = right - prev.x;
      prev.h = bottom - top;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

interface PdfPageSlotProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  defaultSize: { width: number; height: number };
  scrollRoot: HTMLDivElement | null;
  pageAnnotations: AnnotationItem[];
  flashingAnnotId: number | null;
  activeAnnotId: number | null;
  draftBoxRect: NormalizedRect | null;
  draftColor: HighlightColor;
  registerRef: (pageNum: number, el: HTMLDivElement | null) => void;
}

const PdfPageSlot: React.FC<PdfPageSlotProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    scale,
    defaultSize,
    scrollRoot,
    pageAnnotations,
    flashingAnnotId,
    activeAnnotId,
    draftBoxRect,
    draftColor,
    registerRef,
  }) => {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerHostRef = useRef<HTMLDivElement | null>(null);

    const [isNearViewport, setIsNearViewport] = useState<boolean>(pageNumber <= 2);
    const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
      width: Math.round(defaultSize.width * scale),
      height: Math.round(defaultSize.height * scale),
    });

    useEffect(() => {
      setPageDims({
        width: Math.round(defaultSize.width * scale),
        height: Math.round(defaultSize.height * scale),
      });
    }, [defaultSize.height, defaultSize.width, scale]);

    useEffect(() => {
      const el = wrapperRef.current;
      if (!el || !scrollRoot) return;

      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            setIsNearViewport(entry.isIntersecting);
          }
        },
        {
          root: scrollRoot,
          rootMargin: "900px 0px",
          threshold: 0.01,
        }
      );

      observer.observe(el);
      return () => observer.disconnect();
    }, [scrollRoot]);

    useEffect(() => {
      if (!isNearViewport) return;

      let cancelled = false;
      let activeRenderTask: RenderTask | null = null;
      let activeTextLayer: pdfjsLib.TextLayer | null = null;

      const render = async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale });
          const cssWidth = Math.ceil(viewport.width);
          const cssHeight = Math.ceil(viewport.height);
          setPageDims({ width: cssWidth, height: cssHeight });

          const canvas = canvasRef.current;
          const textHost = textLayerHostRef.current;
          if (!canvas || !textHost) return;

          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.ceil(viewport.width * dpr);
          canvas.height = Math.ceil(viewport.height * dpr);
          canvas.style.width = `${cssWidth}px`;
          canvas.style.height = `${cssHeight}px`;

          const ctx = canvas.getContext("2d");
          if (!ctx) return;

          const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
          activeRenderTask = page.render({
            canvasContext: ctx,
            viewport,
            transform,
          });
          await activeRenderTask.promise;
          if (cancelled) return;

          textHost.innerHTML = "";
          textHost.style.width = `${cssWidth}px`;
          textHost.style.height = `${cssHeight}px`;
          textHost.style.setProperty("--scale-factor", String(viewport.scale));

          const textContent = await page.getTextContent();
          if (cancelled) return;

          activeTextLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textHost,
            viewport,
          });
          await activeTextLayer.render();
        } catch (err: unknown) {
          if (
            err &&
            typeof err === "object" &&
            "name" in err &&
            (err as { name?: string }).name === "RenderingCancelledException"
          ) {
            return;
          }
          if (!cancelled) {
            console.error(`Error rendering page ${pageNumber}:`, err);
          }
        }
      };

      void render();

      return () => {
        cancelled = true;
        if (activeRenderTask) {
          try {
            activeRenderTask.cancel();
          } catch {
            // ignore
          }
        }
        if (activeTextLayer) {
          try {
            activeTextLayer.cancel();
          } catch {
            // ignore
          }
        }
      };
    }, [isNearViewport, pageNumber, pdfDoc, scale]);

    return (
      <div
        ref={(node) => {
          wrapperRef.current = node;
          registerRef(pageNumber, node);
        }}
        data-page-number={pageNumber}
        className="pdf-page-card"
        style={{
          width: `${pageDims.width}px`,
          height: `${pageDims.height}px`,
          ["--scale-factor" as string]: String(scale),
        }}
      >
        {isNearViewport ? (
          <>
            <canvas ref={canvasRef} className="pdf-page-canvas" />
            <div className="pdf-annotation-layer">
              {pageAnnotations.map((ann) =>
                ann.rects.map((r, idx) => (
                  <div
                    key={`${ann.id}-${idx}`}
                    className={[
                      "pdf-highlight-rect",
                      `hl-${ann.color}`,
                      `hl-kind-${ann.kind}`,
                      flashingAnnotId === ann.id ? "hl-flash" : "",
                      activeAnnotId === ann.id ? "hl-selected" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{
                      left: `${r.x * 100}%`,
                      top: `${r.y * 100}%`,
                      width: `${r.w * 100}%`,
                      height: `${r.h * 100}%`,
                    }}
                  />
                ))
              )}
              {draftBoxRect && (
                <div
                  className={`pdf-highlight-rect hl-${draftColor} hl-kind-area hl-draft`}
                  style={{
                    left: `${draftBoxRect.x * 100}%`,
                    top: `${draftBoxRect.y * 100}%`,
                    width: `${draftBoxRect.w * 100}%`,
                    height: `${draftBoxRect.h * 100}%`,
                  }}
                />
              )}
            </div>
            <div ref={textLayerHostRef} className="textLayer" />
          </>
        ) : (
          <div className="pdf-page-skeleton">Page {pageNumber}</div>
        )}
        <span className="pdf-page-badge">{pageNumber}</span>
      </div>
    );
  }
);

PdfPageSlot.displayName = "PdfPageSlot";

interface PdfReaderPaneProps {
  activeDocument: DocumentItem | null;
  onUploadFile: (file: File) => Promise<void>;
  onQuoteToNotes: (quotedMarkdown: string) => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
}

export const PdfReaderPane = forwardRef<PdfReaderHandle, PdfReaderPaneProps>(
  ({ activeDocument, onUploadFile, onQuoteToNotes, onNotify }, ref) => {
    const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
    const [numPages, setNumPages] = useState<number>(0);
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageInput, setPageInput] = useState<string>("1");
    const [scale, setScale] = useState<number>(1.25);
    const [basePageSize, setBasePageSize] = useState<{ width: number; height: number }>({
      width: 612,
      height: 792,
    });
    const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);

    // Bookmarks state
    const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
    const [bookmarksOpen, setBookmarksOpen] = useState<boolean>(false);
    const [isAddingBookmark, setIsAddingBookmark] = useState<boolean>(false);
    const [newBookmarkLabel, setNewBookmarkLabel] = useState<string>("");
    const [editingBookmarkId, setEditingBookmarkId] = useState<number | null>(null);
    const [editBookmarkLabel, setEditBookmarkLabel] = useState<string>("");

    // Highlights / Annotations state
    const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
    const annotationsRef = useRef<AnnotationItem[]>([]);
    annotationsRef.current = annotations;

    const [highlightsOpen, setHighlightsOpen] = useState<boolean>(false);
    const [activeColor, setActiveColor] = useState<HighlightColor>("yellow");
    const [boxMode, setBoxMode] = useState<boolean>(false);
    const [isExportingAnnotatedPdf, setIsExportingAnnotatedPdf] =
      useState<boolean>(false);
    const [flashingAnnotId, setFlashingAnnotId] = useState<number | null>(null);

    // Active popovers inside PDF scroll viewport
    const [selectionPopup, setSelectionPopup] = useState<{
      text: string;
      pageNumber: number;
      rects: NormalizedRect[];
      x: number;
      y: number;
    } | null>(null);

    const [areaDraft, setAreaDraft] = useState<{
      pageNumber: number;
      startX: number;
      startY: number;
      rect: NormalizedRect;
      finalized: boolean;
      popoverX: number;
      popoverY: number;
    } | null>(null);

    const [inspectedAnnot, setInspectedAnnot] = useState<{
      annotation: AnnotationItem;
      x: number;
      y: number;
      commentDraft: string;
    } | null>(null);

    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const [scrollRootEl, setScrollRootEl] = useState<HTMLDivElement | null>(null);
    const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const isDraggingBoxRef = useRef<boolean>(false);

    const registerPageRef = useCallback(
      (pageNum: number, el: HTMLDivElement | null) => {
        if (el) {
          pageElementsRef.current.set(pageNum, el);
        } else {
          pageElementsRef.current.delete(pageNum);
        }
      },
      []
    );

    const annotationsByPage = useMemo(() => {
      const map = new Map<number, AnnotationItem[]>();
      for (const ann of annotations) {
        const list = map.get(ann.page_number);
        if (list) {
          list.push(ann);
        } else {
          map.set(ann.page_number, [ann]);
        }
      }
      return map;
    }, [annotations]);

    const scrollToPage = useCallback(
      (targetPage: number, yRatio?: number) => {
        if (!pdfDoc) return;
        const clamped = Math.max(1, Math.min(targetPage, numPages));
        const el = pageElementsRef.current.get(clamped);
        const container = scrollContainerRef.current;
        if (el && container) {
          if (typeof yRatio === "number") {
            const pageTop = el.offsetTop;
            const targetScroll =
              pageTop + yRatio * el.offsetHeight - container.clientHeight * 0.28;
            container.scrollTo({
              top: Math.max(0, targetScroll),
              behavior: "smooth",
            });
          } else {
            el.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        }
        setCurrentPage(clamped);
        setPageInput(String(clamped));
      },
      [numPages, pdfDoc]
    );

    const jumpToAnnotation = useCallback(
      (ann: AnnotationItem) => {
        const firstY = ann.rects[0]?.y ?? 0;
        scrollToPage(ann.page_number, firstY);
        setFlashingAnnotId(ann.id);
        window.setTimeout(() => {
          setFlashingAnnotId((curr) => (curr === ann.id ? null : curr));
        }, 2400);
      },
      [scrollToPage]
    );

    useImperativeHandle(
      ref,
      () => ({
        jumpToTarget: ({ annotationId, pageNumber }) => {
          if (typeof annotationId === "number") {
            const found = annotationsRef.current.find((a) => a.id === annotationId);
            if (found) {
              jumpToAnnotation(found);
              return;
            }
            onNotify(`Highlight #${annotationId} was not found in this PDF.`, "error");
          }
          if (typeof pageNumber === "number") {
            scrollToPage(pageNumber);
          }
        },
      }),
      [jumpToAnnotation, onNotify, scrollToPage]
    );

    // Load PDF + bookmarks + annotations when activeDocument changes
    useEffect(() => {
      let cancelled = false;
      setSelectionPopup(null);
      setAreaDraft(null);
      setInspectedAnnot(null);
      pageElementsRef.current.clear();

      if (!activeDocument) {
        setPdfDoc((prev) => {
          if (prev) void prev.destroy();
          return null;
        });
        setNumPages(0);
        setCurrentPage(1);
        setPageInput("1");
        setBookmarks([]);
        setAnnotations([]);
        return;
      }

      setIsLoadingPdf(true);
      const loadingTask = pdfjsLib.getDocument({
        url: getDocumentFileUrl(activeDocument.id),
      });

      loadingTask.promise
        .then(async (loadedDoc) => {
          if (cancelled) {
            await loadedDoc.destroy();
            return;
          }
          const firstPage = await loadedDoc.getPage(1);
          const unscaled = firstPage.getViewport({ scale: 1 });
          if (cancelled) {
            await loadedDoc.destroy();
            return;
          }

          setBasePageSize({ width: unscaled.width, height: unscaled.height });
          setPdfDoc((prev) => {
            if (prev) void prev.destroy();
            return loadedDoc;
          });
          setNumPages(loadedDoc.numPages);
          setCurrentPage(1);
          setPageInput("1");
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = 0;
          }
        })
        .catch((err) => {
          if (!cancelled) {
            console.error("Failed to load PDF:", err);
            onNotify("Unable to open PDF file.", "error");
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsLoadingPdf(false);
          }
        });

      fetchBookmarks(activeDocument.id)
        .then((items) => {
          if (!cancelled) setBookmarks(items);
        })
        .catch((err) => console.error("Bookmark fetch error:", err));

      fetchAnnotations(activeDocument.id)
        .then((items) => {
          if (!cancelled) setAnnotations(items);
        })
        .catch((err) => console.error("Annotations fetch error:", err));

      return () => {
        cancelled = true;
        void loadingTask.destroy();
      };
    }, [activeDocument, onNotify]);

    const handleScroll = useCallback(() => {
      const container = scrollContainerRef.current;
      if (!container || numPages === 0) return;

      const containerRect = container.getBoundingClientRect();
      const probeY = containerRect.top + containerRect.height * 0.38;

      let bestPage = currentPage;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (const [pageNum, el] of pageElementsRef.current.entries()) {
        const rect = el.getBoundingClientRect();
        if (rect.top <= probeY && rect.bottom >= probeY) {
          bestPage = pageNum;
          break;
        }
        const center = (rect.top + rect.bottom) / 2;
        const dist = Math.abs(center - probeY);
        if (dist < bestDistance) {
          bestDistance = dist;
          bestPage = pageNum;
        }
      }

      if (bestPage !== currentPage) {
        setCurrentPage(bestPage);
        setPageInput(String(bestPage));
      }
    }, [currentPage, numPages]);

    const handleFitWidth = () => {
      const container = scrollContainerRef.current;
      if (!container || !pdfDoc) return;
      const available = Math.max(240, container.clientWidth - 56);
      const fitted = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, Number((available / basePageSize.width).toFixed(2)))
      );
      setScale(fitted);
    };

    // Start Box / Area highlight drag when Box Mode is active or Shift+Drag is held
    const handleViewportMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest(".pdf-floating-popover")) {
        return;
      }

      const wantBoxDrag = boxMode || e.shiftKey;
      if (!wantBoxDrag) return;

      const pageCard = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-page-number]"
      );
      const container = scrollContainerRef.current;
      if (!pageCard || !container) return;

      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      setSelectionPopup(null);
      setInspectedAnnot(null);

      const pageNum = Number(pageCard.dataset.pageNumber || currentPage);
      const pageRect = pageCard.getBoundingClientRect();
      const startX = clamp01((e.clientX - pageRect.left) / pageRect.width);
      const startY = clamp01((e.clientY - pageRect.top) / pageRect.height);

      isDraggingBoxRef.current = true;
      setAreaDraft({
        pageNumber: pageNum,
        startX,
        startY,
        rect: { x: startX, y: startY, w: 0.001, h: 0.001 },
        finalized: false,
        popoverX: 0,
        popoverY: 0,
      });

      const onMove = (ev: MouseEvent) => {
        const curRect = pageCard.getBoundingClientRect();
        const cx = clamp01((ev.clientX - curRect.left) / curRect.width);
        const cy = clamp01((ev.clientY - curRect.top) / curRect.height);
        const x = Math.min(startX, cx);
        const y = Math.min(startY, cy);
        const w = Math.max(0.002, Math.abs(cx - startX));
        const h = Math.max(0.002, Math.abs(cy - startY));
        setAreaDraft((prev) =>
          prev ? { ...prev, rect: { x, y, w, h } } : null
        );
      };

      const onUp = (ev: MouseEvent) => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.setTimeout(() => {
          isDraggingBoxRef.current = false;
        }, 40);

        const curRect = pageCard.getBoundingClientRect();
        const contRect = container.getBoundingClientRect();
        const cx = clamp01((ev.clientX - curRect.left) / curRect.width);
        const cy = clamp01((ev.clientY - curRect.top) / curRect.height);
        const x = Math.min(startX, cx);
        const y = Math.min(startY, cy);
        const w = Math.abs(cx - startX);
        const h = Math.abs(cy - startY);

        if (w < 0.012 || h < 0.01) {
          setAreaDraft(null);
          return;
        }

        const boxScreenCenterX =
          curRect.left + (x + w / 2) * curRect.width - contRect.left;
        const boxScreenTopY =
          curRect.top + y * curRect.height - contRect.top + container.scrollTop - 44;

        setAreaDraft({
          pageNumber: pageNum,
          startX,
          startY,
          rect: { x, y, w, h },
          finalized: true,
          popoverX: Math.min(
            Math.max(120, boxScreenCenterX),
            contRect.width - 120
          ),
          popoverY: Math.max(10, boxScreenTopY),
        });
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };

    // Detect text selection OR single-click on an existing highlight
    const handleViewportMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
      if (isDraggingBoxRef.current) return;
      if ((e.target as HTMLElement).closest(".pdf-floating-popover")) {
        return;
      }

      const sel = window.getSelection();
      const container = scrollContainerRef.current;
      if (!container) return;

      // Case 1: Active text selection -> compute normalized rects on that page
      if (sel && !sel.isCollapsed) {
        const selectedText = sel.toString().replace(/\s+/g, " ").trim();
        const anchorNode = sel.anchorNode;
        if (selectedText && anchorNode && container.contains(anchorNode)) {
          const pageCard = (
            anchorNode instanceof HTMLElement ? anchorNode : anchorNode.parentElement
          )?.closest<HTMLElement>("[data-page-number]");

          if (pageCard) {
            const pageNum = Number(pageCard.dataset.pageNumber || currentPage);
            const pageRect = pageCard.getBoundingClientRect();
            const range = sel.getRangeAt(0);
            const clientRects = Array.from(range.getClientRects());

            const normRects: NormalizedRect[] = [];
            for (const cr of clientRects) {
              if (cr.width < 2 || cr.height < 2) continue;
              const left = Math.max(cr.left, pageRect.left);
              const top = Math.max(cr.top, pageRect.top);
              const right = Math.min(cr.right, pageRect.right);
              const bottom = Math.min(cr.bottom, pageRect.bottom);
              if (right <= left || bottom <= top) continue;

              normRects.push({
                x: clamp01((left - pageRect.left) / pageRect.width),
                y: clamp01((top - pageRect.top) / pageRect.height),
                w: clamp01((right - left) / pageRect.width),
                h: clamp01((bottom - top) / pageRect.height),
              });
            }

            const mergedRects = mergeLineRects(normRects);
            if (mergedRects.length > 0) {
              const unionRect = range.getBoundingClientRect();
              const containerRect = container.getBoundingClientRect();
              setInspectedAnnot(null);
              setAreaDraft(null);
              setSelectionPopup({
                text: selectedText,
                pageNumber: pageNum,
                rects: mergedRects,
                x: Math.min(
                  Math.max(
                    135,
                    unionRect.left + unionRect.width / 2 - containerRect.left
                  ),
                  containerRect.width - 135
                ),
                y: Math.max(
                  10,
                  unionRect.top - containerRect.top + container.scrollTop - 46
                ),
              });
              return;
            }
          }
        }
      }

      setSelectionPopup(null);

      // Case 2: Collapsed click -> hit-test existing highlights on that page
      const pageCard = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-page-number]"
      );
      if (!pageCard) {
        setInspectedAnnot(null);
        return;
      }

      const pageNum = Number(pageCard.dataset.pageNumber || 0);
      const pageAnnots = annotationsByPage.get(pageNum);
      if (!pageAnnots || pageAnnots.length === 0) {
        setInspectedAnnot(null);
        return;
      }

      const pageRect = pageCard.getBoundingClientRect();
      const nx = (e.clientX - pageRect.left) / pageRect.width;
      const ny = (e.clientY - pageRect.top) / pageRect.height;

      const hit = [...pageAnnots]
        .reverse()
        .find((ann) =>
          ann.rects.some(
            (r) => nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h
          )
        );

      if (!hit) {
        setInspectedAnnot(null);
        return;
      }

      const firstRect = hit.rects[0];
      const contRect = container.getBoundingClientRect();
      const popX =
        pageRect.left +
        (firstRect.x + firstRect.w / 2) * pageRect.width -
        contRect.left;
      const popY =
        pageRect.top +
        firstRect.y * pageRect.height -
        contRect.top +
        container.scrollTop -
        10;

      setAreaDraft(null);
      setInspectedAnnot({
        annotation: hit,
        x: Math.min(Math.max(145, popX), contRect.width - 145),
        y: Math.max(48, popY),
        commentDraft: hit.comment,
      });
    };

    const handleCreateTextHighlight = async (
      color: HighlightColor,
      alsoCite: boolean
    ) => {
      if (!activeDocument || !selectionPopup) return;
      setActiveColor(color);
      try {
        const created = await createAnnotation(activeDocument.id, {
          page_number: selectionPopup.pageNumber,
          kind: "text",
          color,
          rects: selectionPopup.rects,
          selected_text: selectionPopup.text,
        });
        setAnnotations((prev) =>
          [...prev, created].sort(
            (a, b) => a.page_number - b.page_number || a.id - b.id
          )
        );
        if (alsoCite) {
          onQuoteToNotes(
            `> ${selectionPopup.text} ([p. ${created.page_number}](#annot-${created.id}))`
          );
        }
        window.getSelection()?.removeAllRanges();
        setSelectionPopup(null);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "Could not save highlight.",
          "error"
        );
      }
    };

    const handleCreateAreaHighlight = async (
      color: HighlightColor,
      alsoCite: boolean
    ) => {
      if (!activeDocument || !areaDraft) return;
      setActiveColor(color);
      try {
        const created = await createAnnotation(activeDocument.id, {
          page_number: areaDraft.pageNumber,
          kind: "area",
          color,
          rects: [areaDraft.rect],
          selected_text: "",
        });
        setAnnotations((prev) =>
          [...prev, created].sort(
            (a, b) => a.page_number - b.page_number || a.id - b.id
          )
        );
        if (alsoCite) {
          onQuoteToNotes(
            `[Equation / Box Highlight, p. ${created.page_number}](#annot-${created.id})`
          );
        }
        setAreaDraft(null);
        setBoxMode(false);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "Could not save box highlight.",
          "error"
        );
      }
    };

    const handleUpdateInspectedAnnotation = async (
      annotId: number,
      updates: { color?: HighlightColor; comment?: string }
    ) => {
      try {
        const updated = await updateAnnotation(annotId, updates);
        setAnnotations((prev) =>
          prev.map((a) => (a.id === annotId ? updated : a))
        );
        setInspectedAnnot((curr) =>
          curr && curr.annotation.id === annotId
            ? {
                ...curr,
                annotation: updated,
                commentDraft: updated.comment,
              }
            : curr
        );
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "Could not update highlight.",
          "error"
        );
      }
    };

    const handleDeleteAnnotation = async (annotId: number) => {
      try {
        await deleteAnnotation(annotId);
        setAnnotations((prev) => prev.filter((a) => a.id !== annotId));
        setInspectedAnnot((curr) =>
          curr?.annotation.id === annotId ? null : curr
        );
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "Could not delete highlight.",
          "error"
        );
      }
    };

    const citeExistingAnnotation = (ann: AnnotationItem) => {
      if (ann.selected_text) {
        onQuoteToNotes(
          `> ${ann.selected_text} ([p. ${ann.page_number}](#annot-${ann.id}))`
        );
      } else {
        const label = ann.comment
          ? `${ann.comment.slice(0, 40)}, p. ${ann.page_number}`
          : `Box Highlight, p. ${ann.page_number}`;
        onQuoteToNotes(`[${label}](#annot-${ann.id})`);
      }
      setInspectedAnnot(null);
    };

    const handleDownloadAnnotatedPdf = async () => {
      if (!activeDocument) return;
      setIsExportingAnnotatedPdf(true);
      try {
        const blob = await buildAnnotatedPdfBlob(
          getDocumentFileUrl(activeDocument.id),
          annotations
        );
        const stem = (
          activeDocument.display_name || activeDocument.filename
        ).replace(/\.pdf$/i, "");
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${stem || "document"}-annotated.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        onNotify("Downloaded PDF with embedded highlights.");
      } catch (err) {
        onNotify(
          err instanceof Error
            ? err.message
            : "Failed to export annotated PDF.",
          "error"
        );
      } finally {
        setIsExportingAnnotatedPdf(false);
      }
    };

    const handleAddBookmarkSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!activeDocument) return;
      const label = newBookmarkLabel.trim() || `Page ${currentPage}`;
      try {
        await createBookmark(activeDocument.id, currentPage, label);
        const updated = await fetchBookmarks(activeDocument.id);
        setBookmarks(updated);
        setIsAddingBookmark(false);
        setNewBookmarkLabel("");
        setBookmarksOpen(true);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "Could not add bookmark.",
          "error"
        );
      }
    };

    const handleRenameBookmarkSubmit = async (bookmarkId: number) => {
      if (!activeDocument) return;
      const trimmed = editBookmarkLabel.trim();
      if (!trimmed) return;
      try {
        await renameBookmark(bookmarkId, trimmed);
        const updated = await fetchBookmarks(activeDocument.id);
        setBookmarks(updated);
        setEditingBookmarkId(null);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "Could not rename bookmark.",
          "error"
        );
      }
    };

    const handleDeleteBookmark = async (bookmarkId: number) => {
      if (!activeDocument) return;
      try {
        await deleteBookmark(bookmarkId);
        setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "Could not delete bookmark.",
          "error"
        );
      }
    };

    const isCurrentPageBookmarked = bookmarks.some(
      (b) => b.page_number === currentPage
    );

    return (
      <section className="pdf-pane">
        <div className="pdf-toolbar">
          <div className="pdf-nav-group">
            <button
              type="button"
              className="toolbar-btn"
              disabled={!pdfDoc || currentPage <= 1}
              onClick={() => scrollToPage(currentPage - 1)}
              title="Previous page"
            >
              <ChevronLeft size={15} />
            </button>

            <form
              className="page-jump-form"
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseInt(pageInput, 10);
                if (!Number.isNaN(parsed)) {
                  scrollToPage(parsed);
                } else {
                  setPageInput(String(currentPage));
                }
              }}
            >
              <input
                type="number"
                min={1}
                max={Math.max(1, numPages)}
                value={pdfDoc ? pageInput : ""}
                disabled={!pdfDoc}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => {
                  const parsed = parseInt(pageInput, 10);
                  if (!Number.isNaN(parsed)) {
                    scrollToPage(parsed);
                  } else {
                    setPageInput(String(currentPage));
                  }
                }}
                aria-label="Current page"
              />
              <span>/ {numPages}</span>
            </form>

            <button
              type="button"
              className="toolbar-btn"
              disabled={!pdfDoc || currentPage >= numPages}
              onClick={() => scrollToPage(currentPage + 1)}
              title="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="pdf-zoom-group">
            <button
              type="button"
              className="toolbar-btn"
              disabled={!pdfDoc || scale <= MIN_SCALE}
              onClick={() =>
                setScale((s) =>
                  Math.max(MIN_SCALE, Number((s - SCALE_STEP).toFixed(2)))
                )
              }
              title="Zoom out"
            >
              <ZoomOut size={14} />
            </button>

            <span className="zoom-readout">{Math.round(scale * 100)}%</span>

            <button
              type="button"
              className="toolbar-btn"
              disabled={!pdfDoc || scale >= MAX_SCALE}
              onClick={() =>
                setScale((s) =>
                  Math.min(MAX_SCALE, Number((s + SCALE_STEP).toFixed(2)))
                )
              }
              title="Zoom in"
            >
              <ZoomIn size={14} />
            </button>

            <button
              type="button"
              className="toolbar-btn text-btn"
              disabled={!pdfDoc}
              onClick={handleFitWidth}
              title="Fit page to pane width"
            >
              <Maximize2 size={12} />
              <span>Fit</span>
            </button>
          </div>

          <div className="pdf-right-group">
            <button
              type="button"
              className={`toolbar-btn text-btn ${boxMode ? "active" : ""}`}
              disabled={!pdfDoc}
              onClick={() => {
                setBoxMode((v) => !v);
                setAreaDraft(null);
              }}
              title="Draw rectangular box highlight around equations or diagrams (or hold Shift + Drag anytime)"
            >
              <SquareDashedMousePointer size={13} />
              <span>Box</span>
            </button>

            <button
              type="button"
              className={`toolbar-btn text-btn ${highlightsOpen ? "active" : ""}`}
              disabled={!pdfDoc}
              onClick={() => {
                setHighlightsOpen((v) => !v);
                if (!highlightsOpen) setBookmarksOpen(false);
              }}
              title="View all highlights in this PDF"
            >
              <Highlighter size={13} />
              <span>({annotations.length})</span>
            </button>

            <button
              type="button"
              className={`toolbar-btn text-btn ${bookmarksOpen ? "active" : ""}`}
              disabled={!pdfDoc}
              onClick={() => {
                setBookmarksOpen((v) => !v);
                if (!bookmarksOpen) setHighlightsOpen(false);
              }}
              title="Toggle bookmarks drawer"
            >
              <BookmarkIcon size={13} />
              <span>({bookmarks.length})</span>
              {bookmarksOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>

            <button
              type="button"
              className="toolbar-btn text-btn"
              disabled={!pdfDoc || isCurrentPageBookmarked}
              onClick={() => {
                setNewBookmarkLabel(`Page ${currentPage}`);
                setIsAddingBookmark(true);
                setBookmarksOpen(true);
                setHighlightsOpen(false);
              }}
              title={
                isCurrentPageBookmarked
                  ? "Current page already bookmarked"
                  : "Bookmark current page"
              }
            >
              <BookmarkPlus size={13} />
            </button>

            <button
              type="button"
              className="toolbar-btn text-btn"
              disabled={!pdfDoc || isExportingAnnotatedPdf}
              onClick={() => void handleDownloadAnnotatedPdf()}
              title="Download PDF with embedded highlights & comments"
            >
              <Download size={13} />
              <span>{isExportingAnnotatedPdf ? "Saving..." : "Save PDF"}</span>
            </button>

            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
              title="Upload and open a new PDF"
            >
              <Upload size={13} />
              <span>Open</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void onUploadFile(f);
              }}
            />
          </div>
        </div>

        {highlightsOpen && activeDocument && (
          <div className="bookmarks-drawer">
            {annotations.length === 0 ? (
              <p className="bookmarks-empty">
                No highlights yet — select text on the PDF or click <strong>Box</strong>{" "}
                (or <code>Shift + Drag</code>) to highlight equations and figures.
              </p>
            ) : (
              <div className="bookmarks-list">
                {annotations.map((ann) => (
                  <div key={ann.id} className="bookmark-row">
                    <button
                      type="button"
                      className="bookmark-jump-btn"
                      onClick={() => jumpToAnnotation(ann)}
                    >
                      <span className={`hl-dot hl-dot-${ann.color}`} />
                      <span className="bm-page-tag">p. {ann.page_number}</span>
                      <span className="bm-label">
                        {ann.comment
                          ? `💬 ${ann.comment}`
                          : ann.selected_text || "Equation / Box Highlight"}
                      </span>
                    </button>
                    <div className="bookmark-actions">
                      <button
                        type="button"
                        className="icon-btn-light"
                        title="Cite in Notes"
                        onClick={() => citeExistingAnnotation(ann)}
                      >
                        <MessageSquareQuote size={12} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn-light danger"
                        title="Delete highlight"
                        onClick={() => void handleDeleteAnnotation(ann.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {bookmarksOpen && activeDocument && (
          <div className="bookmarks-drawer">
            {isAddingBookmark && (
              <form
                className="bookmark-inline-form"
                onSubmit={handleAddBookmarkSubmit}
              >
                <span className="bm-page-tag">p. {currentPage}</span>
                <input
                  type="text"
                  value={newBookmarkLabel}
                  onChange={(e) => setNewBookmarkLabel(e.target.value)}
                  placeholder="Bookmark label..."
                  maxLength={120}
                  autoFocus
                />
                <button type="submit" className="btn-primary btn-xs">
                  Save
                </button>
                <button
                  type="button"
                  className="btn-ghost-xs"
                  onClick={() => setIsAddingBookmark(false)}
                >
                  Cancel
                </button>
              </form>
            )}

            {bookmarks.length === 0 && !isAddingBookmark ? (
              <p className="bookmarks-empty">
                No bookmarks yet — click the <strong>+</strong> bookmark icon to save a
                page.
              </p>
            ) : (
              <div className="bookmarks-list">
                {bookmarks.map((bm) => (
                  <div key={bm.id} className="bookmark-row">
                    {editingBookmarkId === bm.id ? (
                      <form
                        className="bookmark-inline-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRenameBookmarkSubmit(bm.id);
                        }}
                      >
                        <input
                          type="text"
                          value={editBookmarkLabel}
                          onChange={(e) => setEditBookmarkLabel(e.target.value)}
                          maxLength={120}
                          autoFocus
                        />
                        <button type="submit" className="icon-btn-light" title="Save">
                          <Check size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn-light"
                          onClick={() => setEditingBookmarkId(null)}
                          title="Cancel"
                        >
                          <X size={13} />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="bookmark-jump-btn"
                          onClick={() => scrollToPage(bm.page_number)}
                        >
                          <span className="bm-page-tag">p. {bm.page_number}</span>
                          <span className="bm-label">{bm.label}</span>
                        </button>
                        <div className="bookmark-actions">
                          <button
                            type="button"
                            className="icon-btn-light"
                            title="Rename bookmark"
                            onClick={() => {
                              setEditingBookmarkId(bm.id);
                              setEditBookmarkLabel(bm.label);
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn-light danger"
                            title="Delete bookmark"
                            onClick={() => void handleDeleteBookmark(bm.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div
          ref={(node) => {
            scrollContainerRef.current = node;
            if (node !== scrollRootEl) {
              setScrollRootEl(node);
            }
          }}
          className={`pdf-scroll-viewport ${boxMode ? "box-cursor" : ""}`}
          onScroll={handleScroll}
          onMouseDown={handleViewportMouseDown}
          onMouseUp={handleViewportMouseUp}
        >
          {/* Text Selection Highlight & Cite Popover */}
          {selectionPopup && (
            <div
              className="pdf-selection-popover pdf-floating-popover"
              style={{
                left: `${selectionPopup.x}px`,
                top: `${selectionPopup.y}px`,
              }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <div className="swatch-row" title="Highlight selection">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="color-swatch-btn"
                    style={{ backgroundColor: c.hex }}
                    title={`Highlight ${c.label}`}
                    onClick={() => void handleCreateTextHighlight(c.id, false)}
                  />
                ))}
              </div>
              <span className="popover-sep" />
              <button
                type="button"
                onClick={() => void handleCreateTextHighlight(activeColor, true)}
                title="Highlight and insert clickable link + quote into Notes"
              >
                <Highlighter size={13} />
                <span>Cite</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onQuoteToNotes(
                    `> ${selectionPopup.text} ([p. ${selectionPopup.pageNumber}](#page-${selectionPopup.pageNumber}))`
                  );
                  window.getSelection()?.removeAllRanges();
                  setSelectionPopup(null);
                }}
              >
                <MessageSquareQuote size={13} />
                <span>Quote</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(selectionPopup.text);
                  window.getSelection()?.removeAllRanges();
                  setSelectionPopup(null);
                  onNotify("Copied selection to clipboard.");
                }}
              >
                <Copy size={13} />
              </button>
            </div>
          )}

          {/* Finalized Area / Box Highlight Confirm Popover */}
          {areaDraft?.finalized && (
            <div
              className="pdf-selection-popover pdf-floating-popover"
              style={{
                left: `${areaDraft.popoverX}px`,
                top: `${areaDraft.popoverY}px`,
              }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <div className="swatch-row">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="color-swatch-btn"
                    style={{ backgroundColor: c.hex }}
                    title={`Save ${c.label} Box Highlight`}
                    onClick={() => void handleCreateAreaHighlight(c.id, false)}
                  />
                ))}
              </div>
              <span className="popover-sep" />
              <button
                type="button"
                onClick={() => void handleCreateAreaHighlight(activeColor, true)}
              >
                <MessageSquareQuote size={13} />
                <span>Highlight &amp; Cite</span>
              </button>
              <button
                type="button"
                onClick={() => setAreaDraft(null)}
                title="Cancel box highlight"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Clicked Existing Highlight Inspector Popover */}
          {inspectedAnnot && (
            <div
              className="pdf-annot-inspector pdf-floating-popover"
              style={{
                left: `${inspectedAnnot.x}px`,
                top: `${inspectedAnnot.y}px`,
              }}
            >
              <div className="inspector-top-row">
                <div className="swatch-row">
                  {HIGHLIGHT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`color-swatch-btn ${
                        inspectedAnnot.annotation.color === c.id ? "selected" : ""
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={`Change to ${c.label}`}
                      onClick={() =>
                        void handleUpdateInspectedAnnotation(
                          inspectedAnnot.annotation.id,
                          { color: c.id }
                        )
                      }
                    />
                  ))}
                </div>

                <div className="inspector-actions">
                  <button
                    type="button"
                    className="inspector-action-btn"
                    onClick={() => citeExistingAnnotation(inspectedAnnot.annotation)}
                    title="Insert clickable citation link into Notes"
                  >
                    <MessageSquareQuote size={12} />
                    <span>Cite</span>
                  </button>
                  <button
                    type="button"
                    className="inspector-action-btn danger"
                    onClick={() =>
                      void handleDeleteAnnotation(inspectedAnnot.annotation.id)
                    }
                    title="Delete highlight"
                  >
                    <Trash2 size={12} />
                  </button>
                  <button
                    type="button"
                    className="inspector-action-btn"
                    onClick={() => setInspectedAnnot(null)}
                    title="Close"
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>

              <form
                className="inspector-comment-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleUpdateInspectedAnnotation(
                    inspectedAnnot.annotation.id,
                    { comment: inspectedAnnot.commentDraft }
                  );
                }}
              >
                <input
                  type="text"
                  placeholder="Add note to this highlight..."
                  value={inspectedAnnot.commentDraft}
                  onChange={(e) =>
                    setInspectedAnnot((curr) =>
                      curr ? { ...curr, commentDraft: e.target.value } : null
                    )
                  }
                />
                <button type="submit" className="btn-primary btn-xs">
                  Save
                </button>
              </form>
            </div>
          )}

          {isLoadingPdf ? (
            <div className="pdf-empty-state">
              <p>Loading PDF document...</p>
            </div>
          ) : !pdfDoc ? (
            <div className="pdf-empty-state">
              <h3>Select or upload a PDF to begin studying</h3>
              <p>
                Highlight text or Shift+Drag boxes over equations, insert clickable
                citations into your LaTeX notes, and export annotated PDFs.
              </p>
            </div>
          ) : (
            <div className="pdf-pages-stream">
              {Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
                <PdfPageSlot
                  key={`${activeDocument?.id}-${pageNum}`}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNum}
                  scale={scale}
                  defaultSize={basePageSize}
                  scrollRoot={scrollRootEl}
                  pageAnnotations={annotationsByPage.get(pageNum) ?? []}
                  flashingAnnotId={flashingAnnotId}
                  activeAnnotId={inspectedAnnot?.annotation.id ?? null}
                  draftBoxRect={
                    areaDraft && areaDraft.pageNumber === pageNum
                      ? areaDraft.rect
                      : null
                  }
                  draftColor={activeColor}
                  registerRef={registerPageRef}
                />
              ))}
            </div>
          )}
        </div>

        <footer className="pdf-statusbar">
          <span>
            {activeDocument
              ? `${activeDocument.display_name || activeDocument.filename}`
              : "No document loaded"}
          </span>
          {pdfDoc && (
            <span>
              Page {currentPage} of {numPages} ·{" "}
              {boxMode
                ? "Box Highlight Mode (Drag over equation/figure)"
                : `${annotations.length} highlights · Shift+Drag for box highlight`}
            </span>
          )}
        </footer>
      </section>
    );
  }
);

PdfReaderPane.displayName = "PdfReaderPane";
