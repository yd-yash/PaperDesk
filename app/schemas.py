from typing import Optional
from pydantic import BaseModel, Field


class DocumentSummary(BaseModel):
    id: str
    filename: str
    display_name: str
    file_size: int
    uploaded_at: str


class DocumentListResponse(BaseModel):
    documents: list[DocumentSummary]
    total: int


class RenameDocumentRequest(BaseModel):
    display_name: str


class SaveNotesRequest(BaseModel):
    content: str


class NotesResponse(BaseModel):
    document_id: str
    content: str
    updated_at: Optional[str] = None


class ExportPdfRequest(BaseModel):
    content: Optional[str] = None
    title: Optional[str] = None


class CreateBookmarkRequest(BaseModel):
    page_number: int = Field(..., ge=1)
    label: str


class RenameBookmarkRequest(BaseModel):
    label: str


class BookmarkSummary(BaseModel):
    id: int
    document_id: str
    page_number: int
    label: str
    created_at: str


class BookmarkListResponse(BaseModel):
    bookmarks: list[BookmarkSummary]
    total: int
