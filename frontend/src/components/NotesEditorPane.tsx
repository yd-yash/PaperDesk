import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  Bold,
  Code,
  Columns2,
  Download,
  Eye,
  FileDown,
  Grid2X2,
  Heading2,
  Italic,
  Link as LinkIcon,
  PenLine,
  Printer,
  Quote,
  Save,
  Sigma,
  Zap,
} from "lucide-react";
import "katex/dist/katex.min.css";
import {
  exportNotesPdf,
  fetchNotes,
  IS_STATIC_BROWSER_MODE,
  saveNotes,
} from "../api";
import type { DocumentItem, EditorViewMode, SaveStatus } from "../types";
import {
  createNotesEditorExtensions,
  createQuickMathInputHandler,
  quickMathCompartment,
} from "../utils/latexExtensions";
import { renderMarkdownWithMath } from "../utils/markdownMathRenderer";

export interface NotesEditorHandle {
  flushPendingSave: () => Promise<void>;
  insertCitationText: (snippet: string) => void;
  insertAtEditorCursor: (snippet: string) => void;
}

interface NotesEditorPaneProps {
  activeDocument: DocumentItem | null;
  onNotify: (message: string, kind?: "info" | "error") => void;
  onJumpToCitation?: (target: { annotationId?: number; pageNumber?: number }) => void;
}

const AUTOSAVE_DELAY_MS = 700;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export const NotesEditorPane = forwardRef<NotesEditorHandle, NotesEditorPaneProps>(
  ({ activeDocument, onNotify, onJumpToCitation }, ref) => {
    const [viewMode, setViewMode] = useState<EditorViewMode>("split");
    const [content, setContent] = useState<string>("");
    const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
    const [quickMathEnabled, setQuickMathEnabled] = useState<boolean>(true);
    const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
    const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);

    const editorHostRef = useRef<HTMLDivElement | null>(null);
    const editorViewRef = useRef<EditorView | null>(null);
    const suppressChangeRef = useRef<boolean>(false);

    const currentDocIdRef = useRef<string | null>(null);
    const contentRef = useRef<string>("");
    const lastSavedContentRef = useRef<string>("");
    const autosaveTimerRef = useRef<number | null>(null);
    const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
    const loadReqIdRef = useRef<number>(0);
    const onJumpRef = useRef(onJumpToCitation);
    onJumpRef.current = onJumpToCitation;

    const enqueueSave = useCallback(
      async (docId: string, textToSave: string): Promise<boolean> => {
        if (!docId) return false;

        let ok = false;
        const job = saveQueueRef.current.then(async () => {
          if (currentDocIdRef.current === docId) {
            setSaveStatus("saving");
          }
          try {
            await saveNotes(docId, textToSave);
            lastSavedContentRef.current = textToSave;
            const draftKey = `paperdesk-draft-${docId}`;
            if (localStorage.getItem(draftKey) === textToSave) {
              localStorage.removeItem(draftKey);
            }
            if (currentDocIdRef.current === docId) {
              setSaveStatus(
                contentRef.current === textToSave ? "saved" : "unsaved"
              );
            }
            ok = true;
          } catch (err) {
            console.error("Notes save error:", err);
            if (currentDocIdRef.current === docId) {
              setSaveStatus("error");
            }
          }
        });

        saveQueueRef.current = job.then(
          () => undefined,
          () => undefined
        );
        await job;
        return ok;
      },
      []
    );

    const flushPendingSave = useCallback(async () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const docId = currentDocIdRef.current;
      const latest = contentRef.current;
      if (docId && latest !== lastSavedContentRef.current) {
        localStorage.setItem(`paperdesk-draft-${docId}`, latest);
        await enqueueSave(docId, latest);
      } else {
        await saveQueueRef.current;
      }
    }, [enqueueSave]);

    const replaceEditorDocument = useCallback((newText: string) => {
      const view = editorViewRef.current;
      contentRef.current = newText;
      setContent(newText);
      if (!view) return;
      suppressChangeRef.current = true;
      view.dispatch({
        changes: {
          from: 0,
          to: view.state.doc.length,
          insert: newText,
        },
      });
      suppressChangeRef.current = false;
    }, []);

    const insertAtCursor = useCallback(
      (before: string, after = "", placeholder = "") => {
        const view = editorViewRef.current;
        if (!view || !currentDocIdRef.current) return;

        const { from, to } = view.state.selection.main;
        const selected = view.state.doc.sliceString(from, to);
        const body = selected || placeholder;
        const fullInsert = `${before}${body}${after}`;

        const selStart = from + before.length;
        const selEnd = selStart + body.length;

        view.dispatch({
          changes: { from, to, insert: fullInsert },
          selection: selected
            ? { anchor: from + fullInsert.length }
            : { anchor: selStart, head: selEnd },
        });
        view.focus();
      },
      []
    );

    const insertCitationText = useCallback((snippet: string) => {
      const view = editorViewRef.current;
      if (!view || !currentDocIdRef.current) return;

      const { to } = view.state.selection.main;
      const docStr = view.state.doc.toString();
      const needsLeadingNewline = to > 0 && docStr[to - 1] !== "\n";
      const formatted = `${needsLeadingNewline ? "\n\n" : ""}${snippet}\n\n`;

      view.dispatch({
        changes: { from: to, to, insert: formatted },
        selection: { anchor: to + formatted.length },
      });
      view.focus();
    }, []);

    const insertAtEditorCursor = useCallback((snippet: string) => {
      const view = editorViewRef.current;
      if (!view || !currentDocIdRef.current) return;

      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: snippet },
        selection: { anchor: from + snippet.length },
      });
      view.focus();
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        flushPendingSave,
        insertCitationText,
        insertAtEditorCursor,
      }),
      [flushPendingSave, insertCitationText, insertAtEditorCursor]
    );

    // Mount CodeMirror 6 instance once
    useEffect(() => {
      if (!editorHostRef.current) return;

      const state = EditorState.create({
        doc: "",
        extensions: createNotesEditorExtensions({
          placeholderText:
            "Write study notes in Markdown + LaTeX...\n\nTip: Type \\frac, \\int, \\mathbb{R}, or \\begin{pmatrix} for instant math completions.\nInside $...$, try shortcuts: // -> \\frac, => -> \\implies, oo -> \\infty, RR -> \\mathbb{R}.",
          enableQuickMath: true,
          onChange: (nextVal) => {
            if (suppressChangeRef.current) return;
            contentRef.current = nextVal;
            setContent(nextVal);

            const docId = currentDocIdRef.current;
            if (!docId) return;

            setSaveStatus("unsaved");
            localStorage.setItem(`paperdesk-draft-${docId}`, nextVal);

            if (autosaveTimerRef.current !== null) {
              window.clearTimeout(autosaveTimerRef.current);
            }
            autosaveTimerRef.current = window.setTimeout(() => {
              autosaveTimerRef.current = null;
              void enqueueSave(docId, contentRef.current);
            }, AUTOSAVE_DELAY_MS);
          },
          onSaveShortcut: () => {
            const docId = currentDocIdRef.current;
            if (docId) {
              if (autosaveTimerRef.current !== null) {
                window.clearTimeout(autosaveTimerRef.current);
                autosaveTimerRef.current = null;
              }
              void enqueueSave(docId, contentRef.current);
            }
          },
          onJumpToCitation: (target) => {
            onJumpRef.current?.(target);
          },
        }),
      });

      const view = new EditorView({
        state,
        parent: editorHostRef.current,
      });
      editorViewRef.current = view;

      return () => {
        if (autosaveTimerRef.current !== null) {
          window.clearTimeout(autosaveTimerRef.current);
        }
        view.destroy();
        editorViewRef.current = null;
      };
    }, [enqueueSave]);

    // Toggle quick math input rules dynamically via CodeMirror Compartment
    useEffect(() => {
      const view = editorViewRef.current;
      if (!view) return;
      view.dispatch({
        effects: quickMathCompartment.reconfigure(
          quickMathEnabled ? createQuickMathInputHandler() : []
        ),
      });
    }, [quickMathEnabled]);

    // Switch notes whenever activeDocument changes
    useEffect(() => {
      let cancelled = false;
      const nextDocId = activeDocument?.id ?? null;

      const switchNotes = async () => {
        // Flush any unsaved edits on the previous document first
        await flushPendingSave();
        if (cancelled) return;

        currentDocIdRef.current = nextDocId;

        if (!nextDocId) {
          lastSavedContentRef.current = "";
          replaceEditorDocument("");
          setSaveStatus("idle");
          return;
        }

        const reqId = ++loadReqIdRef.current;
        setSaveStatus("loading");

        try {
          const data = await fetchNotes(nextDocId);
          if (cancelled || reqId !== loadReqIdRef.current) return;

          lastSavedContentRef.current = data.content;
          const draftKey = `paperdesk-draft-${nextDocId}`;
          const draft = localStorage.getItem(draftKey);
          const initialText = draft !== null ? draft : data.content;

          replaceEditorDocument(initialText);

          if (initialText !== data.content) {
            setSaveStatus("unsaved");
            void enqueueSave(nextDocId, initialText);
          } else {
            localStorage.removeItem(draftKey);
            setSaveStatus("saved");
          }
        } catch (err) {
          if (!cancelled && reqId === loadReqIdRef.current) {
            setSaveStatus("error");
            onNotify(
              err instanceof Error ? err.message : "Failed to load notes.",
              "error"
            );
          }
        }
      };

      void switchNotes();
      return () => {
        cancelled = true;
      };
    }, [activeDocument?.id, enqueueSave, flushPendingSave, onNotify, replaceEditorDocument]);

    // Immediately save unsaved notes when switching windows/tabs (e.g. running `paperdesk` in terminal) or reloading
    useEffect(() => {
      const flushWithKeepalive = () => {
        const docId = currentDocIdRef.current;
        const latest = contentRef.current;
        if (!docId || latest === lastSavedContentRef.current) return;

        localStorage.setItem(`paperdesk-draft-${docId}`, latest);

        if (autosaveTimerRef.current !== null) {
          window.clearTimeout(autosaveTimerRef.current);
          autosaveTimerRef.current = null;
        }

        if (IS_STATIC_BROWSER_MODE) {
          void saveNotes(docId, latest)
            .then(() => {
              lastSavedContentRef.current = latest;
              if (localStorage.getItem(`paperdesk-draft-${docId}`) === latest) {
                localStorage.removeItem(`paperdesk-draft-${docId}`);
              }
              if (currentDocIdRef.current === docId) {
                setSaveStatus("saved");
              }
            })
            .catch(() => {
              // Draft remains in localStorage
            });
          return;
        }

        void fetch(`/api/documents/${docId}/notes`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: latest }),
          keepalive: true,
        })
          .then((res) => {
            if (res.ok) {
              lastSavedContentRef.current = latest;
              if (localStorage.getItem(`paperdesk-draft-${docId}`) === latest) {
                localStorage.removeItem(`paperdesk-draft-${docId}`);
              }
              if (currentDocIdRef.current === docId) {
                setSaveStatus("saved");
              }
            }
          })
          .catch(() => {
            // Draft remains safely stored in localStorage for recovery
          });
      };

      const onVisibilityChange = () => {
        if (document.visibilityState === "hidden") {
          flushWithKeepalive();
        }
      };

      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("pagehide", flushWithKeepalive);
      window.addEventListener("beforeunload", flushWithKeepalive);

      return () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("pagehide", flushWithKeepalive);
        window.removeEventListener("beforeunload", flushWithKeepalive);
      };
    }, []);

    const renderedPreviewHtml = useMemo(() => {
      if (viewMode === "edit") return "";
      return renderMarkdownWithMath(content);
    }, [content, viewMode]);

    const handleExportTypstPdf = async () => {
      if (!activeDocument) return;
      setExportMenuOpen(false);
      if (IS_STATIC_BROWSER_MODE) {
        await flushPendingSave();
        handlePrintNotes();
        return;
      }
      setIsExportingPdf(true);
      try {
        await flushPendingSave();
        const title = (activeDocument.display_name || activeDocument.filename).replace(
          /\.pdf$/i,
          ""
        );
        const blob = await exportNotesPdf(activeDocument.id, contentRef.current, title);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${title || "study"}-notes.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        onNotify("Exported notes as academic PDF via Typst.");
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : "PDF export failed.",
          "error"
        );
      } finally {
        setIsExportingPdf(false);
      }
    };

    const handleDownloadMarkdown = () => {
      if (!activeDocument) return;
      setExportMenuOpen(false);
      const title = (activeDocument.display_name || activeDocument.filename).replace(
        /\.pdf$/i,
        ""
      );
      const blob = new Blob([contentRef.current], {
        type: "text/markdown;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${title || "study"}-notes.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    };

    const handlePrintNotes = () => {
      if (!activeDocument) return;
      setExportMenuOpen(false);
      const html = renderMarkdownWithMath(contentRef.current);
      const title = (activeDocument.display_name || activeDocument.filename).replace(
        /\.pdf$/i,
        ""
      );
      const win = window.open("", "_blank");
      if (!win) {
        onNotify("Allow pop-ups to open printable view, or use Export PDF (Typst).", "error");
        return;
      }
      const katexStyles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
        .map((el) => el.outerHTML)
        .join("\n");
      win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${title} — Notes</title>
  ${katexStyles}
  <style>
    @page { size: A4; margin: 22mm; }
    body { background: #fff !important; color: #0f172a !important; font-family: Georgia, "Times New Roman", serif; max-width: 760px; margin: 24px auto; padding: 0 20px; line-height: 1.68; overflow: visible !important; height: auto !important; }
    h1, h2, h3 { color: #0f172a; margin-top: 1.35em; }
    blockquote { border-left: 3px solid #2563eb; background: #f8fafc; padding: 8px 14px; margin: 12px 0; color: #1e293b; }
    pre { background: #f1f5f9; padding: 12px; border-radius: 6px; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
    th { background: #f1f5f9; }
    .pd-citation-badge { display: inline-block; padding: 1px 6px; border-radius: 4px; background: #eff6ff; border: 1px solid #93c5fd; color: #1d4ed8 !important; text-decoration: none; font-size: 0.85em; }
    .katex-block { margin: 14px 0; text-align: center; }
  </style>
</head>
<body>
  <h1>${title}</h1>
  ${html || "<p><em>No notes written yet.</em></p>"}
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
      win.document.close();
    };

    const insertHeading = () => {
      const view = editorViewRef.current;
      if (!view || !currentDocIdRef.current) return;
      const { from } = view.state.selection.main;
      const line = view.state.doc.lineAt(from);
      view.dispatch({
        changes: { from: line.from, to: line.from, insert: "## " },
        selection: { anchor: from + 3 },
      });
      view.focus();
    };

    const statusText = useMemo(() => {
      if (!activeDocument) return "Select a PDF to take notes";
      switch (saveStatus) {
        case "loading":
          return "Loading notes...";
        case "saving":
          return "Saving...";
        case "saved":
          return "Saved";
        case "unsaved":
          return "Unsaved changes";
        case "error":
          return "Save failed — draft backed up locally";
        default:
          return "Ready";
      }
    }, [activeDocument, saveStatus]);

    const disabled = !activeDocument || saveStatus === "loading";

    return (
      <section className="notes-pane">
        <div className="pane-header">
          <div className="pane-title-group">
            <h2>Notes</h2>
            <div className="segmented-control" role="tablist" aria-label="Editor view mode">
              <button
                type="button"
                className={viewMode === "edit" ? "active" : ""}
                onClick={() => setViewMode("edit")}
                title="Source Editor"
              >
                <PenLine size={13} />
                <span>Edit</span>
              </button>
              <button
                type="button"
                className={viewMode === "split" ? "active" : ""}
                onClick={() => setViewMode("split")}
                title="Live Side-by-Side Split"
              >
                <Columns2 size={13} />
                <span>Split</span>
              </button>
              <button
                type="button"
                className={viewMode === "preview" ? "active" : ""}
                onClick={() => setViewMode("preview")}
                title="Rendered Preview"
              >
                <Eye size={13} />
                <span>Preview</span>
              </button>
            </div>
          </div>

          <div className="pane-actions">
            <div className="dropdown-wrapper">
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={disabled || isExportingPdf}
                onClick={() => setExportMenuOpen((prev) => !prev)}
              >
                <FileDown size={13} />
                <span>{isExportingPdf ? "Compiling PDF..." : "Export"}</span>
              </button>

              {exportMenuOpen && activeDocument && (
                <div
                  className="dropdown-menu"
                  onMouseLeave={() => setExportMenuOpen(false)}
                >
                  <button type="button" onClick={handleExportTypstPdf}>
                    <FileDown size={14} />
                    <div>
                      <strong>Export Academic PDF</strong>
                      <span>
                        {IS_STATIC_BROWSER_MODE
                          ? "A4 KaTeX PDF (Save as PDF)"
                          : "Compiled via Typst + LaTeX math"}
                      </span>
                    </div>
                  </button>
                  <button type="button" onClick={handleDownloadMarkdown}>
                    <Download size={14} />
                    <div>
                      <strong>Download Markdown (.md)</strong>
                      <span>Portable Markdown + LaTeX source</span>
                    </div>
                  </button>
                  <button type="button" onClick={handlePrintNotes}>
                    <Printer size={14} />
                    <div>
                      <strong>Browser Print View</strong>
                      <span>Open formatted KaTeX print dialog</span>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {viewMode !== "preview" && (
          <div className="editor-toolbar">
            <button
              type="button"
              disabled={disabled}
              onClick={() => insertAtCursor("**", "**", "bold")}
              title="Bold"
            >
              <Bold size={13} />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => insertAtCursor("*", "*", "italic")}
              title="Italic"
            >
              <Italic size={13} />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={insertHeading}
              title="Heading"
            >
              <Heading2 size={14} />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                insertAtCursor("> **Theorem:** ", "", "Statement...")
              }
              title="Insert Theorem / Callout Block"
            >
              <Quote size={13} />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => insertAtCursor("[", "](https://)", "link")}
              title="Insert Link"
            >
              <LinkIcon size={13} />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => insertAtCursor("`", "`", "code")}
              title="Inline Code"
            >
              <Code size={13} />
            </button>

            <span className="toolbar-divider" />

            <button
              type="button"
              disabled={disabled}
              onClick={() => insertAtCursor("$", "$", "x^2")}
              title="Inline LaTeX ($...$)"
            >
              <Sigma size={13} />
              <span>$x$</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                insertAtCursor("\n$$\n", "\n$$\n", "\\int_{0}^{\\infty} f(x) \\, dx")
              }
              title="Display LaTeX Block ($$...$$)"
            >
              <span>$$</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                insertAtCursor(
                  "\\begin{pmatrix} ",
                  " \\end{pmatrix}",
                  "a & b \\\\ c & d"
                )
              }
              title="Insert 2×2 Matrix"
            >
              <Grid2X2 size={13} />
            </button>

            <span className="toolbar-spacer" />

            <button
              type="button"
              className={`chip-toggle ${quickMathEnabled ? "active" : ""}`}
              onClick={() => setQuickMathEnabled((v) => !v)}
              title="Auto-expand shortcuts inside $...$ (// -> \frac, => -> \implies, oo -> \infty, RR -> \mathbb{R})"
            >
              <Zap size={12} />
              <span>Math Shortcuts</span>
            </button>

            <button
              type="button"
              disabled={disabled || saveStatus === "saving"}
              onClick={() => void flushPendingSave()}
              title="Save now (Ctrl+S)"
            >
              <Save size={13} />
            </button>
          </div>
        )}

        <div className={`notes-body mode-${viewMode}`}>
          <div
            className={`codemirror-wrapper ${disabled ? "is-disabled" : ""}`}
            hidden={viewMode === "preview"}
          >
            <div ref={editorHostRef} className="codemirror-host" />
            {!activeDocument && (
              <div className="editor-locked-overlay">
                <p>Open or upload a PDF from the library to start taking notes.</p>
              </div>
            )}
          </div>

          {viewMode !== "edit" && (
            <div
              className="markdown-preview"
              onClick={(e) => {
                const link = (e.target as HTMLElement).closest<HTMLAnchorElement>(
                  "a.pd-citation-badge, a[href^='#annot-'], a[href^='#page-']"
                );
                if (!link) return;
                const annotAttr = link.dataset.annotId;
                const pageAttr = link.dataset.pageNumber;
                const href = link.getAttribute("href") || "";
                if (annotAttr) {
                  e.preventDefault();
                  onJumpToCitation?.({ annotationId: Number(annotAttr) });
                } else if (pageAttr) {
                  e.preventDefault();
                  onJumpToCitation?.({ pageNumber: Number(pageAttr) });
                } else if (href.startsWith("#annot-")) {
                  e.preventDefault();
                  onJumpToCitation?.({ annotationId: Number(href.slice(7)) });
                } else if (href.startsWith("#page-")) {
                  e.preventDefault();
                  onJumpToCitation?.({ pageNumber: Number(href.slice(6)) });
                }
              }}
            >
              {!activeDocument ? (
                <p className="preview-placeholder">
                  Select a document to preview its notes.
                </p>
              ) : !content.trim() ? (
                <p className="preview-placeholder">
                  Live preview — equations like <code>$\int_0^\infty e^{"{-x^2}"} dx$</code>{" "}
                  will render here via KaTeX.
                </p>
              ) : (
                <div
                  className="markdown-rendered"
                  dangerouslySetInnerHTML={{ __html: renderedPreviewHtml }}
                />
              )}
            </div>
          )}
        </div>

        <footer className="pane-statusbar">
          <span className={`status-pill status-${saveStatus}`}>{statusText}</span>
          <span>{countWords(content)} words</span>
        </footer>
      </section>
    );
  }
);

NotesEditorPane.displayName = "NotesEditorPane";
