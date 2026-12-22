import type {
  AnnotationItem,
  AnnotationKind,
  BookmarkItem,
  DocumentItem,
  HighlightColor,
  NormalizedRect,
  NotesData,
} from "../types";

const DB_NAME = "paperdesk_browser_db";
const DB_VERSION = 1;

interface PdfBlobRecord {
  document_id: string;
  blob: Blob;
}

const blobUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;

function openBrowserDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains("documents")) {
        db.createObjectStore("documents", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("pdf_blobs")) {
        db.createObjectStore("pdf_blobs", { keyPath: "document_id" });
      }
      if (!db.objectStoreNames.contains("notes")) {
        db.createObjectStore("notes", { keyPath: "document_id" });
      }
      if (!db.objectStoreNames.contains("bookmarks")) {
        const bmStore = db.createObjectStore("bookmarks", {
          keyPath: "id",
          autoIncrement: true,
        });
        bmStore.createIndex("by_doc", "document_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("annotations")) {
        const annStore = db.createObjectStore("annotations", {
          keyPath: "id",
          autoIncrement: true,
        });
        annStore.createIndex("by_doc", "document_id", { unique: false });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Unable to open IndexedDB."));
  });

  return dbPromise;
}

function reqToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed."));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted."));
  });
}

export async function idbListDocuments(): Promise<DocumentItem[]> {
  const db = await openBrowserDb();
  const tx = db.transaction("documents", "readonly");
  const all = (await reqToPromise(
    tx.objectStore("documents").getAll()
  )) as DocumentItem[];
  return all.sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
}

export async function idbUploadDocument(file: File): Promise<{
  document_id: string;
  filename: string;
  display_name: string;
  file_size: number;
}> {
  if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
    throw new Error("Only PDF files are allowed.");
  }

  const headBuf = await file.slice(0, 16).arrayBuffer();
  const headStr = new TextDecoder("latin1").decode(headBuf).trimStart();
  if (!headStr.startsWith("%PDF-")) {
    throw new Error("Uploaded file is not a valid PDF document.");
  }

  const documentId = crypto.randomUUID();
  const uploadedAt = new Date().toISOString();
  const docRecord: DocumentItem = {
    id: documentId,
    filename: file.name,
    display_name: file.name,
    file_size: file.size,
    uploaded_at: uploadedAt,
  };
  const blobRecord: PdfBlobRecord = {
    document_id: documentId,
    blob: new Blob([await file.arrayBuffer()], { type: "application/pdf" }),
  };

  const db = await openBrowserDb();
  const tx = db.transaction(["documents", "pdf_blobs"], "readwrite");
  tx.objectStore("documents").put(docRecord);
  tx.objectStore("pdf_blobs").put(blobRecord);
  await txDone(tx);

  return {
    document_id: documentId,
    filename: file.name,
    display_name: file.name,
    file_size: file.size,
  };
}

export async function idbRenameDocument(
  documentId: string,
  displayName: string
): Promise<{ document_id: string; display_name: string }> {
  const trimmed = displayName.trim();
  if (!trimmed) throw new Error("Display name cannot be empty.");
  if (trimmed.length > 255) {
    throw new Error("Display name must be 255 characters or fewer.");
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error("Display name cannot contain path separators.");
  }

  const db = await openBrowserDb();
  const tx = db.transaction("documents", "readwrite");
  const store = tx.objectStore("documents");
  const existing = (await reqToPromise(store.get(documentId))) as
    | DocumentItem
    | undefined;
  if (!existing) throw new Error("Document not found.");

  existing.display_name = trimmed;
  store.put(existing);
  await txDone(tx);

  return { document_id: documentId, display_name: trimmed };
}

export async function idbDeleteDocument(documentId: string): Promise<void> {
  const cachedUrl = blobUrlCache.get(documentId);
  if (cachedUrl) {
    URL.revokeObjectURL(cachedUrl);
    blobUrlCache.delete(documentId);
  }

  const db = await openBrowserDb();
  const tx = db.transaction(
    ["documents", "pdf_blobs", "notes", "bookmarks", "annotations"],
    "readwrite"
  );
  tx.objectStore("documents").delete(documentId);
  tx.objectStore("pdf_blobs").delete(documentId);
  tx.objectStore("notes").delete(documentId);

  const bmStore = tx.objectStore("bookmarks");
  const bms = (await reqToPromise(
    bmStore.index("by_doc").getAllKeys(documentId)
  )) as IDBValidKey[];
  for (const key of bms) bmStore.delete(key);

  const annStore = tx.objectStore("annotations");
  const anns = (await reqToPromise(
    annStore.index("by_doc").getAllKeys(documentId)
  )) as IDBValidKey[];
  for (const key of anns) annStore.delete(key);

  await txDone(tx);
}

export async function idbResolveDocumentUrl(documentId: string): Promise<string> {
  const cached = blobUrlCache.get(documentId);
  if (cached) return cached;

  const db = await openBrowserDb();
  const tx = db.transaction("pdf_blobs", "readonly");
  const rec = (await reqToPromise(
    tx.objectStore("pdf_blobs").get(documentId)
  )) as PdfBlobRecord | undefined;

  if (!rec?.blob) {
    throw new Error("PDF file not found in browser storage.");
  }

  const url = URL.createObjectURL(rec.blob);
  blobUrlCache.set(documentId, url);
  return url;
}

export async function idbGetTotalUsedBytes(): Promise<number> {
  const docs = await idbListDocuments();
  return docs.reduce((acc, d) => acc + (d.file_size || 0), 0);
}

export async function idbGetNotes(documentId: string): Promise<NotesData> {
  const db = await openBrowserDb();
  const tx = db.transaction("notes", "readonly");
  const rec = (await reqToPromise(tx.objectStore("notes").get(documentId))) as
    | NotesData
    | undefined;
  return (
    rec ?? {
      document_id: documentId,
      content: "",
      updated_at: null,
    }
  );
}

export async function idbSaveNotes(
  documentId: string,
  content: string
): Promise<{ updated_at: string }> {
  const updated_at = new Date().toISOString();
  const db = await openBrowserDb();
  const tx = db.transaction("notes", "readwrite");
  tx.objectStore("notes").put({
    document_id: documentId,
    content,
    updated_at,
  });
  await txDone(tx);
  return { updated_at };
}

export async function idbListBookmarks(documentId: string): Promise<BookmarkItem[]> {
  const db = await openBrowserDb();
  const tx = db.transaction("bookmarks", "readonly");
  const items = (await reqToPromise(
    tx.objectStore("bookmarks").index("by_doc").getAll(documentId)
  )) as BookmarkItem[];
  return items.sort((a, b) => a.page_number - b.page_number);
}

export async function idbCreateBookmark(
  documentId: string,
  pageNumber: number,
  label: string
): Promise<BookmarkItem> {
  const trimmed = label.trim();
  if (!trimmed) throw new Error("Bookmark label cannot be empty.");

  const existing = await idbListBookmarks(documentId);
  if (existing.some((b) => b.page_number === pageNumber)) {
    throw new Error("This page is already bookmarked.");
  }

  const created_at = new Date().toISOString();
  const db = await openBrowserDb();
  const tx = db.transaction("bookmarks", "readwrite");
  const id = (await reqToPromise(
    tx.objectStore("bookmarks").add({
      document_id: documentId,
      page_number: pageNumber,
      label: trimmed,
      created_at,
    })
  )) as number;
  await txDone(tx);

  return {
    id,
    document_id: documentId,
    page_number: pageNumber,
    label: trimmed,
    created_at,
  };
}

export async function idbRenameBookmark(
  bookmarkId: number,
  label: string
): Promise<void> {
  const trimmed = label.trim();
  if (!trimmed) throw new Error("Bookmark label cannot be empty.");

  const db = await openBrowserDb();
  const tx = db.transaction("bookmarks", "readwrite");
  const store = tx.objectStore("bookmarks");
  const existing = (await reqToPromise(store.get(bookmarkId))) as
    | BookmarkItem
    | undefined;
  if (!existing) throw new Error("Bookmark not found.");
  existing.label = trimmed;
  store.put(existing);
  await txDone(tx);
}

export async function idbDeleteBookmark(bookmarkId: number): Promise<void> {
  const db = await openBrowserDb();
  const tx = db.transaction("bookmarks", "readwrite");
  tx.objectStore("bookmarks").delete(bookmarkId);
  await txDone(tx);
}

export async function idbListAnnotations(
  documentId: string
): Promise<AnnotationItem[]> {
  const db = await openBrowserDb();
  const tx = db.transaction("annotations", "readonly");
  const items = (await reqToPromise(
    tx.objectStore("annotations").index("by_doc").getAll(documentId)
  )) as AnnotationItem[];
  return items.sort((a, b) => a.page_number - b.page_number || a.id - b.id);
}

export async function idbCreateAnnotation(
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
  const created_at = new Date().toISOString();
  const base = {
    document_id: documentId,
    page_number: payload.page_number,
    kind: payload.kind,
    color: payload.color,
    rects: payload.rects,
    selected_text: (payload.selected_text ?? "").trim(),
    comment: (payload.comment ?? "").trim(),
    created_at,
  };

  const db = await openBrowserDb();
  const tx = db.transaction("annotations", "readwrite");
  const store = tx.objectStore("annotations");

  let assignedId: number;
  if (payload.restore_id !== undefined) {
    const taken = await reqToPromise(store.get(payload.restore_id));
    if (!taken) {
      store.put({ ...base, id: payload.restore_id });
      assignedId = payload.restore_id;
    } else {
      assignedId = (await reqToPromise(store.add(base))) as number;
    }
  } else {
    assignedId = (await reqToPromise(store.add(base))) as number;
  }

  await txDone(tx);
  return { ...base, id: assignedId };
}

export async function idbUpdateAnnotation(
  annotationId: number,
  payload: { color?: HighlightColor; comment?: string }
): Promise<AnnotationItem> {
  const db = await openBrowserDb();
  const tx = db.transaction("annotations", "readwrite");
  const store = tx.objectStore("annotations");
  const existing = (await reqToPromise(store.get(annotationId))) as
    | AnnotationItem
    | undefined;
  if (!existing) throw new Error("Highlight not found.");

  if (payload.color !== undefined) existing.color = payload.color;
  if (payload.comment !== undefined) existing.comment = payload.comment.trim();
  store.put(existing);
  await txDone(tx);
  return existing;
}

export async function idbDeleteAnnotation(annotationId: number): Promise<void> {
  const db = await openBrowserDb();
  const tx = db.transaction("annotations", "readwrite");
  tx.objectStore("annotations").delete(annotationId);
  await txDone(tx);
}
