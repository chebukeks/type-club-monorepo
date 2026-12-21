import { useEffect, useState } from 'react'
import { articlesApi, type ArticleListItem } from '../api'

const size = 100
export function useArticleSearch(enabled: boolean, query: string, account?: number) {
  const [results, setResults] = useState<ArticleListItem[]>([])
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    setResults([])
    setMore(false)
    setPage(1)
  }, [query, enabled, account])
  useEffect(() => {
    if (!enabled) return
    let current = true
    setLoading(true)
    setFailed(false)
    const timer = setTimeout(async () => {
      try {
        const rows = await articlesApi.myListPaged({ page, size, q: query.trim(), roles: ['author','co_author','editor'] })
        if (!current) return
        setResults(prev => page === 1 ? rows : [...prev, ...rows.filter(row => !prev.some(item => item.id === row.id))])
        setMore(rows.length === size)
      } catch {
        if (current) setFailed(true)
      } finally {
        if (current) setLoading(false)
      }
    }, query ? 250 : 0)
    return () => { current = false; clearTimeout(timer) }
  }, [enabled, query, account, page, attempt])
  return { results, more, loading, failed, next: () => failed ? retry(n => n + 1) : setPage(n => n + 1) }
}
