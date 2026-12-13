import { useEffect, useState } from 'react'
import { articlesApi, collaborationApi, getToken, type User } from '../api'

export type ArticleRole = 'author' | 'co_author' | 'editor'

export function useArticleRole(articleId: number | null, user: User | null): ArticleRole | null {
  const session = user && getToken()
  const [result, setResult] = useState<{
    articleId: number; userId: number; session: string; role: ArticleRole | null
  } | null>(null)

  useEffect(() => {
    if (!articleId || !user || !session) {
      setResult(null)
      return
    }
    let current = true
    const userId = user.id
    async function resolveRole(id: number): Promise<ArticleRole | null> {
      const article = await articlesApi.get(id)
      if (!current) return null
      if (article.author_id === userId) return 'author'
      const members = await collaborationApi.list(id)
      const role = members.find(m => m.user_id === userId && m.accepted)?.role
      return role === 'co_author' || role === 'editor' ? role : null
    }
    void resolveRole(articleId).catch(() => null).then(role => {
      if (current) setResult({ articleId, userId, session, role })
    })
    return () => { current = false }
  }, [articleId, user, session])

  return result && result.articleId === articleId && result.userId === user?.id &&
    result.session === session ? result.role : null
}
