import { canModerate } from "../api"
import { askConfirmation } from "@type-club/editor";
import { useCallback, useEffect, useRef, useState } from "react";
import { handleSendKey, ReplyPreview, type Reply } from '@type-club/editor'
import { Link, useLocation } from "react-router-dom";
import { commentsApi, Comment } from "../api";
import { useInstance } from "../context/InstanceContext"
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { Reply as ReplyIcon, Send, Trash2, Pencil, Check, X } from "lucide-react";

interface Props {
  articleId: number;
}

const PAGE_SIZE = 20;

export default function CommentSection({ articleId }: Props) {
  const { user } = useAuth();
  const { comments_open } = useInstance()
  const { t, language } = useLanguage();
  const [comments, setComments] = useState<Comment[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [loading, setLoading] = useState(true);
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editContent, setEditContent] = useState("");
  const [reply, setReply] = useState<Reply>()
  const composer = useRef<HTMLTextAreaElement>(null)
  const { hash, key } = useLocation()
  const focusId = Number(hash.match(/^#comment-(\d+)$/)?.[1]) || undefined
  const [focused, setFocused] = useState<Comment>()
  useEffect(() => {
    let active = true
    setFocused(undefined)
    if (focusId) commentsApi.focus(articleId, focusId).then(([item]) => {
      if (active) setFocused(item)
    }).catch(() => {})
    return () => { active = false }
  }, [articleId, focusId, key])
  const listRef = useRef<HTMLDivElement>(null);

  const fetchComments = useCallback(async () => {
    setLoading(true);
    try {
      const { items, total: tTotal } = await commentsApi.list(articleId, sort, page, PAGE_SIZE);
      setComments(items);
      setTotal(tTotal);
    } catch {
    } finally {
      setLoading(false);
    }
  }, [articleId, sort, page]);

  useEffect(() => {
    fetchComments();
  }, [fetchComments]);

  useEffect(() => {
    if (loading) return
    if (hash === '#comments') listRef.current?.scrollIntoView()
    else if (focused && focused.id === focusId) {
      document.getElementById('comment-' + focusId)?.scrollIntoView({ block: 'center' })
    }
  }, [loading, focused, focusId, hash])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const comment = await commentsApi.create(articleId, content.trim(), reply?.id);
      setReply(undefined)
      setContent("");
      if (sort === "newest") {
        setComments((prev) => [comment, ...prev]);
        setTotal((tot) => tot + 1);
      } else {
        fetchComments();
      }
    } catch (err: any) {
      setError(err.message || t('common.error'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (commentId: number) => {
    if (!await askConfirmation(t, t('comments.deleteConfirm'))) return;
    try {
      await commentsApi.delete(commentId);
      if (reply?.id === commentId) setReply(undefined)
      if (focused?.id === commentId) setFocused(undefined)
      setComments(prev => prev.filter(c => c.id !== commentId).map(c =>
        c.reply_to?.id === commentId ? { ...c, reply_to: undefined } : c))
      setTotal((tot) => tot - 1);
    } catch {
    }
  };

  const startEdit = (comment: Comment) => {
    setEditingId(comment.id);
    setEditContent(comment.content);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditContent("");
  };

  const saveEdit = async (commentId: number) => {
    if (!editContent.trim()) return;
    try {
      const updated = await commentsApi.update(commentId, editContent.trim());
      if (focused?.id === commentId) setFocused(updated)
      setComments(prev => prev.map(c => c.id === commentId ? updated :
        c.reply_to?.id === commentId ? { ...c, reply_to: { ...c.reply_to, text: updated.content } } : c))
      setEditingId(null);
    } catch {
    }
  };

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    if (days < 1) {
      const hours = Math.floor(diff / (1000 * 60 * 60));
      if (hours < 1) {
        const mins = Math.floor(diff / (1000 * 60));
        return mins < 1 ? t('comments.justNow') : t('comments.minutesAgo', { count: mins });
      }
      return t('comments.hoursAgo', { count: hours });
    }
    if (days < 7) return t('comments.daysAgo', { count: days });
    return date.toLocaleDateString(language === 'ru' ? 'ru-RU' : 'en-US');
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mt-8 pt-6 border-t border-gray-200 dark:border-gray-800" id="article-comments" ref={listRef}>
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-lg font-semibold">
          {t('comments.title')} {total > 0 && <span className="text-gray-400 font-normal">({total})</span>}
        </h3>
        <div className="flex items-center gap-1 text-sm">
          <button
            onClick={() => { setSort("newest"); setPage(1); }}
            className={`px-2 py-1 rounded-md transition-colors ${sort === "newest" ? "bg-gray-100 dark:bg-gray-800" : "hover:bg-gray-100 dark:hover:bg-gray-800"}`}
          >
            {t('comments.newest')}
          </button>
          <button
            onClick={() => { setSort("oldest"); setPage(1); }}
            className={`px-2 py-1 rounded-md transition-colors ${sort === "oldest" ? "bg-gray-100 dark:bg-gray-800" : "hover:bg-gray-100 dark:hover:bg-gray-800"}`}
          >
            {t('comments.oldest')}
          </button>
        </div>
      </div>

      {!comments_open ? <p className="mb-6 text-sm text-gray-500">
        {t("instance.disabledComments")}
      </p> : user ? (
        <form onSubmit={handleSubmit} className="mb-6">
          {reply && <ReplyPreview t={t} reply={reply} cancel={() => { setReply(undefined); composer.current?.focus() }}/>}
          <textarea
            ref={composer}
            title={t('chat.keys')}
            readOnly={submitting}
            onKeyDown={e => {
              const form = e.currentTarget.form
              handleSendKey(e.nativeEvent, () => form?.requestSubmit())
            }}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={t('comments.writePlaceholder')}
            maxLength={5000}
            rows={3}
            className="w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none text-sm"
          />
          {error && <p className="text-red-500 text-xs mt-1">{error}</p>}
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs text-gray-400">{content.length}/5000</span>
            <button
              type="submit"
              disabled={!content.trim() || submitting}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              <Send size={14} />
              {t(submitting ? 'comments.posting' : reply ? 'chat.reply' : 'comments.post')}
            </button>
          </div>
        </form>
      ) : (
        <div className="mb-6 p-4 rounded-xl bg-gray-50 dark:bg-gray-900 text-center text-sm text-gray-500">
          <Link to="/login" className="text-blue-600 hover:underline">{t('comments.signInToComment')}</Link>
        </div>
      )}

      {loading ? (
        <div className="text-center py-10 text-gray-400 text-sm">{t('comments.loading')}</div>
      ) : !focused && comments.length === 0 ? (
        <div className="text-center py-10 text-gray-400 text-sm">{t('comments.empty')}</div>
      ) : (
        <div className="space-y-4">
          {(focused && !comments.some(c => c.id === focused.id) ? [focused, ...comments] : comments).map((comment) => {
            const isAuthor = user?.id === comment.user_id;
            const isModerator = canModerate(user);
            return (
              <div key={comment.id} id={'comment-' + comment.id} className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900 target:ring-2 target:ring-blue-500">
                <div className="flex items-center gap-2 mb-2">
                  <Link
                    to={`/${comment.author_nickname}`}
                    className="text-sm font-medium hover:text-blue-600 transition-colors"
                  >
                    {comment.author_nickname}
                  </Link>
                  <span className="text-xs text-gray-400">{formatDate(comment.updated_at)}</span>
                  {comment.updated_at !== comment.created_at && (
                    <span className="text-xs text-gray-400 italic">{t('comments.edited')}</span>
                  )}
                </div>
                {comment.reply_to && <ReplyPreview reply={comment.reply_to} t={t}/>}
                {editingId === comment.id ? (
                  <div>
                    <textarea
                      onKeyDown={e => handleSendKey(e.nativeEvent, () => void saveEdit(comment.id))}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      maxLength={5000}
                      rows={2}
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none text-sm"
                    />
                    <div className="flex items-center gap-2 mt-2">
                      <button
                        onClick={() => saveEdit(comment.id)}
                        disabled={!editContent.trim()}
                        className="flex items-center gap-1 px-3 py-1 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors"
                      >
                        <Check size={12} /> {t('common.save')}
                      </button>
                      <button
                        onClick={cancelEdit}
                        className="flex items-center gap-1 px-3 py-1 rounded-md border border-gray-300 dark:border-gray-700 text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                      >
                        <X size={12} /> {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm whitespace-pre-wrap break-words">{comment.content}</p>
                )}
                {user && editingId !== comment.id && (
                  <div className="flex items-center gap-2 mt-2">
                    {comments_open && <button disabled={submitting} onClick={() => {
                      setReply({ id: comment.id, nickname: comment.author_nickname, text: comment.content })
                      composer.current?.focus({ preventScroll: true })
                      composer.current?.scrollIntoView({ block: 'center' })
                    }} className="flex items-center gap-1 text-xs text-gray-500 hover:text-blue-600">
                      <ReplyIcon size={13}/> {t('chat.reply')}
                    </button>}
                    {isAuthor && (
                      <button
                        onClick={() => startEdit(comment)}
                        className="flex items-center gap-1 text-xs text-gray-400 hover:text-blue-600 transition-colors"
                      >
                        <Pencil size={12} /> {t('myArticles.edit')}
                      </button>
                    )}
                    {(isAuthor || isModerator) && <button
                      onClick={() => handleDelete(comment.id)}
                      className="flex items-center gap-1 text-xs text-gray-400 hover:text-red-600 transition-colors"
                    >
                      <Trash2 size={12} /> {t('common.delete')}
                    </button>}
                  </div>
                )}
              </div>
            );
          })}
          {totalPages > 1 && (
            <div className="flex justify-center mt-6">
              <button
                onClick={() => setPage((p) => p + 1)}
                disabled={page >= totalPages}
                className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-700 text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 transition-colors"
              >
                {page >= totalPages ? t('comments.noMoreComments') : t('comments.loadMore', { page: page + 1, totalPages })}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
