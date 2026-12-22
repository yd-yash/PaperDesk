export interface DocumentItem {
  id: string;
  filename: string;
  display_name: string;
  file_size: number;
  uploaded_at: string;
}

export interface BookmarkItem {
  id: number;
  document_id: string;
  page_number: number;
  label: string;
  created_at: string;
}

export type HighlightColor = "yellow" | "green" | "blue" | "pink";
export type AnnotationKind = "text" | "area";

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AnnotationItem {
  id: number;
  document_id: string;
  page_number: number;
  kind: AnnotationKind;
  color: HighlightColor;
  rects: NormalizedRect[];
  selected_text: string;
  comment: string;
  created_at: string;
}

export interface LatexOcrResult {
  latex: string;
  ocr_latex: string;
  text_latex: string;
  recommended_source: "ocr" | "text";
  elapsed_ms: number;
}

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
}

export interface QuotaInfo {
  max_upload_bytes: number;
  user_storage_quota_bytes: number;
  used_storage_bytes: number;
}

export interface AuthStatus {
  auth_mode: "local" | "multi_user" | "browser_only";
  authenticated: boolean;
  user: AuthUser | null;
  quotas: QuotaInfo | null;
}

export interface NotesData {
  document_id: string;
  content: string;
  updated_at: string | null;
}

export type EditorViewMode = "edit" | "split" | "preview";

export type SaveStatus =
  | "idle"
  | "loading"
  | "saving"
  | "saved"
  | "unsaved"
  | "error";
