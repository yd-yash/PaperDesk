import React, { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import {
  deleteDocument,
  fetchDocuments,
  renameDocument,
  uploadDocument,
} from "./api";
import { LibrarySidebar } from "./components/LibrarySidebar";
import {
  NotesEditorPane,
  type NotesEditorHandle,
} from "./components/NotesEditorPane";
import {
  PdfReaderPane,
  type PdfReaderHandle,
} from "./components/PdfReaderPane";
import type { DocumentItem } from "./types";

interface ToastMessage {
  id: number;
  text: string;
  kind: "info" | "error";
}

export const App: React.FC = () => {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [isLoadingDocs, setIsLoadingDocs] = useState<boolean>(true);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [activeDocument, setActiveDocument] = useState<DocumentItem | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [pdfWidthPercent, setPdfWidthPercent] = useState<number>(() => {
    const saved = Number(localStorage.getItem("paperdesk-split-pct"));
    return saved >= 25 && saved <= 75 ? saved : 56;
  });
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const notesEditorRef = useRef<NotesEditorHandle | null>(null);
  const pdfReaderRef = useRef<PdfReaderHandle | null>(null);
  const isResizingRef = useRef<boolean>(false);

  const notify = useCallback((text: string, kind: "info" | "error" = "info") => {
    const id = Date.now();
    setToast({ id, text, kind });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3500);
  }, []);

  const loadLibrary = useCallback(async () => {
    setIsLoadingDocs(true);
    try {
      const list = await fetchDocuments();
      setDocuments(list);
      return list;
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to load library.",
        "error"
      );
      return [];
    } finally {
      setIsLoadingDocs(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadLibrary().then((list) => {
      const lastDocId = localStorage.getItem("paperdesk-active-doc-id");
      if (lastDocId) {
        const found = list.find((d) => d.id === lastDocId);
        if (found) {
          setActiveDocument(found);
        }
      }
    });
  }, [loadLibrary]);

  useEffect(() => {
    if (activeDocument) {
      localStorage.setItem("paperdesk-active-doc-id", activeDocument.id);
    }
  }, [activeDocument]);

  const handleUploadFile = useCallback(
    async (file: File) => {
      if (
        file.type !== "application/pdf" &&
        !file.name.toLowerCase().endsWith(".pdf")
      ) {
        notify("Only PDF files are supported.", "error");
        return;
      }
      setIsUploading(true);
      try {
        await notesEditorRef.current?.flushPendingSave();
        const uploaded = await uploadDocument(file);
        const list = await loadLibrary();
        const newlyAdded = list.find((d) => d.id === uploaded.document_id);
        if (newlyAdded) {
          setActiveDocument(newlyAdded);
        }
        notify(`Uploaded "${uploaded.display_name || uploaded.filename}".`);
      } catch (err) {
        notify(
          err instanceof Error ? err.message : "PDF upload failed.",
          "error"
        );
      } finally {
        setIsUploading(false);
      }
    },
    [loadLibrary, notify]
  );

  const handleRenameDocument = useCallback(
    async (documentId: string, newName: string) => {
      try {
        const res = await renameDocument(documentId, newName);
        setDocuments((prev) =>
          prev.map((d) =>
            d.id === documentId ? { ...d, display_name: res.display_name } : d
          )
        );
        setActiveDocument((curr) =>
          curr?.id === documentId
            ? { ...curr, display_name: res.display_name }
            : curr
        );
      } catch (err) {
        notify(
          err instanceof Error ? err.message : "Rename failed.",
          "error"
        );
      }
    },
    [notify]
  );

  const handleDeleteDocument = useCallback(
    async (doc: DocumentItem) => {
      try {
        if (activeDocument?.id === doc.id) {
          await notesEditorRef.current?.flushPendingSave();
        }
        await deleteDocument(doc.id);
        localStorage.removeItem(`paperdesk-draft-${doc.id}`);
        if (localStorage.getItem("paperdesk-active-doc-id") === doc.id) {
          localStorage.removeItem("paperdesk-active-doc-id");
        }
        if (activeDocument?.id === doc.id) {
          setActiveDocument(null);
        }
        setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
        notify(`Deleted "${doc.display_name || doc.filename}".`);
      } catch (err) {
        notify(
          err instanceof Error ? err.message : "Delete failed.",
          "error"
        );
      }
    },
    [activeDocument?.id, notify]
  );

  // Draggable split-pane divider
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    isResizingRef.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isResizingRef.current || !workspaceRef.current) return;
      const rect = workspaceRef.current.getBoundingClientRect();
      const rawPct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(26, Math.min(74, Math.round(rawPct * 10) / 10));
      setPdfWidthPercent(clamped);
      localStorage.setItem("paperdesk-split-pct", String(clamped));
    };

    const onMouseUp = () => {
      isResizingRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  return (
    <div className="app-root">
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="btn-outline"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-expanded={sidebarOpen}
            title="Toggle Document Library"
          >
            {sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
            <span>Library</span>
          </button>

          <div className="brand">
            <BookOpen size={18} className="brand-icon" />
            <h1>PaperDesk</h1>
            <span className="version-tag">v0.4</span>
          </div>
        </div>

        <div className="topbar-center">
          {activeDocument && (
            <span className="active-doc-pill">
              {activeDocument.display_name || activeDocument.filename}
            </span>
          )}
        </div>

        <div className="topbar-right">
          <span className="workspace-subtitle">Math &amp; Research Workspace</span>
        </div>
      </header>

      {toast && (
        <div className={`toast-banner toast-${toast.kind}`} role="status">
          {toast.text}
        </div>
      )}

      <main className={`main-shell ${sidebarOpen ? "" : "sidebar-collapsed"}`}>
        {sidebarOpen && (
          <LibrarySidebar
            documents={documents}
            isLoading={isLoadingDocs}
            selectedDocumentId={activeDocument?.id ?? null}
            isUploading={isUploading}
            onSelectDocument={(doc) => setActiveDocument(doc)}
            onUploadFile={handleUploadFile}
            onRenameDocument={handleRenameDocument}
            onDeleteDocument={handleDeleteDocument}
          />
        )}

        <div
          ref={workspaceRef}
          className="split-workspace"
          style={{
            gridTemplateColumns: `${pdfWidthPercent}% 5px minmax(0, 1fr)`,
          }}
        >
          <PdfReaderPane
            ref={pdfReaderRef}
            activeDocument={activeDocument}
            onUploadFile={handleUploadFile}
            onQuoteToNotes={(quoted) =>
              notesEditorRef.current?.insertCitationText(quoted)
            }
            onInsertLatexToNotes={(latexSnippet) =>
              notesEditorRef.current?.insertAtEditorCursor(latexSnippet)
            }
            onNotify={notify}
          />

          <div
            className="split-resizer"
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize PDF and Notes panes"
            onMouseDown={startResize}
          />

          <NotesEditorPane
            ref={notesEditorRef}
            activeDocument={activeDocument}
            onNotify={notify}
            onJumpToCitation={(target) =>
              pdfReaderRef.current?.jumpToTarget(target)
            }
          />
        </div>
      </main>
    </div>
  );
};
