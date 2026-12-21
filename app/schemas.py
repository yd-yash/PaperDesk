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


class NormalizedRect(BaseModel):
    x: float = Field(..., ge=0.0, le=1.0)
    y: float = Field(..., ge=0.0, le=1.0)
    w: float = Field(..., gt=0.0, le=1.0)
    h: float = Field(..., gt=0.0, le=1.0)


class CreateAnnotationRequest(BaseModel):
    page_number: int = Field(..., ge=1)
    kind: str = Field(default="text", pattern="^(text|area)$")
    color: str = Field(default="yellow", pattern="^(yellow|green|blue|pink)$")
    rects: list[NormalizedRect] = Field(..., min_length=1, max_length=200)
    selected_text: str = ""
    comment: str = ""
    restore_id: Optional[int] = Field(default=None, ge=1)


class UpdateAnnotationRequest(BaseModel):
    color: Optional[str] = Field(default=None, pattern="^(yellow|green|blue|pink)$")
    comment: Optional[str] = None


class AnnotationSummary(BaseModel):
    id: int
    document_id: str
    page_number: int
    kind: str
    color: str
    rects: list[NormalizedRect]
    selected_text: str
    comment: str
    created_at: str


class AnnotationListResponse(BaseModel):
    annotations: list[AnnotationSummary]
    total: int


class RegisterUserRequest(BaseModel):
    email: str
    display_name: str
    password: str


class LoginUserRequest(BaseModel):
    email: str
    password: str


class UserPublic(BaseModel):
    id: str
    email: str
    display_name: str


class QuotaInfo(BaseModel):
    max_upload_bytes: int
    user_storage_quota_bytes: int
    used_storage_bytes: int


class AuthStatusResponse(BaseModel):
    auth_mode: str
    authenticated: bool
    user: Optional[UserPublic] = None
    quotas: Optional[QuotaInfo] = None
