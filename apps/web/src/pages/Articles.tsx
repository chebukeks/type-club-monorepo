import { canModerate } from "../api"
import { useCallback, useEffect, useRef, useState } from "react";
import { articlesApi, ArticleListItem } from "../api";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import ArticleCard from "../components/ArticleCard";
import AuthorFilter from "../components/AuthorFilter";
import Pagination from "../components/Pagination";
import SearchInput from "../components/SearchInput";
import { useListQuery } from "../hooks/useListQuery";

const PAGE_SIZE = 20;

export default function Articles() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const isModerator = canModerate(user);

  const { searchParams, page, q, searchInput, setSearchInput, setPage, setParam } = useListQuery();
  const author = searchParams.get("author");

  const requestRef = useRef(0);
  const fetchArticles = useCallback(() => {
    const request = ++requestRef.current;
    setLoading(true);
    setFailed(false);
    articlesApi
      .listPaged({ page, size: PAGE_SIZE, q, author: author ?? undefined })
      .then(({ items, total }) => {
        if (request !== requestRef.current) return;
        setArticles(items);
        setTotal(total);
      })
      .catch(() => { if (request === requestRef.current) setFailed(true); })
      .finally(() => { if (request === requestRef.current) setLoading(false); });
  }, [page, q, author]);

  useEffect(() => {
    fetchArticles();
  }, [fetchArticles]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    if (!failed && !loading && page > totalPages) setPage(totalPages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed, loading, page, totalPages]);

  const hasFilters = Boolean(q || author);

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <h1 className="text-3xl font-bold mb-6">{t('articles.title')}</h1>
      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <SearchInput value={searchInput} onChange={setSearchInput} placeholder={t('articles.searchPlaceholder')} />
        <AuthorFilter value={author} onChange={(a) => setParam("author", a)} />
      </div>
      {failed && <div role="alert" className="flex flex-wrap items-center gap-3 mb-4 text-sm">
        {t('articles.loadError')}
        <button className="underline p-2" onClick={fetchArticles}>{t('articles.retry')}</button>
      </div>}
      {loading && !articles.length ? (
        <div className="text-center py-20 text-gray-600 dark:text-gray-300">{t('common.loading')}</div>
      ) : failed && !articles.length ? null : articles.length === 0 ? (
        <div className="text-center py-20 text-gray-600 dark:text-gray-300">
          {hasFilters ? t('articles.nothingFound') : t('articles.noPublishedArticles')}
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            {articles.map((a) => (
              <ArticleCard key={a.id} article={a} isModerator={isModerator} onModerate={fetchArticles} />
            ))}
          </div>
          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
