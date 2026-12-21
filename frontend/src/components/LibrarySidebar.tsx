import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  FileText,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { DocumentItem } from "../types";

interface LibrarySidebarProps {
  documents: DocumentItem[];
  isLoading: boolean;
  selectedDocumentId: string | null;
  isUploading: boolean;
  onSelectDocument: (doc: DocumentItem) => void;
  onUploadFile: (file: File) => Promise<void>;
  onRenameDocument: (documentId: string, newName: string) => Promise<void>;
  onDeleteDocument: (doc: DocumentItem) => Promise<void>;
}

function formatFileSize(bytes: number): string {
  const kb = bytes / 1024;
  if (kb >= 1024) {
    return `${(kb / 1024).toFixed(2)} MB`;
  }
  return `${kb.toFixed(1)} KB`;
}

export const LibrarySidebar: React.FC<LibrarySidebarProps> = ({
  documents,
  isLoading,
  selectedDocumentId,
  isUploading,
  onSelectDocument,
  onUploadFile,
  onRenameDocument,
  onDeleteDocument,
}) => {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredDocuments = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter(
      (d) =>
        d.display_name.toLowerCase().includes(q) ||
        d.filename.toLowerCase().includes(q)
    );
  }, [documents, query]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await onUploadFile(file);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await onUploadFile(file);
    }
  };

  const startRename = (doc: DocumentItem) => {
    setEditingId(doc.id);
    setEditDraft(doc.display_name || doc.filename);
  };

  const commitRename = async (docId: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    await onRenameDocument(docId, trimmed);
    setEditingId(null);
  };

  return (
    <aside
      className={`library-sidebar ${isDragOver ? "drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      <div className="sidebar-header">
        <h2>My Library</h2>
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={isUploading}
          onClick={() => fileInputRef.current?.click()}
          title="Upload PDF document"
        >
          <Upload size={13} />
          <span>{isUploading ? "Uploading..." : "Upload PDF"}</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          hidden
          onChange={handleFileChange}
        />
      </div>

      <div className="sidebar-search">
        <Search size={14} className="search-icon" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search library..."
          aria-label="Search documents"
        />
        {query && (
          <button
            type="button"
            className="icon-btn-ghost"
            onClick={() => setQuery("")}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="document-list">
        {isLoading ? (
          <p className="sidebar-empty">Loading documents...</p>
        ) : documents.length === 0 ? (
          <div className="sidebar-empty-box">
            <FileText size={24} />
            <p>Your library is empty.</p>
            <span>Drop a PDF here or click Upload PDF.</span>
          </div>
        ) : filteredDocuments.length === 0 ? (
          <p className="sidebar-empty">No matching documents.</p>
        ) : (
          filteredDocuments.map((doc) => {
            const isSelected = doc.id === selectedDocumentId;
            const isEditing = editingId === doc.id;
            const isConfirmingDelete = deletingId === doc.id;

            return (
              <div
                key={doc.id}
                className={`doc-card ${isSelected ? "active" : ""}`}
              >
                {isEditing ? (
                  <form
                    className="doc-rename-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void commitRename(doc.id);
                    }}
                  >
                    <input
                      type="text"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      autoFocus
                      maxLength={255}
                    />
                    <button
                      type="submit"
                      className="icon-btn"
                      title="Save name"
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setEditingId(null)}
                      title="Cancel"
                    >
                      <X size={13} />
                    </button>
                  </form>
                ) : isConfirmingDelete ? (
                  <div className="doc-delete-confirm">
                    <span>Delete PDF &amp; notes?</span>
                    <div className="doc-delete-actions">
                      <button
                        type="button"
                        className="btn-danger-xs"
                        onClick={async () => {
                          setDeletingId(null);
                          await onDeleteDocument(doc);
                        }}
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        className="btn-ghost-xs"
                        onClick={() => setDeletingId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="doc-select-btn"
                      onClick={() => onSelectDocument(doc)}
                    >
                      <FileText size={15} className="doc-icon" />
                      <div className="doc-info">
                        <span className="doc-title">
                          {doc.display_name || doc.filename}
                        </span>
                        <span className="doc-meta">
                          {formatFileSize(doc.file_size)}
                        </span>
                      </div>
                    </button>
                    <div className="doc-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Rename document"
                        onClick={() => startRename(doc)}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Delete document"
                        onClick={() => setDeletingId(doc.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
