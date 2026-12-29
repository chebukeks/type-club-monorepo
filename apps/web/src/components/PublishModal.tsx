import { PublicationNotice, usePublicationForm } from "@type-club/editor";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Submission } from "./Reviews";
import { useInstance, usePublicationRights } from "../context/InstanceContext";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { X, Copy, Check, ExternalLink } from "lucide-react";
import CollaborationModal from "./CollaborationModal";
import { downloadMarkdown, saveMarkdown } from "../downloadMarkdown";
import { api } from "../api";
import { ArticleDownload, PublicationDialog, PublicationAccess, PublicationFields, PublicationReview, type Edition, type PublicationInfo, type PublicationOptions } from "@type-club/editor";

interface PublishModalProps {
  draft: Edition;
  edition: PublicationInfo;
  currentState: string;
  currentSlug: string;
  articleId?: number | null;
  currentPublication: PublicationOptions;
  onApply: (accessState: string, slug: string, publication: PublicationOptions, draft: Edition, publish: boolean) => Promise<void>;
  onClose: () => void;
}

const VALID_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function slugError(s: string): string | null {
  if (!s.trim()) return "Slug cannot be empty";
  if (!VALID_SLUG.test(s)) return "Use only a–z, 0–9, and hyphens (not at start/end, no consecutive)";
  if (s.length > 80) return "Slug is too long (max 80)";
  return null;
}

export default function PublishModal({
  draft,
  edition,
  currentState,
  currentSlug,
  articleId,
  currentPublication,
  onApply,
  onClose,
}: PublishModalProps) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const username = user?.nickname || "username";
  const form = usePublicationForm(user?.id, articleId ? String(articleId) : undefined, {
    accessState: currentState, slug: currentSlug || generateRandomSlug(), publication: currentPublication,
  });
  const { accessState, slug, publication } = form;
  const [reviewed] = useState(draft);
  const [copied, setCopied] = useState(false);
  const [showCollab, setShowCollab] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const review = useInstance().publication_policy === "review";
  const downloads = useInstance().exports_enabled !== false;
  const rights = usePublicationRights();
  const states = [
    { value: "private", label: t('publish.private'), desc: t('publish.privateDesc') },
    { value: "link", label: t('publish.link'), desc: t('publish.linkDesc') },
    { value: "public", label: t('publish.public'), desc: t('publish.publicDesc') },
  ].filter(({value}) => value === "private" || value === currentState || (value === "link" ? rights.link : rights.public));

  const handleSlugChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const filtered = raw.toLowerCase().replace(/[^a-z0-9-]/g, "").replace(/--+/g, "-");
    if (filtered.length <= 80) form.change({ slug: filtered });
  };

  const finalSlug = slug.trim();
  const error = slugError(finalSlug);

  const handleApply = async (publish: boolean) => {
    if (error || saving || form.offline) return;
    setSaving(true);
    setSaveError("");
    try {
      await onApply(accessState, finalSlug, publication, reviewed, publish && accessState !== "private");
      form.clear();
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t('publish.publishFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = () => {
    const url = `${window.location.origin}/${username}/${currentSlug}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <PublicationDialog label={t('publish.title')} onClose={() => { if (showCollab) setShowCollab(false); else if (!saving) onClose() }}>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-black/50 backdrop-blur-sm animate-in fade-in duration-150" onClick={() => { if (!saving && !showCollab) onClose() }}>
        <div
          className="web-publish flex flex-col min-w-0 bg-white dark:bg-gray-900 border border-gray-200/80 dark:border-gray-800/80 rounded-2xl shadow-2xl w-full max-w-lg max-h-full overflow-hidden [overflow-wrap:anywhere] animate-in fade-in zoom-in-95 duration-150 ease-out"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex shrink-0 items-center justify-between px-4 sm:px-6 py-3 border-b border-gray-200 dark:border-gray-800">
            <h2 className="text-lg font-bold">{t('publish.title')}</h2>
            <button disabled={saving} onPointerDown={e => e.preventDefault()} aria-label={t('common.close')} onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800">
              <X size={18} />
            </button>
          </div>

          <div className="min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4">
            {review && (articleId ? <Submission id={articleId} draft={reviewed}/> : <p>{t("instance.saveFirst")}</p>)}
            <PublicationNotice form={form} t={t} />
            <PublicationReview draft={reviewed} previous={edition.published_snapshot}
              date={edition.publication_updated_at} t={t} interactive={publication.checkbox_mode !== 'disabled'}
              tasks={publication.checkbox_mode === 'document' ? edition.shared_tasks : null}
              saveCopy={downloads ? async () => saveMarkdown(reviewed.content, currentSlug + '-draft') : undefined}
              restore={!form.offline && articleId && edition.published_snapshot ? async () => {
                await api.post('/articles/' + articleId + '/restore-publication', {
                  working_content: reviewed.content, published_content: edition.published_snapshot!.content,
                });
                onClose();
              } : undefined} />
            {states.length < 3 && <p className="mb-3 text-sm text-gray-500">{t("instance.publishRestricted")}</p>}
            <PublicationAccess form={form} states={states} t={t} />
            <details className="tc-publish-options rounded-xl bg-gray-50 dark:bg-gray-800/60 px-3 py-2 font-medium">
              <summary>{t('publish.moreOptions')}</summary>
              <PublicationFields downloads={downloads} value={publication} onChange={publication => form.change({ publication })} disabled={saving} t={t} />
            </details>

            <div className="mb-6">
              <label htmlFor="publication-slug" className="block text-sm font-medium mb-1">{t('publish.slug')}</label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-1 text-sm text-gray-600 dark:text-gray-300">
                <span className="sm:max-w-1/2">{window.location.host}/{username}/</span>
                <input
                  id="publication-slug"
                  type="text"
                  value={slug}
                  onChange={handleSlugChange}
                  className={`min-w-0 sm:flex-1 px-3 py-2 text-base sm:text-sm rounded-lg border bg-transparent text-gray-900 dark:text-gray-100 outline-none transition-colors ${
                    error ? "border-red-400 dark:border-red-600" : "border-gray-200 dark:border-gray-700 focus:border-blue-500"
                  }`}
                  placeholder="my-article"
                />
              </div>
              {error && (
                <p className="text-red-500 text-xs mt-1">{error}</p>
              )}
            </div>

            {currentState !== 'private' && currentSlug && <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
              <Link
                to={`/${username}/${currentSlug}`}
                target="_blank"
                className="flex-1 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-medium text-center hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors inline-flex items-center justify-center gap-1.5"
              >
                <ExternalLink size={14} /> {t('publish.viewArticle')}
              </Link>
              <button
                onPointerDown={e => e.preventDefault()}
                onClick={handleCopy}
                className="flex-1 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors inline-flex items-center justify-center gap-1.5"
              >
                {copied ? <><Check size={14} className="text-green-500" /> {t('publish.copied')}</> : <><Copy size={14} /> {t('publish.copyLink')}</>}
              </button>
            </div>}

            {articleId && (
              <button
                onPointerDown={e => e.preventDefault()}
                onClick={() => setShowCollab(true)}
                className="w-full mt-2 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                {t('publish.collabBtn')}
              </button>
            )}
            {downloads && articleId && (
              <ArticleDownload key={articleId} t={t} disabled={saving}
                onDownload={includeNotes => downloadMarkdown(articleId, currentSlug, includeNotes)} />
            )}
          </div>
          <footer className="shrink-0 border-t border-gray-200 dark:border-gray-800 px-4 sm:px-6 py-3">
            {saveError && <p role="alert" className="mb-2 text-sm text-red-600">{saveError}</p>}
            <button
              onPointerDown={e => e.preventDefault()}
              onClick={() => handleApply(!review)}
              disabled={form.offline || !!error || saving}
              className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {saving ? t('publish.publishing') : review && accessState !== 'private' ? t('publish.keep') : accessState === 'private'
                ? t(currentState === 'private' ? 'publish.draft' : 'publish.withdraw')
                : t(currentState === 'private' ? 'publish.publish' : 'publish.refresh')}
            </button>
            {!review && currentState !== 'private' && accessState !== 'private' && <button
              className="w-full mt-2 py-2" onPointerDown={e => e.preventDefault()}
              disabled={form.offline || !!error || saving} onClick={() => handleApply(false)}>{t('publish.keep')}</button>}
          </footer>
        </div>
        {showCollab && articleId && (
          <CollaborationModal
            articleId={articleId}
            onClose={() => setShowCollab(false)}
            onBack={() => setShowCollab(false)}
          />
        )}
      </div>
    </PublicationDialog>
  );
}

export function generateRandomSlug(): string {
  return Math.random().toString(36).substring(2, 10);
}

function _slugify(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[-\s]+/g, "-");
  return cleaned || generateRandomSlug();
}
