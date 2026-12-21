/**
 * api.ts — HTTP client for type-club.ru API.
 * Tauri uses the native API command for production and fetch for local servers.
 */

import { isOffline } from "./utils/offlineMode";
import { config } from "./config";
import type { PublicationOptions } from "@type-club/editor";

const BASE = config.apiUrl;

async function apiFetch(url: string, options: RequestInit) {
  if (isOffline() && !url.startsWith(BASE + "/auth/")) throw new ApiError("Offline", 0);
  if (!window.__TAURI__ || BASE !== "https://type-club.ru/api") return fetch(url, options);
  // WebKit cannot read Request.arrayBuffer() for a FormData body with files.
  // Materialize the parts before sending the raw bytes over Tauri IPC.
  if (options.body instanceof FormData) {
    const boundary = "TypeClub" + Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    const parts: BlobPart[] = [];
    const quote = (s: string) => s.replace(/["\r\n]/g, c => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"));
    options.body.forEach((value, name) => {
      parts.push("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + quote(name) + "\"");
      if (typeof value !== "string") {
        parts.push("; filename=\"" + quote(value.name) + "\"\r\nContent-Type: " + (value.type || "application/octet-stream"));
      }
      parts.push("\r\n\r\n", value, "\r\n");
    });
    parts.push("--" + boundary + "--\r\n");
    const headers = new Headers(options.headers);
    headers.set("Content-Type", "multipart/form-data; boundary=" + boundary);
    options = { ...options, headers, body: await new Blob(parts).arrayBuffer() };
  }
  const request = new Request(url, options);
  const body = new Uint8Array(await request.arrayBuffer());
  const { status, text } = await window.__TAURI__.core.invoke<{ status: number; text: string }>(
    "api_request", body, { headers: {
      "x-tc-url": request.url,
      "x-tc-method": request.method,
      "x-tc-auth": request.headers.get("Authorization") ?? "",
      "x-tc-mime": request.headers.get("Content-Type") ?? "",
    } },
  );
  return new Response(status === 204 || status === 205 || status === 304 ? null : text,
    { status, statusText: "HTTP " + status });
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// If token was not stored in localStorage (user did not check "Remember me"),
// ensure it does not persist across desktop application restarts.
if (typeof localStorage !== "undefined" && !localStorage.getItem("access_token")) {
  if (typeof sessionStorage !== "undefined") {
    sessionStorage.removeItem("access_token");
  }
}

let token: string | null =
  (typeof localStorage !== "undefined" ? localStorage.getItem("access_token") : null) ||
  (typeof sessionStorage !== "undefined" ? sessionStorage.getItem("access_token") : null);

export function setToken(t: string | null, remember: boolean = true) {
  if (t !== token) localStorage.removeItem("sync-last-account");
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
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (path.startsWith("/auth/")) headers["X-TypeClub-Client"] = "desktop";
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (!(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  const res = await apiFetch(`${BASE}${path}`, { ...options, headers });
  if (res.status === 401 && path.startsWith('/file-sync/') && token && getToken() === token)
    window.dispatchEvent(new Event('sync-session-expired'));
  if (res.status === 204) return undefined as T;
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
  return res.json();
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
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

export const authApi = {
  logout: () => request<void>("/auth/logout", { method: "POST", keepalive: true }),
  register: (data: { nickname: string; email: string; password: string; confirm_password: string }) =>
    api.post<TokenResponse>("/auth/register", { ...data, email: data.email.trim().toLowerCase() }),
  login: (data: { email: string; password: string; remember_me?: boolean }) =>
    api.post<TokenResponse>("/auth/login", { ...data, email: data.email.trim().toLowerCase() }),
  initQr: () => api.post<{ session_id: string; url: string; expires_at: string }>("/auth/qr/init"),
  getQrStatus: (sessionId: string) =>
    api.get<{ status: string; access_token?: string }>(`/auth/qr/status/${sessionId}`),
  approveQr: (sessionId: string) =>
    api.post<{ status: string }>("/auth/qr/approve", { session_id: sessionId }),
  rejectQr: (sessionId: string) =>
    api.post<{ status: string }>("/auth/qr/reject", { session_id: sessionId }),
  me: () => api.get<User>("/auth/me"),
  updateMe: (data: { nickname?: string; password?: string; confirm_password?: string }) =>
    api.patch<User>("/auth/me", data),
  verifyEmail: (data: { code: string; email?: string }) =>
    api.post<{ message: string }>("/auth/verify-email", {
      ...data,
      email: data.email ? data.email.trim().toLowerCase() : undefined,
    }),
  resendVerification: (data?: { email?: string }) =>
    api.post<{ message: string }>("/auth/resend-verification", {
      ...data,
      email: data?.email ? data.email.trim().toLowerCase() : undefined,
    }),
};

// ── Articles ──

import type { Edition, PublicationInfo } from '@type-club/editor'

export interface Article extends PublicationInfo {
  id: number;
  author_id: number;
  title: string;
  content: string;
  access_state: "private" | "link" | "public" | "blocked";
  publication?: PublicationOptions;
  can_download?: boolean;
  slug: string;
  created_at: string;
  updated_at: string;
  author_nickname?: string;
}

export interface ArticleListItem {
  id: number;
  title: string;
  access_state: string;
  slug: string;
  author_nickname: string;
  created_at: string;
  updated_at: string;
  my_roles?: string[];
  can_download?: boolean;
}

export const articlesApi = {
  listMy: (page = 1, size = 50) => api.get<ArticleListItem[]>(`/articles/my?page=${page}&size=${size}`),
  myListPaged: (params: { page?: number; size?: number; q?: string; roles?: string[] }) => {
    const sp = new URLSearchParams();
    if (params.page) sp.set("page", String(params.page));
    if (params.size) sp.set("size", String(params.size));
    if (params.q) sp.set("q", params.q);
    if (params.roles?.length) sp.set("roles", params.roles.join(","));
    return api.get<ArticleListItem[]>(`/articles/my?${sp}`);
  },
  get: (id: number) => api.get<Article>(`/articles/${id}`),
  download: (id: number, includeNotes = true) => api.get<{ content: string }>(`/articles/${id}/download?include_notes=${includeNotes}`),
  create: (data: { title: string; content?: string; slug?: string; access_state?: string; publication?: PublicationOptions }) =>
    api.post<Article>("/articles", data),
  update: (id: number, data: { title?: string; content?: string; access_state?: string; slug?: string; publication?: PublicationOptions; publish_snapshot?: Edition }) =>
    api.patch<Article>(`/articles/${id}`, data),
  delete: (id: number) => api.delete<void>(`/articles/${id}`),
  uploadImage: async (articleId: number, file: File | Blob, sync?: { role?: string; placement?: object }) => {
    const formData = new FormData();
    formData.append("file", file);
    if (sync) {
      formData.append("role", sync.role || "author");
      if (sync.placement) formData.append("placement", JSON.stringify(sync.placement));
    }
    const headers: Record<string, string> = {};
    const t = getToken();
    if (t) headers["Authorization"] = `Bearer ${t}`;
    const res = await apiFetch(`${config.apiUrl}${sync ? '/file-sync' : ''}/articles/${articleId}/images`, {
      method: "POST",
      headers,
      body: formData,
    });
    if (!res.ok) throw new ApiError("Upload failed", res.status);
    return res.json() as Promise<{ url: string }>;
  },
  uploadImageFromUrl: async (articleId: number, url: string) => {
    return api.post<{ url: string }>(`/articles/${articleId}/images/from-url`, { url });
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

export const collaborationApi = {
  list: (articleId: number) => api.get<Collaborator[]>(`/articles/${articleId}/collaborators`),
  invite: (articleId: number, nickname: string, role: "editor" | "co_author") =>
    api.post<Collaborator>(`/articles/${articleId}/collaborators`, { nickname, role }),
  remove: (articleId: number, userId: number) =>
    api.delete<void>(`/articles/${articleId}/collaborators/${userId}`),
  getLink: (articleId: number) => api.get<ShareLink | null>(`/articles/${articleId}/share-link`),
  generateLink: (articleId: number, role: "editor" | "co_author", authenticatedOnly: boolean) =>
    api.post<ShareLink>(`/articles/${articleId}/share-link`, { role, authenticated_only: authenticatedOnly }),
};

// ── Users ──

export interface UserSearchResult {
  id: number;
  nickname: string;
}

export const usersApi = {
  search: (query: string, limit = 6) =>
    api.get<UserSearchResult[]>(`/users/search?q=${encodeURIComponent(query)}&limit=${limit}`),
};
