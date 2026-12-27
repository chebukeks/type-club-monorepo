export interface UserProfile {
  id: number
  nickname: string
  email: string
  role: string
  avatar_url?: string | null
  bio?: string | null
}

export interface ArticleItem {
  id: number
  title: string
  access_state: string
  slug: string
  author_nickname: string
  view_count: number
  like_count: number
  comment_count: number
  created_at: string
  updated_at: string
  my_roles?: string[]
}

export interface ArticleDetail extends ArticleItem {
  author_id: number
  content: string
  liked_by_user: boolean
}

export interface CollaboratorItem {
  id: number
  user_id: number
  nickname: string
  role: string
  source: string
  invited_at: string
}

export interface CommentItem {
  id: number
  article_id: number
  user_id: number
  author_nickname: string
  content: string
  created_at: string
  updated_at: string
}

export class TypeClubApiClient {
  private apiUrl: string
  private apiKey: string

  constructor(apiUrl: string, apiKey: string) {
    this.apiUrl = apiUrl.replace(/\/+$/, '')
    this.apiKey = apiKey
  }

  private async request<T>(
    endpoint: string,
    options: {
      method?: string
      body?: any
      query?: Record<string, string | number | boolean | undefined>
    } = {}
  ): Promise<T> {
    const url = new URL(`${this.apiUrl}${endpoint}`)
    if (options.query) {
      for (const [key, val] of Object.entries(options.query)) {
        if (val !== undefined && val !== null && val !== '') {
          url.searchParams.set(key, String(val))
        }
      }
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Agent-Source': 'TypeClub-MCP',
    }
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`
    }

    const res = await fetch(url.toString(), {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    })

    if (!res.ok) {
      let errorDetail = res.statusText
      try {
        const json = await res.json()
        errorDetail = json.detail || json.message || JSON.stringify(json)
      } catch {
        // use status text
      }
      throw new Error(`Type Club API error (${res.status}): ${errorDetail}`)
    }

    if (res.status === 204) {
      return null as T
    }

    return (await res.json()) as T
  }

  listProjects() {
    return this.request('/api/projects')
  }

  getProject(id: number) {
    return this.request('/api/projects/' + id)
  }

  moveProjectCard(project: number, article: number, expected: string, stage: string) {
    return this.request('/api/projects/' + project + '/articles/' + article + '/stage', {
      method: 'PATCH', body: { expected, stage },
    })
  }

  createProject(name: string) {
    return this.request('/api/projects', { method: 'POST', body: { name } })
  }

  createFolder(id: number, folder: string) {
    return this.request('/api/projects/' + id + '/folders', { method: 'POST', body: { folder } })
  }

  createProjectDraft(id: number, body: { title: string; content?: string; folder?: string }) {
    return this.request('/api/projects/' + id + '/articles', { method: 'POST', body })
  }

  placeArticle(id: number, articleId: number, folder: string) {
    return this.request('/api/projects/' + id + '/articles/' + articleId, { method: 'POST', body: { folder } })
  }

  inviteProjectMember(id: number, nickname: string, role: 'editor' | 'co_author') {
    return this.request('/api/projects/' + id + '/members', { method: 'POST', body: { nickname, role } })
  }

  projectMessages(id: number, before?: number) {
    return this.request('/api/projects/' + id + '/messages', { query: { before } })
  }

  sendProjectMessage(id: number, body: string, reply_to_id?: number) {
    return this.request('/api/projects/' + id + '/messages', { method: 'POST', body: { body, reply_to_id } })
  }

  notifications(page: number, size: number, unread_only: boolean) {
    return this.request('/api/notifications', { query: { page, size, unread_only } })
  }

  markNotificationRead(id: number) {
    return this.request('/api/notifications/' + id + '/read', { method: 'PATCH' })
  }

  async setTask(id: number, task_id: string, checked: boolean) {
    await this.request('/api/articles/' + id + '/task-state', { method: 'PATCH', body: { task_id, checked } })
    return { task_id, checked }
  }

  async getMe(): Promise<UserProfile> {
    return this.request<UserProfile>('/api/auth/me')
  }

  async searchPublicArticles(params: {
    q?: string
    author?: string
    page?: number
    size?: number
  }): Promise<ArticleItem[]> {
    return this.request<ArticleItem[]>('/api/articles', {
      query: {
        q: params.q,
        author: params.author,
        page: params.page || 1,
        size: params.size || 20,
      },
    })
  }

  async getMyArticles(params: {
    q?: string
    roles?: string
    page?: number
    size?: number
  }): Promise<ArticleItem[]> {
    return this.request<ArticleItem[]>('/api/articles/my', {
      query: {
        q: params.q,
        roles: params.roles,
        page: params.page || 1,
        size: params.size || 20,
      },
    })
  }

  async getArticleById(id: number): Promise<ArticleDetail> {
    return this.request<ArticleDetail>(`/api/articles/${id}`)
  }

  async getArticleByPath(username: string, slug: string): Promise<ArticleDetail> {
    return this.request<ArticleDetail>(`/api/articles/lookup/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`)
  }

  async createArticle(data: {
    title: string
    content?: string
    slug?: string
  }): Promise<ArticleDetail> {
    return this.request<ArticleDetail>('/api/articles', {
      method: 'POST',
      body: data,
    })
  }

  async proposeSuggestion(id: number, body: { target_text: string; replacement_text: string; comment?: string }) {
    await this.request('/api/articles/' + id + '/suggestions', { method: 'POST', body })
  }

  async updateArticle(
    id: number,
    data: {
      title?: string
      content?: string
      access_state?: string
      slug?: string
    }
  ): Promise<ArticleDetail> {
    return this.request<ArticleDetail>(`/api/articles/${id}`, {
      method: 'PATCH',
      body: data,
    })
  }

  async deleteArticle(id: number): Promise<void> {
    await this.request<void>(`/api/articles/${id}`, {
      method: 'DELETE',
    })
  }

  async listCollaborators(articleId: number): Promise<CollaboratorItem[]> {
    return this.request<CollaboratorItem[]>(`/api/articles/${articleId}/collaborators`)
  }

  async inviteCollaborator(
    articleId: number,
    nickname: string,
    role: 'coauthor' | 'editor'
  ): Promise<CollaboratorItem> {
    return this.request<CollaboratorItem>(`/api/articles/${articleId}/collaborators`, {
      method: 'POST',
      body: { nickname, role },
    })
  }

  async removeCollaborator(articleId: number, userId: number): Promise<void> {
    await this.request<void>(`/api/articles/${articleId}/collaborators/${userId}`, {
      method: 'DELETE',
    })
  }

  async listComments(
    articleId: number,
    params: { page?: number; size?: number; sort?: 'newest' | 'oldest' } = {}
  ): Promise<CommentItem[]> {
    return this.request<CommentItem[]>(`/api/articles/${articleId}/comments`, {
      query: {
        page: params.page || 1,
        size: params.size || 20,
        sort: params.sort || 'newest',
      },
    })
  }

  async addComment(articleId: number, content: string): Promise<CommentItem> {
    return this.request<CommentItem>(`/api/articles/${articleId}/comments`, {
      method: 'POST',
      body: { content },
    })
  }

  async deleteComment(commentId: number): Promise<void> {
    await this.request<void>(`/api/comments/${commentId}`, {
      method: 'DELETE',
    })
  }
}
