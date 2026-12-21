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
