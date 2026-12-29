import type { PublicationOptions } from "@type-club/editor";

const BASE = "/api";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let token: string | null =
  (typeof localStorage !== "undefined" ? localStorage.getItem("access_token") : null) ||
  (typeof sessionStorage !== "undefined" ? sessionStorage.getItem("access_token") : null);

export function setToken(t: string | null, remember: boolean = true) {
  token = t;
  if (t) {
    if (remember) {
      localStorage.setItem("access_token", t);
      sessionStorage.removeItem("access_token");
    } else {
      sessionStorage.setItem("access_token", t);
      localStorage.removeItem("access_token");
    }
  } else {
    localStorage.removeItem("access_token");
    sessionStorage.removeItem("access_token");
  }
}

export function getToken() {
  return token;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await rawRequest(path, options);
  if (res.status === 204) return undefined as T;
  return res.json();
}

async function rawRequest(path: string, options: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (token && !headers["Authorization"]) headers["Authorization"] = `Bearer ${token}`;
  if (options.body instanceof Blob) {
    headers["Content-Type"] = "application/octet-stream";
  } else if (!(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    const detail = err.detail;
    let msg = res.statusText || "Request failed";
    if (typeof detail === "string") msg = detail;
    else if (Array.isArray(detail) && detail.length > 0) {
      msg = detail.map((d: any) => d.msg || JSON.stringify(d)).join("; ");
    }
    throw new ApiError(msg, res.status);
  }
  return res;
}

export interface Paged<T> {
  items: T[];
  total: number;
}

async function getPaged<T>(path: string): Promise<Paged<T>> {
  const res = await rawRequest(path);
  const items: T[] = await res.json();
  const total = parseInt(res.headers.get("X-Total-Count") ?? "", 10);
  return { items, total: Number.isNaN(total) ? items.length : total };
}

export function memberFile(mode: "invite" | "register", format: "csv" | "xlsx", file?: File, group?: number) {
  const path = "/instance/batch/" + mode + "/" + format
  return file ? rawRequest(path + (group ? "?group=" + group : ""), { method: "POST", body: file }) : rawRequest(path)
}

export function manageBackup(action: string, password: string, name: string) {
  return rawRequest("/instance/backups", { method: "POST", body: JSON.stringify({ action, password, name }) })
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};

// ── Auth ──
export interface User {
  id: number;
  nickname: string;
  email: string;
  email_verified: boolean;
  can_participate?: boolean;
  instance_owner?: boolean;
  trusted_author?: boolean;
  role: string;
  avatar_url?: string | null;
  bio?: string | null;
  created_at: string;
}

export function canModerate(user: User | null | undefined) {
  return !!user && !!(user.instance_owner || user.role === "moderator") &&
    (user.can_participate ?? user.email_verified)
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

export interface AuthSession {
  last_sync?: string | null;
  connections?: number | null;
  id: string;
  ip_address: string | null;
  operating_system: string;
  client_type: string;
  created_at: string;
  current: boolean;
}

export const authApi = {
  listSessions: () => api.get<AuthSession[]>("/auth/sessions"),
  revokeSession: (id: string) => api.delete<void>(`/auth/sessions/${encodeURIComponent(id)}`),
  revokeAllSessions: () => api.delete<void>("/auth/sessions"),
  logout: () => request<void>("/auth/logout", { method: "POST", keepalive: true }),
  register: (data: { nickname: string; email: string; password: string; confirm_password: string }) =>
    api.post<TokenResponse>("/auth/register", { ...data, email: data.email.trim().toLowerCase() }),
  login: (data: { email: string; password: string; remember_me?: boolean }) =>
    api.post<TokenResponse>("/auth/login", { ...data, email: data.email.trim() }),
  initQr: () => api.post<{ session_id: string; url: string; expires_at: string }>("/auth/qr/init"),
  getQrStatus: (sessionId: string) =>
    api.get<{ status: string; access_token?: string }>(`/auth/qr/status/${sessionId}`),
  approveQr: (sessionId: string) =>
    api.post<{ status: string }>("/auth/qr/approve", { session_id: sessionId }),
  rejectQr: (sessionId: string) =>
    api.post<{ status: string }>("/auth/qr/reject", { session_id: sessionId }),
  me: () => api.get<User>("/auth/me"),
  updateMe: (data: {
    nickname?: string;
    avatar_url?: string;
    bio?: string;
    password?: string;
    confirm_password?: string;
  }) => api.patch<User>("/auth/me", data),
  verifyEmail: (data: { code?: string; token?: string; email?: string } | string) => {
    const payload =
      typeof data === "string"
        ? { code: data }
        : { ...data, email: data.email ? data.email.trim().toLowerCase() : undefined };
    return api.post<{ message: string }>("/auth/verify-email", payload);
  },
  resendVerification: (data?: { email?: string }) =>
    api.post<{ message: string }>("/auth/resend-verification", {
      ...data,
      email: data?.email ? data.email.trim().toLowerCase() : undefined,
    }),
  forgotPassword: (email: string) =>
    api.post<{ message: string }>("/auth/forgot-password", { email: email.trim().toLowerCase() }),
  resetPassword: (token: string, password: string, confirm_password: string) =>
    api.post<{ message: string; activated_email?: string; activated_nickname?: string }>("/auth/reset-password", { token, password, confirm_password }),
};

// ── Articles ──
import type { Edition, PublicationInfo } from '@type-club/editor'

export interface Article extends PublicationInfo {
  can_rename?: boolean | null;
  id: number;
  author_id: number;
  title: string;
  content: string;
  access_state: "private" | "link" | "public" | "blocked";
  publication?: PublicationOptions;
  can_download?: boolean;
  slug: string;
  view_count: number;
  like_count: number;
  comment_count: number;
  liked_by_user: boolean;
  created_at: string;
  published_at?: string | null;
  updated_at: string;
  author_nickname?: string;
}

export interface ArticleListItem {
  id: number;
  title: string;
  access_state: string;
  slug: string;
  author_nickname: string;
  cover_url?: string | null;
  project_id?: number | null;
  project_name?: string | null;
  view_count: number;
  like_count: number;
  comment_count: number;
  created_at: string;
  published_at?: string | null;
  updated_at: string;
  my_roles?: string[] | null;
}

export interface ArticlesQuery {
  page?: number;
  size?: number;
  q?: string;
  author?: string;
  roles?: string[];
  access?: string[];
  inProject?: boolean;
}

function buildQuery(params: ArticlesQuery): string {
  const sp = new URLSearchParams();
  sp.set("page", String(params.page ?? 1));
  sp.set("size", String(params.size ?? 20));
  if (params.q) sp.set("q", params.q);
  if (params.author) sp.set("author", params.author);
  if (params.roles) sp.set("roles", params.roles.join(","));
  if (params.inProject !== undefined) sp.set("in_project", String(params.inProject));
  if (params.access) sp.set("access", params.access.join(","));
  return sp.toString();
}

export const articlesApi = {
  list: (page = 1, size = 20) => api.get<ArticleListItem[]>(`/articles?page=${page}&size=${size}`),
  myList: (page = 1, size = 20) => api.get<ArticleListItem[]>(`/articles/my?page=${page}&size=${size}`),
  listPaged: (params: ArticlesQuery) =>
    getPaged<ArticleListItem>(`/articles?${buildQuery(params)}`),
  myListPaged: (params: ArticlesQuery) =>
    getPaged<ArticleListItem>(`/articles/my?${buildQuery(params)}`),
  create: (data: { title: string; content?: string; slug?: string; access_state?: string; publication?: PublicationOptions }) =>
    api.post<Article>("/articles", data),
  get: (id: number) => api.get<Article>(`/articles/${id}`),
  publicationVersion: (id: number) =>
    api.get<{ publication_updated_at: string | null; auto_update: boolean }>(`/articles/${id}/publication-version`),
  getByPath: (username: string, slug: string) =>
    api.get<Article>(`/articles/lookup/${username}/${slug}`),
  download: (id: number, includeNotes = true) => api.get<{ content: string }>(`/articles/${id}/download?include_notes=${includeNotes}`),
  saveTask: (id: number, task_id: string, checked: boolean) =>
    api.patch<void>(`/articles/${id}/task-state`, { task_id, checked }),
  update: (id: number, data: { title?: string; content?: string; access_state?: string; slug?: string; publication?: PublicationOptions; publish_snapshot?: Edition }) =>
    api.patch<Article>(`/articles/${id}`, data),
  delete: (id: number) => api.delete<void>(`/articles/${id}`),
  moderate: (id: number, action: "block" | "unblock") =>
    api.post<{ message: string }>(`/articles/${id}/moderate`, { action }),
  uploadImage: async (articleId: number, file: File | Blob) => {
    const formData = new FormData();
    formData.append("file", file);
    const res = await rawRequest(`/articles/${articleId}/images`, { method: "POST", body: formData });
    return res.json() as Promise<{ url: string }>;
  },
  uploadImageFromUrl: (articleId: number, url: string) =>
    api.post<{ url: string }>(`/articles/${articleId}/images/from-url`, { url }),
};

// ── Comments ──

export interface Comment {
  reply_to?: import('@type-club/editor').Reply;
  id: number;
  article_id: number;
  user_id: number;
  author_nickname: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export const commentsApi = {
  list: (articleId: number, sort: "newest" | "oldest" = "newest", page = 1, size = 20) =>
    getPaged<Comment>(`/articles/${articleId}/comments?sort=${sort}&page=${page}&size=${size}`),
  focus: (articleId: number, id: number) => api.get<Comment[]>(`/articles/${articleId}/comments?focus_id=${id}`),
  create: (articleId: number, content: string, reply_to_id?: number) =>
    api.post<Comment>(`/articles/${articleId}/comments`, { content, reply_to_id }),
  update: (commentId: number, content: string) =>
    api.patch<Comment>(`/comments/${commentId}`, { content }),
  delete: (commentId: number) => api.delete<void>(`/comments/${commentId}`),
};

// ── Stats ──

export interface LikeResponse {
  liked: boolean;
  count: number;
}

export interface ViewResponse {
  count: number;
}

export const statsApi = {
  view: (articleId: number) => api.post<ViewResponse>(`/articles/${articleId}/view`),
  getViews: (articleId: number) => api.get<ViewResponse>(`/articles/${articleId}/views`),
  like: (articleId: number) => api.post<LikeResponse>(`/articles/${articleId}/like`),
  getLikes: (articleId: number) => api.get<LikeResponse>(`/articles/${articleId}/likes`),
};

// ── Users ──

export interface UserSuggestion {
  id: number;
  nickname: string;
}

export interface UserProfile {
  id: number;
  nickname: string;
  avatar_url: string | null;
  bio: string | null;
  role: string;
  article_count: number;
  total_views: number;
  total_likes: number;
  created_at: string;
}

export const usersApi = {
  search: (q: string, limit = 10) =>
    api.get<UserSuggestion[]>(`/users?q=${encodeURIComponent(q)}&limit=${limit}`),
  getProfile: (nickname: string) => api.get<UserProfile>(`/users/${nickname}`),
  getProfileArticles: (nickname: string, page = 1, size = 20, publicOnly = false) =>
    getPaged<ArticleListItem>(`/users/${nickname}/articles?page=${page}&size=${size}&public_only=${publicOnly}`),
  uploadAvatar: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const res = await rawRequest("/users/avatar", { method: "POST", body: formData });
    return res.json();
  },
};

// ── Collaboration ──

export interface Collaborator {
  id: number;
  user_id: number;
  nickname: string;
  role: "editor" | "co_author";
  source: "invite" | "link" | "project";
  invited_at: string;
  accepted: boolean;
}

export interface ShareLink {
  token: string;
  url: string;
  role: string;
  authenticated_only: boolean;
}

export interface CollaborationInvitation {
  article_id: number;
  article_title: string;
  author_nickname: string;
  role: "editor" | "co_author";
  authenticated_only: boolean;
  already_joined: boolean;
}

export interface GuestCollaboration {
  article_id: number;
  id: number;
  token: string;
  nickname: string;
  role: "editor" | "co_author";
}

export const collaborationApi = {
  list: (articleId: number) => api.get<Collaborator[]>(`/articles/${articleId}/collaborators`),
  invite: (articleId: number, nickname: string, role: "editor" | "co_author") =>
    api.post<Collaborator>(`/articles/${articleId}/collaborators`, { nickname, role }),
  remove: (articleId: number, userId: number) =>
    api.delete<void>(`/articles/${articleId}/collaborators/${userId}`),
  getLink: (articleId: number) => api.get<ShareLink | null>(`/articles/${articleId}/share-link`),
  generateLink: (articleId: number, role: "editor" | "co_author", authenticatedOnly: boolean) =>
    api.post<ShareLink>(`/articles/${articleId}/share-link`, { role, authenticated_only: authenticatedOnly }),
  getByToken: (token: string) => api.get<CollaborationInvitation>(`/articles/shared/${encodeURIComponent(token)}`),
  joinByToken: (token: string) => api.post<void>(`/articles/shared/${encodeURIComponent(token)}/join`),
  getInvitation: (id: string) => api.get<CollaborationInvitation>(`/articles/invitations/${encodeURIComponent(id)}`),
  acceptInvitation: (id: string) => api.post<void>(`/articles/invitations/${encodeURIComponent(id)}/accept`),
  joinAsGuest: (token: string, language: string) =>
    api.post<GuestCollaboration>(`/articles/shared/${encodeURIComponent(token)}/guest?language=${encodeURIComponent(language)}`),
  guestArticle: (guest: GuestCollaboration) => request<Article>(`/articles/${guest.article_id}/guest-article`, {
    headers: { Authorization: `Bearer ${guest.token}` },
    cache: "no-store",
  }),
};

// ── Notifications ──

export interface NotificationItem {
  id: number;
  user_id: number;
  sender_id?: number | null;
  sender_nickname?: string | null;
  sender_avatar_url?: string | null;
  article_id?: number | null;
  article_title?: string | null;
  article_slug?: string | null;
  article_author_nickname?: string | null;
  type: "comment" | "collab_invite" | "system" | string;
  title: string;
  message: string;
  link: string | null;
  data?: string | null;
  read?: boolean;
  is_read: boolean;
  created_at: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  unread_count: number;
  total: number;
}

export const notificationsApi = {
  list: (params?: { page?: number; size?: number; unread_only?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set("page", String(params.page));
    if (params?.size) qs.set("size", String(params.size));
    if (params?.unread_only) qs.set("unread_only", "true");
    const query = qs.toString();
    return api.get<NotificationListResponse>(`/notifications${query ? `?${query}` : ""}`);
  },
  markRead: (id: number) =>
    api.patch<NotificationItem>(`/notifications/${id}/read`),
  markAllRead: () =>
    api.post<{ message: string }>("/notifications/read-all"),
  delete: (id: number) =>
    api.delete<void>(`/notifications/${id}`),
};

export function formatNotificationItem(
  n: NotificationItem,
  t: (key: any, params?: Record<string, any>) => string
): { title: string; message: string; link: string | null } {
  let role = "advisor";
  let snippet = "";
  let nickname = "";
  let articleTitle = n.article_title || "";

  if (n.data) {
    try {
      const parsed = typeof n.data === "string" ? JSON.parse(n.data) : n.data;
      if (parsed.role) role = parsed.role;
      if (parsed.nickname) nickname = parsed.nickname;
      if (parsed.snippet) snippet = parsed.snippet;
      if (parsed.article_title && !articleTitle) articleTitle = parsed.article_title;
    } catch {}
  }

  const user = n.sender_nickname || t("notifications.user");
  const article = articleTitle || t("notifications.article");

  let title = n.title;
  let message = n.message;
  let link = n.link;

  if (n.type === "project_invite") {
    title = t("notifications.projectInvite", { user });
  } else if (n.type === "project_reply") {
    title = t("notifications.projectReply", { user });
  } else if (n.type === "comment" || n.type === "comment_reply") {
    title = t(n.type === "comment" ? "notifications.comment" : "notifications.commentReply", { user, article });
    message = snippet || t("notifications.newComment");
    if (!link) {
      if (n.article_author_nickname && n.article_slug) {
        link = `/${n.article_author_nickname}/${n.article_slug}#comments`;
      } else if (n.article_id) {
        link = `/editor/${n.article_id}`;
      }
    }
  } else if (n.type === "collab_invite") {
    if (role === "coauthor" || role === "co_author") {
      title = t("notifications.collabInviteCoAuthorTitle");
      message = t("notifications.collabInviteCoAuthor", { user, article });
    } else {
      title = t("notifications.collabInviteAdvisorTitle");
      message = t("notifications.collabInviteAdvisor", { user, article });
    }
    if (!link && n.article_id) {
      link = `/editor/${n.article_id}`;
    }
  }

  if (n.type === "collab_finished") {
    title = t("notifications.collabFinishedTitle");
    message = t("notifications.collabFinished", { user: nickname || user, article });
  }

  return { title: title || n.title, message: message || n.message, link };
}

// ── API Keys / PAT ──

export interface ApiKeyItem {
  id: number;
  name: string;
  prefix: string;
  scopes: string[];
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
}

export interface ApiKeyCreatedItem extends ApiKeyItem {
  token: string;
}

export const apiKeysApi = {
  list: () => api.get<ApiKeyItem[]>("/api-keys"),
  create: (data: { name: string; scopes: string[]; expires_in_days?: number }) =>
    api.post<ApiKeyCreatedItem>("/api-keys", data),
  delete: (id: number) => api.delete<void>(`/api-keys/${id}`),
};
