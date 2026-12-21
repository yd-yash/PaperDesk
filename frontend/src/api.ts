import type {
  AnnotationItem,
  AnnotationKind,
  AuthStatus,
  AuthUser,
  BookmarkItem,
  DocumentItem,
  HighlightColor,
  LatexOcrResult,
  NormalizedRect,
  NotesData,
} from "./types";

async function parseJsonOrThrow<T>(response: Response, fallbackError: string): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      (data && typeof data.error === "string" && data.error) ||
      (data && typeof data.detail === "string" && data.detail) ||
      fallbackError;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchDocuments(): Promise<DocumentItem[]> {
  const res = await fetch("/api/documents");
  const data = await parseJsonOrThrow<{ documents: DocumentItem[]; total: number }>(
    res,
    "Unable to fetch documents."
  );
  return data.documents;
}

export async function uploadDocument(file: File): Promise<{
  document_id: string;
  filename: string;
  display_name: string;
  file_size: number;
}> {
  const formData = new FormData();
  formData.append("pdf", file);
  const res = await fetch("/api/documents", {
    method: "POST",
    body: formData,
  });
  return parseJsonOrThrow(res, "Unable to upload PDF.");
}

export async function renameDocument(
  documentId: string,
  displayName: string
): Promise<{ document_id: string; display_name: string }> {
  const res = await fetch(`/api/documents/${documentId}/rename`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ display_name: displayName }),
  });
  return parseJsonOrThrow(res, "Unable to rename document.");
}

export async function deleteDocument(documentId: string): Promise<void> {
  const res = await fetch(`/api/documents/${documentId}`, {
    method: "DELETE",
  });
  await parseJsonOrThrow(res, "Unable to delete document.");
}

export function getDocumentFileUrl(documentId: string): string {
  return `/api/documents/${documentId}/file`;
}

export async function fetchNotes(documentId: string): Promise<NotesData> {
  const res = await fetch(`/api/documents/${documentId}/notes`);
  return parseJsonOrThrow<NotesData>(res, "Unable to load notes.");
}

export async function saveNotes(
  documentId: string,
  content: string
): Promise<{ updated_at: string }> {
  const res = await fetch(`/api/documents/${documentId}/notes`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  return parseJsonOrThrow(res, "Unable to save notes.");
}

export async function exportNotesPdf(
  documentId: string,
  content: string,
  title: string
): Promise<Blob> {
  const res = await fetch(`/api/documents/${documentId}/notes/export/pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, title }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || err.detail || "Unable to export PDF.");
  }
  return res.blob();
}

export async function fetchBookmarks(documentId: string): Promise<BookmarkItem[]> {
  const res = await fetch(`/api/documents/${documentId}/bookmarks`);
  const data = await parseJsonOrThrow<{ bookmarks: BookmarkItem[]; total: number }>(
    res,
    "Unable to load bookmarks."
  );
  return data.bookmarks;
}

export async function createBookmark(
  documentId: string,
  pageNumber: number,
  label: string
): Promise<BookmarkItem> {
  const res = await fetch(`/api/documents/${documentId}/bookmarks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ page_number: pageNumber, label }),
  });
  const data = await parseJsonOrThrow<{ bookmark: BookmarkItem }>(
    res,
    "Unable to create bookmark."
  );
  return data.bookmark;
}

export async function renameBookmark(
  bookmarkId: number,
  label: string
): Promise<void> {
  const res = await fetch(`/api/bookmarks/${bookmarkId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label }),
  });
  await parseJsonOrThrow(res, "Unable to rename bookmark.");
}

export async function deleteBookmark(bookmarkId: number): Promise<void> {
  const res = await fetch(`/api/bookmarks/${bookmarkId}`, {
    method: "DELETE",
  });
  await parseJsonOrThrow(res, "Unable to delete bookmark.");
}

export async function fetchAnnotations(documentId: string): Promise<AnnotationItem[]> {
  const res = await fetch(`/api/documents/${documentId}/annotations`);
  const data = await parseJsonOrThrow<{ annotations: AnnotationItem[]; total: number }>(
    res,
    "Unable to load highlights."
  );
  return data.annotations;
}

export async function createAnnotation(
  documentId: string,
  payload: {
    page_number: number;
    kind: AnnotationKind;
    color: HighlightColor;
    rects: NormalizedRect[];
    selected_text?: string;
    comment?: string;
    restore_id?: number;
  }
): Promise<AnnotationItem> {
  const res = await fetch(`/api/documents/${documentId}/annotations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ annotation: AnnotationItem }>(
    res,
    "Unable to save highlight."
  );
  return data.annotation;
}

export async function updateAnnotation(
  annotationId: number,
  payload: { color?: HighlightColor; comment?: string }
): Promise<AnnotationItem> {
  const res = await fetch(`/api/annotations/${annotationId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ annotation: AnnotationItem }>(
    res,
    "Unable to update highlight."
  );
  return data.annotation;
}

export async function deleteAnnotation(annotationId: number): Promise<void> {
  const res = await fetch(`/api/annotations/${annotationId}`, {
    method: "DELETE",
  });
  await parseJsonOrThrow(res, "Unable to delete highlight.");
}

export async function extractLatexFromPdf(params: {
  imageBlob?: Blob | null;
  selectedText?: string;
  mode?: "auto" | "ocr" | "text";
}): Promise<LatexOcrResult> {
  const form = new FormData();
  if (params.imageBlob) {
    form.append("image", params.imageBlob, "snip.png");
  }
  if (params.selectedText) {
    form.append("selected_text", params.selectedText);
  }
  form.append("mode", params.mode ?? "auto");

  const res = await fetch("/api/ocr/latex", {
    method: "POST",
    body: form,
  });
  return parseJsonOrThrow<LatexOcrResult>(
    res,
    "Unable to convert selection to LaTeX."
  );
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch("/api/auth/me", { credentials: "same-origin" });
  return parseJsonOrThrow<AuthStatus>(res, "Unable to check authentication status.");
}

export async function registerAccount(params: {
  email: string;
  display_name: string;
  password: string;
}): Promise<AuthUser> {
  const res = await fetch("/api/auth/register", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ user: AuthUser }>(
    res,
    "Unable to create account."
  );
  return data.user;
}

export async function loginAccount(params: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ user: AuthUser }>(
    res,
    "Invalid email or password."
  );
  return data.user;
}

export async function logoutAccount(): Promise<void> {
  const res = await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  await parseJsonOrThrow(res, "Unable to sign out.");
}
