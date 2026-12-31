import { askConfirmation } from "@type-club/editor/src/actionDialog";
import { Link } from "react-router-dom";
import { ArticleListItem, articlesApi } from "../api";
import { useLanguage } from "../context/LanguageContext";
import { Eye, Heart, MessageCircle, PenTool } from "lucide-react";
import ArticleCover from "./ArticleCover";

interface Props {
  article: ArticleListItem;
  personalAccessLabel?: string;
  isModerator?: boolean;
  onModerate?: () => void;
}

export default function ArticleCard({ article, personalAccessLabel, isModerator, onModerate }: Props) {
  const { t } = useLanguage();
  const personal = personalAccessLabel !== undefined;
  const date = (personal ? article.updated_at : article.published_at ?? article.updated_at) ?? article.created_at;

  const handleBlock = async (e: React.MouseEvent) => {
    e.preventDefault();
    try {
      await articlesApi.moderate(article.id, "block");
      onModerate?.();
    } catch {}
  };

  const handleUnblock = async (e: React.MouseEvent) => {
    e.preventDefault();
    try {
      await articlesApi.moderate(article.id, "unblock");
      onModerate?.();
    } catch {}
  };

  const handleDelete = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!await askConfirmation(t, t('articles.deleteConfirm'))) return;
    try {
      await articlesApi.delete(article.id);
      onModerate?.();
    } catch {}
  };

  return (
    <article className="article-card relative group p-5 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:border-gray-300 dark:hover:border-gray-700 transition-all flex flex-col justify-between min-h-[140px] shadow-xs">
      <ArticleCover src={article.cover_url} />
      <div>
        <h3 className="article-cover-text font-semibold text-base text-gray-900 dark:text-gray-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors mb-1.5">
          <Link
            to={`/${encodeURIComponent(article.author_nickname)}/${encodeURIComponent(article.slug)}`}
            className="after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-blue-500"
          >
            <span className="line-clamp-2">{article.title || t('common.untitled')}</span>
          </Link>
        </h3>
        <div className="article-cover-text flex items-center flex-wrap gap-x-1 text-xs text-gray-500 dark:text-gray-400">
          {personal
            ? <span className="article-cover-text font-medium text-gray-600 dark:text-gray-300">{personalAccessLabel}</span>
            : <span>{t('articles.byAuthor', { author: article.author_nickname })}</span>}
          <span>·</span>
          <time dateTime={date}>{new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time>
          {!personal && article.access_state !== "public" && (
            <>
              <span>·</span>
              <span className={`article-cover-control capitalize px-2 py-0.5 rounded-full ${
                article.access_state === "blocked"
                  ? "bg-red-100 dark:bg-red-950 text-red-600"
                  : "bg-gray-100 dark:bg-gray-800"
              }`}>
                {article.access_state}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="article-cover-text flex items-center gap-4 text-xs text-gray-400 pt-3 border-t border-gray-100 dark:border-gray-800/60 mt-3">
        <span className="flex items-center gap-1">
          <Eye size={13} />
          {article.view_count ?? 0}
        </span>
        <span className="flex items-center gap-1">
          <Heart size={13} />
          {article.like_count ?? 0}
        </span>
        <span className="flex items-center gap-1">
          <MessageCircle size={13} />
          {article.comment_count ?? 0}
        </span>
        {personal && (
          <Link
            to={`/editor/${article.id}`}
            className="article-cover-text relative z-10 ml-auto p-1 -m-1 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            title={t('common.edit')}
            aria-label={t('common.edit')}
          >
            <PenTool size={14} />
          </Link>
        )}
        {isModerator && (
          <div className="relative z-10 flex items-center gap-1 ml-auto">
            {article.access_state === "blocked" ? (
              <button
                onClick={handleUnblock}
                className="article-cover-control px-2 py-0.5 text-xs rounded-md bg-green-100 dark:bg-green-950 text-green-700 hover:bg-green-200 dark:hover:bg-green-900 transition-colors"
              >
                {t('articles.unblock')}
              </button>
            ) : (
              <button
                onClick={handleBlock}
                className="article-cover-control px-2 py-0.5 text-xs rounded-md bg-yellow-100 dark:bg-yellow-950 text-yellow-700 hover:bg-yellow-200 dark:hover:bg-yellow-900 transition-colors"
              >
                {t('articles.block')}
              </button>
            )}
            <button
              onClick={handleDelete}
              className="article-cover-control px-2 py-0.5 text-xs rounded-md bg-red-100 dark:bg-red-950 text-red-600 hover:bg-red-200 dark:hover:bg-red-900 transition-colors"
            >
              {t('common.delete')}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
