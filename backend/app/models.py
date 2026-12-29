from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text, func, text, UniqueConstraint
from sqlalchemy import event
from sqlalchemy.orm import Session, with_loader_criteria
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class IdentityProvider(Base):
    __tablename__ = "typeclub_identity_providers"
    kind: Mapped[str] = mapped_column(String(8), primary_key=True)
    endpoint: Mapped[str] = mapped_column(String(512))
    client_id: Mapped[str] = mapped_column(String(255))
    encrypted: Mapped[str] = mapped_column(Text)
    revision: Mapped[str] = mapped_column(String(64))


class ExternalIdentity(Base):
    __tablename__ = "typeclub_external_identities"
    __table_args__ = (UniqueConstraint("kind", "subject"),)
    kind: Mapped[str] = mapped_column(ForeignKey("typeclub_identity_providers.kind", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"), primary_key=True)
    subject: Mapped[str] = mapped_column(String(512))


class Review(Base):
    __tablename__ = "typeclub_reviews"
    id: Mapped[int] = mapped_column(primary_key=True)
    article_id: Mapped[int] = mapped_column(ForeignKey("typeclub_articles.id", ondelete="CASCADE"), unique=True)
    title: Mapped[str] = mapped_column(Text)
    content: Mapped[str] = mapped_column(Text)
    slug: Mapped[str] = mapped_column(String(255))
    previous_state: Mapped[str] = mapped_column(String(20))
    declined: Mapped[bool] = mapped_column(default=False)


class MemberGroup(Base):
    __tablename__ = "typeclub_groups"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True)


class Membership(Base):
    __tablename__ = "typeclub_memberships"
    group_id: Mapped[int] = mapped_column(ForeignKey("typeclub_groups.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"), primary_key=True)


class ModerationEvent(Base):
    __tablename__ = "typeclub_moderation_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actor_id: Mapped[int]
    target_id: Mapped[int]
    article_id: Mapped[Optional[int]]
    action: Mapped[str] = mapped_column(String(32))


class MailConfig(Base):
    __tablename__ = "typeclub_mail_config"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    encrypted: Mapped[str] = mapped_column(Text)


class LoginBrand(Base):
    __tablename__ = "typeclub_login_brand"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    welcome: Mapped[str] = mapped_column(String(500))
    logo: Mapped[Optional[str]] = mapped_column(Text)


class Instance(Base):
    __tablename__ = "typeclub_instance"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(80), default="Type Club")
    owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("typeclub_users.id"))
    private: Mapped[bool] = mapped_column(default=False)
    scoped_uploads: Mapped[bool] = mapped_column(Boolean, server_default="false")
    registration_open: Mapped[bool] = mapped_column(default=True)
    guest_editing: Mapped[bool] = mapped_column(default=True)
    view_tracking: Mapped[bool] = mapped_column(default=True)
    exports_enabled: Mapped[bool] = mapped_column(Boolean, server_default="true")
    maintenance: Mapped[bool] = mapped_column(Boolean, server_default="false")
    announcement: Mapped[str] = mapped_column(String(500), server_default="")
    trash_days: Mapped[int] = mapped_column(Integer, server_default="30")
    backup_schedule: Mapped[str] = mapped_column(String(10), server_default="off")
    session_minutes: Mapped[int] = mapped_column(Integer, server_default="0")
    image_mb: Mapped[int] = mapped_column(Integer, server_default="10")
    article_mb: Mapped[int] = mapped_column(Integer, server_default="500")
    user_mb: Mapped[int] = mapped_column(Integer, server_default="0")
    storage_mode: Mapped[str] = mapped_column(String(16), server_default="auto")
    storage_warning: Mapped[int] = mapped_column(Integer, server_default="15")
    storage_critical: Mapped[int] = mapped_column(Integer, server_default="5")
    server_mb: Mapped[int] = mapped_column(Integer, server_default="0")
    allowed_domains: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    publication_policy: Mapped[str] = mapped_column(String(16), server_default="all")
    search_indexing: Mapped[bool] = mapped_column(default=False)
    comments_open: Mapped[bool] = mapped_column(default=True)
    api_keys_enabled: Mapped[bool] = mapped_column(default=True)
    remote_images: Mapped[bool] = mapped_column(default=True)


class User(Base):
    __tablename__ = "typeclub_users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    nickname: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    suspended: Mapped[bool] = mapped_column(default=False, server_default="false")
    locally_approved: Mapped[bool] = mapped_column(default=False, server_default="false")

    @property
    def can_moderate(self) -> bool:
        return bool(self.can_participate and not self.suspended and not getattr(self, "_api_key", None)
                    and (self.role == "moderator" or getattr(self, "instance_owner", False)))

    @property
    def can_participate(self) -> bool:
        return bool(self.email_verified or self.locally_approved)

    email_verified: Mapped[bool] = mapped_column(default=False)
    trusted_author: Mapped[bool] = mapped_column(Boolean, server_default="false")
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="user", server_default="user")
    avatar_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    bio: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    legacy_sessions_revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    articles: Mapped[list["Article"]] = relationship(back_populates="author", lazy="raise")
    likes: Mapped[list["ArticleLike"]] = relationship(back_populates="user", lazy="selectin", cascade="all, delete-orphan")
    comments: Mapped[list["Comment"]] = relationship(back_populates="user", lazy="selectin", cascade="all, delete-orphan")
    api_keys: Mapped[list["ApiKey"]] = relationship(back_populates="user", lazy="selectin", cascade="all, delete-orphan")


class Article(Base):
    __tablename__ = "typeclub_articles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    access_state: Mapped[str] = mapped_column(String(20), nullable=False, default="private")
    published_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    delete_everywhere: Mapped[bool] = mapped_column(Boolean, server_default="false")
    published_title: Mapped[Optional[str]] = mapped_column(String(500))
    auto_update: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    published_content: Mapped[Optional[str]] = mapped_column(Text)
    publication_updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    shared_tasks: Mapped[Optional[dict[str, bool]]] = mapped_column(JSON)
    download_roles: Mapped[list[str]] = mapped_column(JSON, nullable=False, server_default=text("'[\"co_author\", \"editor\"]'"))
    checkbox_mode: Mapped[str] = mapped_column(String(16), nullable=False, server_default="disabled")
    slug: Mapped[str] = mapped_column(String(255), nullable=False)
    share_token: Mapped[Optional[str]] = mapped_column(String(64), unique=True, nullable=True)
    share_authenticated_only: Mapped[bool] = mapped_column(Boolean, server_default="true")
    share_role: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    author: Mapped["User"] = relationship(back_populates="articles", lazy="selectin")
    collaborators: Mapped[list["CollaborationMember"]] = relationship(
        back_populates="article", lazy="selectin", cascade="all, delete-orphan"
    )
    views: Mapped[list["ArticleView"]] = relationship(back_populates="article", lazy="selectin", cascade="all, delete-orphan")
    likes: Mapped[list["ArticleLike"]] = relationship(back_populates="article", lazy="selectin", cascade="all, delete-orphan")
    comments: Mapped[list["Comment"]] = relationship(back_populates="article", lazy="selectin", cascade="all, delete-orphan")
    images: Mapped[list["ArticleImage"]] = relationship(back_populates="article", lazy="selectin", cascade="all, delete-orphan")


@event.listens_for(Session, "do_orm_execute")
def exclude_trashed_articles(query):
    # Apply to normal ORM reads, joins and relationship loads. Only explicit
    # recovery and resource-retention queries should see deleted documents.
    if query.is_select and not query.execution_options.get("include_trashed"):
        query.statement = query.statement.options(with_loader_criteria(
            Article, Article.deleted_at.is_(None), include_aliases=True,
        ), with_loader_criteria(
            Project, Project.deleted_at.is_(None), include_aliases=True,
        ))


class SyncPart(Base):
    __tablename__ = "typeclub_sync_parts"
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"), primary_key=True)
    operation_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, primary_key=True)
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)


class SyncReceipt(Base):
    """Keep the original outcome even after the corresponding article is deleted."""
    __tablename__ = "typeclub_sync_receipts"

    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"), primary_key=True)
    operation_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    article_id: Mapped[int] = mapped_column(Integer, nullable=False)
    revision: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class FileProposal(Base):
    __tablename__ = "typeclub_file_proposals"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    article_id: Mapped[int] = mapped_column(ForeignKey("typeclub_articles.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"))
    original: Mapped[str] = mapped_column(Text)
    proposed: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ArticleImage(Base):
    __tablename__ = "article_images"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    article_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_articles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    filename: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    original_name: Mapped[str] = mapped_column(String(500), nullable=False)
    file_path: Mapped[str] = mapped_column(String(500), unique=True, nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    article: Mapped["Article"] = relationship(back_populates="images")


class CollaborationMember(Base):
    __tablename__ = "collaboration_members"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    article_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_articles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="editor")
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="invite")
    accepted: Mapped[bool] = mapped_column(Boolean, server_default="true")
    invited_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    article: Mapped["Article"] = relationship(back_populates="collaborators")
    user: Mapped["User"] = relationship(lazy="selectin")


class VerificationToken(Base):
    __tablename__ = "typeclub_verification_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id"), nullable=False, index=True)
    token: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    purpose: Mapped[str] = mapped_column(String(20), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ArticleView(Base):
    __tablename__ = "article_views"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    article_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_articles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    viewer_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    viewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    article: Mapped["Article"] = relationship(back_populates="views")


class ArticleLike(Base):
    __tablename__ = "article_likes"
    __table_args__ = (
        UniqueConstraint("article_id", "user_id", name="uq_article_like"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    article_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_articles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    article: Mapped["Article"] = relationship(back_populates="likes")
    user: Mapped["User"] = relationship(back_populates="likes")


class Comment(Base):
    __tablename__ = "comments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    article_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_articles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reply_to_id: Mapped[Optional[int]] = mapped_column(ForeignKey("comments.id", ondelete="SET NULL"), index=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    article: Mapped["Article"] = relationship(back_populates="comments")
    user: Mapped["User"] = relationship(back_populates="comments")


class Notification(Base):
    __tablename__ = "typeclub_notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="SET NULL"), nullable=True
    )
    article_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("typeclub_articles.id", ondelete="CASCADE"), nullable=True, index=True
    )
    type: Mapped[str] = mapped_column(String(50), nullable=False)  # 'comment', 'collab_invite'
    data: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    collab_session_id: Mapped[Optional[str]] = mapped_column(String(36), unique=True, index=True)
    email_due_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), index=True)
    read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped["User"] = relationship(foreign_keys=[user_id], lazy="selectin")
    sender: Mapped[Optional["User"]] = relationship(foreign_keys=[sender_id], lazy="selectin")
    article: Mapped[Optional["Article"]] = relationship(foreign_keys=[article_id], lazy="selectin")


class ApiKey(Base):
    __tablename__ = "typeclub_api_keys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    prefix: Mapped[str] = mapped_column(String(20), nullable=False)
    key_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    scopes: Mapped[str] = mapped_column(String(255), nullable=False, default="articles:read,articles:write,articles:manage")
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped["User"] = relationship(back_populates="api_keys")


class AuthSession(Base):
    __tablename__ = "typeclub_auth_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    ip_address: Mapped[Optional[str]] = mapped_column(String(45))
    operating_system: Mapped[str] = mapped_column(String(20), nullable=False)
    client_type: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class SyncActivity(Base):
    __tablename__ = "typeclub_sync_activity"
    session_id: Mapped[str] = mapped_column(ForeignKey("typeclub_auth_sessions.id", ondelete="CASCADE"), primary_key=True)
    last_sync: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    connections: Mapped[int] = mapped_column(Integer)


class QRSession(Base):
    __tablename__ = "typeclub_qr_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("typeclub_users.id", ondelete="CASCADE"), nullable=True)
    token: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    ip_address: Mapped[Optional[str]] = mapped_column(String(45))
    operating_system: Mapped[Optional[str]] = mapped_column(String(20))
    client_type: Mapped[Optional[str]] = mapped_column(String(10))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped[Optional["User"]] = relationship()


class Project(Base):
    board_columns: Mapped[list[dict]] = mapped_column(JSON, default=list, server_default="[]")
    __tablename__ = "typeclub_projects"
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    listed: Mapped[bool] = mapped_column(default=False)
    reader_token: Mapped[Optional[str]] = mapped_column(String(32), unique=True, index=True)
    include_links: Mapped[bool] = mapped_column(default=False)
    folders: Mapped[list[str]] = mapped_column(JSON, default=list)


class ProjectLink(Base):
    __tablename__ = "typeclub_project_links"

    project_id: Mapped[int] = mapped_column(ForeignKey("typeclub_projects.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = mapped_column(String(20), primary_key=True)
    token: Mapped[str] = mapped_column(String(64), unique=True)


class ProjectArticle(Base):
    __tablename__ = "typeclub_project_articles"
    board_archived: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    board_stage: Mapped[str] = mapped_column(String(16), default="idea", server_default="idea")
    document_name: Mapped[Optional[str]] = mapped_column(String(255))

    article_id: Mapped[int] = mapped_column(ForeignKey("typeclub_articles.id", ondelete="CASCADE"), primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("typeclub_projects.id", ondelete="CASCADE"), index=True)
    folder: Mapped[str] = mapped_column(String(320))


class ProjectMember(Base):
    __tablename__ = "typeclub_project_members"

    project_id: Mapped[int] = mapped_column(ForeignKey("typeclub_projects.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = mapped_column(String(20))
    accepted: Mapped[bool] = mapped_column(default=False)
    permissions: Mapped[list[str]] = mapped_column(JSON, default=list)
    invited_by: Mapped[Optional[str]] = mapped_column(String(255))
    email_due_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), index=True)


class ProjectChatRead(Base):
    __tablename__ = "typeclub_project_chat_reads"

    project_id: Mapped[int] = mapped_column(ForeignKey("typeclub_projects.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"), primary_key=True)
    message_id: Mapped[int]


class ProjectMessage(Base):
    __tablename__ = "typeclub_project_messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("typeclub_projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("typeclub_users.id", ondelete="CASCADE"))
    reply_to_id: Mapped[Optional[int]] = mapped_column(ForeignKey("typeclub_project_messages.id", ondelete="SET NULL"), index=True)
    body: Mapped[str] = mapped_column(Text)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
