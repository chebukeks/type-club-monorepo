from datetime import datetime
from typing import Annotated, Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator


import re


def check_password_strength(v: str) -> str:
    if len(v) < 8:
        raise ValueError("Password must be at least 8 characters")
    if len(v) > 128:
        raise ValueError("Password must be at most 128 characters")
    has_letter = any(c.isalpha() for c in v)
    has_digit = any(c.isdigit() for c in v)
    if not (has_letter and has_digit):
        raise ValueError("Password must contain at least one letter and one digit")
    weak = {"password", "12345678", "qwerty123", "password1", "abc12345", "123456789"}
    if v.lower() in weak:
        raise ValueError("This password is too common")
    return v


# ── Auth ──

class RegisterRequest(BaseModel):
    nickname: str
    email: EmailStr
    password: str
    confirm_password: str

    @field_validator("nickname")
    @classmethod
    def validate_nickname(cls, v: str) -> str:
        v = v.strip()
        if not v or len(v) < 2:
            raise ValueError("Nickname must be at least 2 characters")
        if len(v) > 30:
            raise ValueError("Nickname must be at most 30 characters")
        if not re.match(r"^[a-zA-Z0-9_-]+$", v):
            raise ValueError("Nickname can only contain Latin letters, numbers, underscores and hyphens")
        return v

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower() if v else v

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        return check_password_strength(v)

    @field_validator("confirm_password")
    @classmethod
    def passwords_match(cls, v: str, info) -> str:
        if "password" in info.data and v != info.data["password"]:
            raise ValueError("Passwords do not match")
        return v


class LoginRequest(BaseModel):
    # Keep the existing wire field for web and desktop clients.
    email: EmailStr | Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{2,30}$")]
    password: str
    remember_me: bool = True

    @field_validator("email", mode="before")
    @classmethod
    def trim_identifier(cls, value):
        return value.strip() if isinstance(value, str) else value


class AuthSessionResponse(BaseModel):
    last_sync: datetime | None = None
    connections: int | None = None
    id: str
    ip_address: str | None
    operating_system: str
    client_type: str
    created_at: datetime
    current: bool


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: Optional[str] = None
    token_type: str = "bearer"
    expires_in: Optional[int] = None


class RefreshRequest(BaseModel):
    refresh_token: str


class UserResponse(BaseModel):
    id: int
    nickname: str
    email: str
    email_verified: bool
    can_participate: bool
    instance_owner: bool = False
    trusted_author: bool = False
    role: str
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class UpdateProfileRequest(BaseModel):
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    old_password: Optional[str] = None
    password: Optional[str] = None
    confirm_password: Optional[str] = None

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, v: str | None) -> str | None:
        if v is not None and v != "" and not v.startswith("/uploads/"):
            raise ValueError("Avatar URL must start with /uploads/")
        return v

    @field_validator("nickname")
    @classmethod
    def validate_nickname_update(cls, v: str | None) -> str | None:
        if v is not None:
            v = v.strip()
            if not v or len(v) < 2:
                raise ValueError("Nickname must be at least 2 characters")
            if len(v) > 30:
                raise ValueError("Nickname must be at most 30 characters")
            if not re.match(r"^[a-zA-Z0-9_-]+$", v):
                raise ValueError("Nickname can only contain Latin letters, numbers, underscores and hyphens")
        return v

    @field_validator("password")
    @classmethod
    def validate_password_update(cls, v: str | None) -> str | None:
        if v is not None:
            return check_password_strength(v)
        return v

    @field_validator("confirm_password")
    @classmethod
    def passwords_match_if_present(cls, v: str | None, info) -> str | None:
        if v is not None and info.data.get("password") != v:
            raise ValueError("Passwords do not match")
        return v


# ── Email verification / password reset ──

class VerifyEmailRequest(BaseModel):
    code: Optional[str] = None
    token: Optional[str] = None
    email: Optional[EmailStr] = None

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: Optional[str]) -> Optional[str]:
        return v.strip().lower() if v else v


class ResendVerificationResponse(BaseModel):
    message: str


class PasswordSaved(BaseModel):
    message: str
    activated_email: str | None = None
    activated_nickname: str | None = None


class ForgotPasswordRequest(BaseModel):
    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower() if v else v


class ForgotPasswordResponse(BaseModel):
    message: str


class ResetPasswordRequest(BaseModel):
    token: str
    password: str
    confirm_password: str

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        return check_password_strength(v)

    @field_validator("confirm_password")
    @classmethod
    def passwords_match(cls, v: str, info) -> str:
        if "password" in info.data and v != info.data["password"]:
            raise ValueError("Passwords do not match")
        return v


# ── Articles ──

class PublicationOptions(BaseModel):
    auto_update: bool = True
    download_roles: list[Literal["co_author", "editor", "reader"]]
    checkbox_mode: Literal["disabled", "temporary", "persistent", "document"]


class ArticleSuggestionRequest(BaseModel):
    model_config = {"extra": "forbid"}

    target_text: str = Field(max_length=4000)
    replacement_text: str = Field(max_length=4000)
    comment: str | None = Field(default=None, max_length=2000)


class TaskStateRequest(BaseModel):
    task_id: str = Field(max_length=40, pattern=r"^\d+:\d+:\d+$")
    checked: bool


class ArticleCreateRequest(BaseModel):
    title: str
    content: str = ""
    slug: Optional[str] = None
    access_state: Literal["private", "link", "public"] = "private"
    publication: PublicationOptions | None = None


class PublicationVersion(BaseModel):
    publication_updated_at: datetime | None
    auto_update: bool


class PublicationSnapshot(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    content: str


class RestorePublication(BaseModel):
    working_content: str
    published_content: str


class ArticleUpdateRequest(BaseModel):
    publication_project: int | None = None
    expected_access: Literal["private", "link", "public"] | None = None
    publish_snapshot: PublicationSnapshot | None = None
    title: Optional[str] = None
    content: Optional[str] = None
    access_state: Optional[str] = None
    slug: Optional[str] = None
    publication: PublicationOptions | None = None

    @field_validator("access_state")
    @classmethod
    def valid_state(cls, v: str | None) -> str | None:
        if v is not None and v not in ("private", "link", "public", "blocked"):
            raise ValueError("Invalid access_state")
        return v


class ArticleResponse(BaseModel):
    shared_tasks: dict[str, bool] | None = None
    published_snapshot: PublicationSnapshot | None = None
    publication_status: Literal["draft", "published", "changed", "withdrawn", "blocked"] | None = None
    publication_updated_at: datetime | None = None
    can_rename: bool | None = None
    id: int
    author_id: int
    title: str
    content: str
    access_state: str
    slug: str
    publication: PublicationOptions
    can_download: bool = False
    view_count: int = 0
    like_count: int = 0
    comment_count: int = 0
    liked_by_user: bool = False
    created_at: datetime
    updated_at: datetime
    published_at: datetime | None = None
    author_nickname: Optional[str] = None

    model_config = {"from_attributes": True}


class ArticleListItem(BaseModel):
    id: int
    title: str
    access_state: str
    slug: str
    author_nickname: str
    cover_url: str | None = None
    project_id: int | None = None
    project_name: str | None = None
    view_count: int = 0
    like_count: int = 0
    comment_count: int = 0
    created_at: datetime
    updated_at: datetime
    published_at: datetime | None = None
    my_roles: Optional[list[str]] = None
    can_download: bool = False

    model_config = {"from_attributes": True}


class UserSuggestion(BaseModel):
    id: int
    nickname: str

    model_config = {"from_attributes": True}


# ── Images ──

class UploadImageFromUrlRequest(BaseModel):
    url: str

class ArticleImageResponse(BaseModel):
    id: int
    url: str
    filename: str
    file_size: int
    created_at: datetime

    model_config = {"from_attributes": True}


# ── Moderation ──

class ModerateRequest(BaseModel):
    action: str

    @field_validator("action")
    @classmethod
    def valid_action(cls, v: str) -> str:
        if v not in ("block", "unblock"):
            raise ValueError("Action must be 'block' or 'unblock'")
        return v


class ModerateResponse(BaseModel):
    message: str


# ── Comments ──

class CommentCreateRequest(BaseModel):
    reply_to_id: Optional[int] = Field(default=None, gt=0)
    content: str

    @field_validator("content")
    @classmethod
    def content_not_empty(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Comment cannot be empty")
        if len(v) > 5000:
            raise ValueError("Comment is too long (max 5000 characters)")
        return v


class CommentUpdateRequest(BaseModel):
    content: str

    @field_validator("content")
    @classmethod
    def content_not_empty(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Comment cannot be empty")
        if len(v) > 5000:
            raise ValueError("Comment is too long (max 5000 characters)")
        return v


class ReplyPreview(BaseModel):
    id: int
    nickname: str
    text: str


class CommentResponse(BaseModel):
    reply_to: Optional[ReplyPreview] = None
    id: int
    article_id: int
    user_id: int
    author_nickname: str
    content: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ── Likes ──

class LikeResponse(BaseModel):
    liked: bool
    count: int


# ── Views ──

class ViewResponse(BaseModel):
    count: int


# ── User Profile ──

class UserProfileResponse(BaseModel):
    id: int
    nickname: str
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    role: str
    article_count: int = 0
    total_views: int = 0
    total_likes: int = 0
    created_at: datetime

    model_config = {"from_attributes": True}


# ── Collaboration ──

VALID_ROLES = ("editor", "co_author")


class InviteCollaboratorRequest(BaseModel):
    nickname: str
    role: str

    @field_validator("role")
    @classmethod
    def valid_role(cls, v: str) -> str:
        if v not in VALID_ROLES:
            raise ValueError("Role must be 'editor' or 'co_author'")
        return v


class CollaboratorResponse(BaseModel):
    id: int
    user_id: int
    nickname: str
    role: str
    source: str
    invited_at: datetime
    accepted: bool

    model_config = {"from_attributes": True}


class ShareLinkResponse(BaseModel):
    token: str
    url: str
    role: str
    authenticated_only: bool


class CollaborationInvitation(BaseModel):
    article_id: int
    article_title: str
    author_nickname: str
    role: str
    authenticated_only: bool = True
    already_joined: bool = False


class GuestCollaboration(BaseModel):
    article_id: int
    id: int
    token: str
    nickname: str
    role: Literal["editor", "co_author"]


class CollaborationSessionFinished(BaseModel):
    session_id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    nickname: str = Field(min_length=1, max_length=255)
    user_id: int | None = None


class GenerateShareLinkRequest(BaseModel):
    role: str
    authenticated_only: bool = True

    @field_validator("role")
    @classmethod
    def valid_role(cls, v: str) -> str:
        if v not in VALID_ROLES:
            raise ValueError("Role must be 'editor' or 'co_author'")
        return v


class CheckAccessResponse(BaseModel):
    has_access: bool
    role: str


class SyncStateRequest(BaseModel):
    saved_by: int | None = None
    content: str


# ── Notifications ──

class NotificationResponse(BaseModel):
    id: int
    user_id: int
    sender_id: Optional[int] = None
    sender_nickname: Optional[str] = None
    sender_avatar_url: Optional[str] = None
    article_id: Optional[int] = None
    article_title: Optional[str] = None
    article_slug: Optional[str] = None
    article_author_nickname: Optional[str] = None
    type: str  # 'comment', 'collab_invite'
    data: Optional[str] = None
    read: bool
    is_read: bool = False
    title: str = ""
    message: str = ""
    link: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class NotificationListResponse(BaseModel):
    items: list[NotificationResponse]
    unread_count: int
    total: int


# ── API Keys / PAT ──

VALID_API_KEY_SCOPES = {
    "articles:read",
    "articles:suggest",
    "articles:write",
    "articles:manage",
    "articles:delete",
    "projects:read",
    "board:read",
    "board:move",
    "projects:write",
    "projects:invite",
    "chat:read",
    "chat:send",
    "notifications:read",
    "notifications:write",
    "tasks:write",
}


class ApiKeyCreateRequest(BaseModel):
    name: str
    scopes: list[str] = ["articles:read", "articles:write", "articles:manage"]
    expires_in_days: Optional[int] = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        v = v.strip()
        if not v or len(v) < 2:
            raise ValueError("Key name must be at least 2 characters")
        if len(v) > 100:
            raise ValueError("Key name must be at most 100 characters")
        return v

    @field_validator("scopes")
    @classmethod
    def validate_scopes(cls, v: list[str]) -> list[str]:
        if not v:
            raise ValueError("At least one scope is required")
        for s in v:
            if s not in VALID_API_KEY_SCOPES:
                raise ValueError(f"Invalid scope: {s}. Valid scopes: {sorted(list(VALID_API_KEY_SCOPES))}")
        if "board:read" in v and "projects:read" not in v:
            raise ValueError("board:read requires projects:read")
        if "board:move" in v and "board:read" not in v:
            raise ValueError("board:move requires board:read")
        return sorted(list(set(v)))


class ApiKeyResponse(BaseModel):
    id: int
    name: str
    prefix: str
    scopes: list[str]
    created_at: datetime
    expires_at: Optional[datetime] = None
    last_used_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class ApiKeyCreatedResponse(ApiKeyResponse):
    token: str


class QRInitResponse(BaseModel):
    session_id: str
    url: str
    expires_at: datetime


class QRStatusResponse(BaseModel):
    status: str
    access_token: Optional[str] = None


class QRActionRequest(BaseModel):
    session_id: str
    remember_me: bool = True
