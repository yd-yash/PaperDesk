import React, { useCallback, useEffect, useRef, useState } from "react";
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
  Maximize2,
  MessageSquareQuote,
  Pencil,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  createBookmark,
  deleteBookmark,
  fetchBookmarks,
  getDocumentFileUrl,
  renameBookmark,
} from "../api";
import type { BookmarkItem, DocumentItem } from "../types";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MIN_SCALE = 0.5;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.2;

interface PdfPageSlotProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  defaultSize: { width: number; height: number };
  scrollRoot: HTMLDivElement | null;
  registerRef: (pageNum: number, el: HTMLDivElement | null) => void;
}

const PdfPageSlot: React.FC<PdfPageSlotProps> = React.memo(
  ({ pdfDoc, pageNumber, scale, defaultSize, scrollRoot, registerRef }) => {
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

    // Virtualize rendering: observe proximity to scroll container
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

    // Render high-DPI canvas + selectable TextLayer when visible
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
            // ignore cancellation race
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

export const PdfReaderPane: React.FC<PdfReaderPaneProps> = ({
  activeDocument,
  onUploadFile,
  onQuoteToNotes,
  onNotify,
}) => {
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

  // Floating selection action state
  const [selectionPopup, setSelectionPopup] = useState<{
    text: string;
    pageNumber: number;
    x: number;
    y: number;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollRootEl, setScrollRootEl] = useState<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const registerPageRef = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(pageNum, el);
    } else {
      pageElementsRef.current.delete(pageNum);
    }
  }, []);

  // Load PDF document when activeDocument changes
  useEffect(() => {
    let cancelled = false;
    setSelectionPopup(null);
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

    // Load bookmarks in parallel
    fetchBookmarks(activeDocument.id)
      .then((items) => {
        if (!cancelled) setBookmarks(items);
      })
      .catch((err) => {
        console.error("Bookmark fetch error:", err);
      });

    return () => {
      cancelled = true;
      void loadingTask.destroy();
    };
  }, [activeDocument, onNotify]);

  // Track visible page on scroll
  const handleScroll = useCallback(() => {
    setSelectionPopup(null);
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

  const scrollToPage = useCallback(
    (targetPage: number) => {
      if (!pdfDoc) return;
      const clamped = Math.max(1, Math.min(targetPage, numPages));
      const el = pageElementsRef.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      setCurrentPage(clamped);
      setPageInput(String(clamped));
    },
    [numPages, pdfDoc]
  );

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

  // Detect text selections inside the PDF reader for quick quoting
  const handleMouseUp = () => {
    const sel = window.getSelection();
    const container = scrollContainerRef.current;
    if (!sel || sel.isCollapsed || !container) {
      setSelectionPopup(null);
      return;
    }

    const selectedText = sel.toString().replace(/\s+/g, " ").trim();
    if (!selectedText) {
      setSelectionPopup(null);
      return;
    }

    const anchorNode = sel.anchorNode;
    if (!anchorNode || !container.contains(anchorNode)) {
      setSelectionPopup(null);
      return;
    }

    const pageCard = (
      anchorNode instanceof HTMLElement ? anchorNode : anchorNode.parentElement
    )?.closest<HTMLElement>("[data-page-number]");
    const pageNum = pageCard
      ? Number(pageCard.dataset.pageNumber || currentPage)
      : currentPage;

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();

    setSelectionPopup({
      text: selectedText,
      pageNumber: pageNum,
      x: Math.min(
        Math.max(80, rect.left + rect.width / 2 - containerRect.left),
        containerRect.width - 110
      ),
      y: Math.max(10, rect.top - containerRect.top - 42),
    });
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
              setScale((s) => Math.max(MIN_SCALE, Number((s - SCALE_STEP).toFixed(2))))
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
              setScale((s) => Math.min(MAX_SCALE, Number((s + SCALE_STEP).toFixed(2))))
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
            className={`toolbar-btn text-btn ${bookmarksOpen ? "active" : ""}`}
            disabled={!pdfDoc}
            onClick={() => setBookmarksOpen((v) => !v)}
            title="Toggle bookmarks drawer"
          >
            <BookmarkIcon size={13} />
            <span>Bookmarks ({bookmarks.length})</span>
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
            className="btn-primary btn-sm"
            onClick={() => fileInputRef.current?.click()}
            title="Upload and open a new PDF"
          >
            <Upload size={13} />
            <span>Open PDF</span>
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

      {bookmarksOpen && activeDocument && (
        <div className="bookmarks-drawer">
          {isAddingBookmark && (
            <form className="bookmark-inline-form" onSubmit={handleAddBookmarkSubmit}>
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
              No bookmarks yet — click the <strong>+</strong> bookmark icon to save a page.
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
        className="pdf-scroll-viewport"
        onScroll={handleScroll}
        onMouseUp={handleMouseUp}
      >
        {selectionPopup && (
          <div
            className="pdf-selection-popover"
            style={{
              left: `${selectionPopup.x}px`,
              top: `${selectionPopup.y + (scrollContainerRef.current?.scrollTop ?? 0)}px`,
            }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              onClick={() => {
                onQuoteToNotes(
                  `> ${selectionPopup.text} *(p. ${selectionPopup.pageNumber})*`
                );
                window.getSelection()?.removeAllRanges();
                setSelectionPopup(null);
              }}
            >
              <MessageSquareQuote size={13} />
              <span>Quote to Notes (p. {selectionPopup.pageNumber})</span>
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
              <span>Copy</span>
            </button>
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
              Continuous multi-page scrolling, selectable text quoting, bookmarks, and
              side-by-side LaTeX notes.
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
            Page {currentPage} of {numPages} · Continuous Scroll
          </span>
        )}
      </footer>
    </section>
  );
};
