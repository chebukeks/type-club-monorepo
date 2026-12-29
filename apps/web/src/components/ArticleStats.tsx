import { useEffect, useRef, useState, useCallback } from "react";
import { statsApi } from "../api";
import { useInstance } from "../context/InstanceContext";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { Check, Heart, Eye, Link, Download } from "lucide-react";

interface Props {
  articleId: number;
  initialViews: number;
  initialLikes: number;
  initialLiked: boolean;
  onDownload?: () => void;
  downloadError?: string;
}

const linkActionClass = "flex items-center gap-1.5 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors";

export default function ArticleStats({ articleId, initialViews, initialLikes, initialLiked, onDownload, downloadError }: Props) {
  const { view_tracking } = useInstance();
  const { user } = useAuth();
  const { t } = useLanguage();
  const [views, setViews] = useState(initialViews);
  const [likes, setLikes] = useState(initialLikes);
  const [liked, setLiked] = useState(initialLiked);
  const [likePending, setLikePending] = useState(false);
  const [copied, setCopied] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const viewRecorded = useRef(false);

  const handleLike = async () => {
    if (!user || likePending) return;
    setLikePending(true);
    try {
      const res = await statsApi.like(articleId);
      setLiked(res.liked);
      setLikes(res.count);
    } catch {
    } finally {
      setLikePending(false);
    }
  };

  const handleCopyLink = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const recordView = useCallback(async () => {
    if (viewRecorded.current) return;
    const key = `viewed_${articleId}`;
    if (sessionStorage.getItem(key)) return;
    try {
      const res = await statsApi.view(articleId);
      setViews(res.count);
      sessionStorage.setItem(key, "1");
      viewRecorded.current = true;
    } catch {
    }
  }, [articleId]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || view_tracking === false) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          recordView();
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [recordView, view_tracking]);

  return (
    <>
      <div ref={sentinelRef} className="h-px" />
      <div className="mt-6 pt-6 border-t border-gray-200 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-5 text-sm text-gray-500">
          <span className="flex items-center gap-1.5">
            <Eye size={16} />
            {t('readArticle.views', { count: views })}
          </span>
          <button
            onClick={handleLike}
            aria-pressed={liked}
            aria-label={t('readArticle.like')}
            disabled={!user || likePending}
            title={user ? (liked ? t('readArticle.unlike') : t('readArticle.like')) : t('readArticle.signInToLike')}
            className={`tc-like flex items-center gap-1.5 transition-colors ${
              liked ? "text-red-500" : "text-gray-500"
            } ${user ? "hover:text-red-500 cursor-pointer" : "cursor-default"}`}
          >
            <Heart size={16} fill={liked ? "currentColor" : "transparent"} />
            {likes}
          </button>
          <button
            onClick={handleCopyLink}
            className={linkActionClass}
            title={t('readArticle.copyLink')}
          >
            {copied ? <Check size={16} className="animate-in zoom-in-75 text-green-600 dark:text-green-400" /> : <Link size={16} />}
            <span className="grid" aria-live="polite">
              <span className={`col-start-1 row-start-1 ${copied ? "invisible" : ""}`}>{t('readArticle.copyLink')}</span>
              <span className={`col-start-1 row-start-1 ${copied ? "" : "invisible"}`}>{t('readArticle.copied')}</span>
            </span>
          </button>
          {onDownload && (
            <button type="button" onClick={onDownload} className={linkActionClass} title={t('publish.downloadArticle')}>
              <Download size={16} />
              {t('publish.downloadArticle')}
            </button>
          )}
        </div>
        {downloadError && <p role="alert" className="mt-2 text-sm text-red-600">{downloadError}</p>}
      </div>
    </>
  );
}
