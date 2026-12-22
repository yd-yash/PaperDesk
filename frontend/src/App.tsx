import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  HardDrive,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  User as UserIcon,
} from "lucide-react";
import {
  deleteDocument,
  fetchAuthStatus,
  fetchDocuments,
  logoutAccount,
  renameDocument,
  uploadDocument,
} from "./api";
import { AuthScreen } from "./components/AuthScreen";
import { LibrarySidebar } from "./components/LibrarySidebar";
import {
  NotesEditorPane,
  type NotesEditorHandle,
} from "./components/NotesEditorPane";
import {
  PdfReaderPane,
  type PdfReaderHandle,
} from "./components/PdfReaderPane";
import type { AuthStatus, DocumentItem } from "./types";

interface ToastMessage {
  id: number;
  text: string;
  kind: "info" | "error";
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const App: React.FC = () => {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);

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

  const activeDocStorageKey = useCallback((userId?: string | null) => {
    if (!userId || userId === "local") return "paperdesk-active-doc-id";
    return `paperdesk-active-doc-id-${userId}`;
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

  const refreshAuthAndLibrary = useCallback(async () => {
    setIsCheckingAuth(true);
    try {
      const status = await fetchAuthStatus();
      setAuthStatus(status);
      if (status.authenticated) {
        const list = await loadLibrary();
        const key = activeDocStorageKey(status.user?.id);
        const lastDocId = localStorage.getItem(key);
        if (lastDocId) {
          const found = list.find((d) => d.id === lastDocId);
          setActiveDocument(found ?? null);
        } else {
          setActiveDocument(null);
        }
      } else {
        setDocuments([]);
        setActiveDocument(null);
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Unable to connect to server.",
        "error"
      );
    } finally {
      setIsCheckingAuth(false);
    }
  }, [activeDocStorageKey, loadLibrary, notify]);

  useEffect(() => {
    void refreshAuthAndLibrary();
  }, [refreshAuthAndLibrary]);

  useEffect(() => {
    if (activeDocument && authStatus?.authenticated) {
      localStorage.setItem(
        activeDocStorageKey(authStatus.user?.id),
        activeDocument.id
      );
    }
  }, [activeDocStorageKey, activeDocument, authStatus]);

  const refreshQuotas = useCallback(async () => {
    try {
      const latest = await fetchAuthStatus();
      setAuthStatus(latest);
    } catch {
      // ignore transient quota refresh error
    }
  }, []);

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
        const [list] = await Promise.all([loadLibrary(), refreshQuotas()]);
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
    [loadLibrary, notify, refreshQuotas]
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
        const key = activeDocStorageKey(authStatus?.user?.id);
        if (localStorage.getItem(key) === doc.id) {
          localStorage.removeItem(key);
        }
        if (activeDocument?.id === doc.id) {
          setActiveDocument(null);
        }
        setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
        void refreshQuotas();
        notify(`Deleted "${doc.display_name || doc.filename}".`);
      } catch (err) {
        notify(
          err instanceof Error ? err.message : "Delete failed.",
          "error"
        );
      }
    },
    [activeDocStorageKey, activeDocument?.id, authStatus?.user?.id, notify, refreshQuotas]
  );

  const handleLogout = async () => {
    try {
      await notesEditorRef.current?.flushPendingSave();
      await logoutAccount();
      setActiveDocument(null);
      setDocuments([]);
      await refreshAuthAndLibrary();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Sign out failed.",
        "error"
      );
    }
  };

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

  if (isCheckingAuth && !authStatus) {
    return (
      <div className="auth-screen">
        <p className="sidebar-empty">Loading PaperDesk workspace...</p>
      </div>
    );
  }

  if (authStatus?.auth_mode === "multi_user" && !authStatus.authenticated) {
    return <AuthScreen onAuthenticated={refreshAuthAndLibrary} />;
  }

  const quota = authStatus?.quotas;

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
            <span className="version-tag">v1.0</span>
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
          {quota && quota.user_storage_quota_bytes > 0 && (
            <span className="quota-pill" title="Account PDF storage usage">
              <HardDrive size={12} />
              <span>
                {formatMB(quota.used_storage_bytes)} /{" "}
                {formatMB(quota.user_storage_quota_bytes)}
              </span>
            </span>
          )}

          {authStatus?.auth_mode === "multi_user" && authStatus.user ? (
            <div className="account-bar">
              <span className="account-name" title={authStatus.user.email}>
                <UserIcon size={13} />
                <span>{authStatus.user.display_name}</span>
              </span>
              <button
                type="button"
                className="btn-outline btn-xs"
                onClick={() => void handleLogout()}
                title="Sign out"
              >
                <LogOut size={12} />
                <span>Sign Out</span>
              </button>
            </div>
          ) : authStatus?.auth_mode === "browser_only" ? (
            <span
              className="quota-pill"
              title="All PDFs, highlights, and notes stay private inside your browser's local IndexedDB storage"
            >
              <HardDrive size={12} />
              <span>
                Browser Storage
                {quota && quota.used_storage_bytes > 0
                  ? ` · ${formatMB(quota.used_storage_bytes)}`
                  : " · Local & Private"}
              </span>
            </span>
          ) : (
            <span className="workspace-subtitle">Math &amp; Research Workspace</span>
          )}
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
