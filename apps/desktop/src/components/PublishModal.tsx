import { useDesktopSync } from "./SyncCenter";
import { syncStore } from "../utils/syncStore";
import { projectImages } from "../utils/syncImages";
import { markdownText } from "../utils/fileExchange";
import { useOffline } from "../utils/offlineMode";
import { PublicationNotice, usePublicationForm } from "@type-club/editor";
import { useState, useEffect, useRef } from "react";
import { Link2 } from "lucide-react";
import { config } from "../config";
import { useAuth } from "../context/AuthContext";
import { useEditor } from "../context/EditorContext";
import { api, articlesApi } from "../api";
import { ArticleDownload, PublicationDialog, PublicationAccess, PublicationFields, PublicationReview, defaultPublication, type PublicationInfo } from "@type-club/editor";

interface PublishModalProps {
  onClose: () => void;
  linked?: number;
  linkedFile?: boolean;
}

const VALID_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function getSlugError(s: string, t: (k: any) => string): string | null {
  if (!s.trim()) return t('publish.slugErrorEmpty');
  if (!VALID_SLUG.test(s)) return t('publish.slugErrorChars');
  if (s.length > 80) return t('publish.slugErrorLength');
  return null;
}

export function generateRandomSlug(): string {
  return Math.random().toString(36).substring(2, 10);
}

export function PublishModal({ onClose, linked, linkedFile }: PublishModalProps) {
  const offline = useOffline();
  const { user } = useAuth();
  const { state, dispatch, t, fetchOnlineArticles, saveActiveFile } = useEditor();
  const username = user?.nickname || "username";

  const activeTab = state.tabs.find((tab) => tab.id === state.activeTabId);
  const [source] = useState(activeTab?.content ?? "");
  const [articleContent, setArticleContent] = useState(source);
  const [diverged, setDiverged] = useState(false);
  const [edition, setEdition] = useState<PublicationInfo | undefined>(activeTab?.edition);
  const [initialAccess, setInitialAccess] = useState(edition?.access_state ?? "private");
  const articleId = linked ?? activeTab?.articleId;
  const controller = useDesktopSync();
  const link = controller?.sync.links.find(item => articleId ? item.article === articleId : item.path === activeTab?.filePath);
  const [linkAfter, setLinkAfter] = useState(false);
  const [unlinked, setUnlinked] = useState(false);
  const isExisting = !!articleId;

  const [loading, setLoading] = useState(isExisting);

  const defaultFn = activeTab?.fileName?.replace(/\.(md|markdown)$/i, "") || t('common.untitled');
  const [title, setTitle] = useState(defaultFn);
  const form = usePublicationForm(user?.id, articleId ? String(articleId) :
    activeTab?.isDraft ? undefined : activeTab?.filePath, {
    accessState: initialAccess, publication: edition?.publication ?? defaultPublication,
    slug: edition?.slug ?? (isExisting ? _slugify(defaultFn) : generateRandomSlug()),
  });
  const { accessState, publication, slug } = form;
  const [verified, setVerified] = useState(!articleId);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<"idle" | "publishing" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");

  const states = [
    { value: "private", label: t('publish.private'), desc: t('publish.privateDesc') },
    { value: "link", label: t('publish.link'), desc: t('publish.linkDesc') },
    { value: "public", label: t('publish.public'), desc: t('publish.publicDesc') },
  ];

  const overlayMouseDownRef = useRef(false);

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    overlayMouseDownRef.current = (e.target === e.currentTarget);
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && overlayMouseDownRef.current) {
      onClose();
    }
    overlayMouseDownRef.current = false;
  };

  // Fetch existing article data
  useEffect(() => {
    if (!articleId || form.offline || offline) { setLoading(false); return; }
    setLoading(true);
    setVerified(false);
    let cancelled = false;
    (async () => {
      try {
        const article = await articlesApi.get(articleId);
        if (cancelled) return;
        if (linked && user) {
          const binding = (await syncStore.list(user.id)).find(link => link.article === linked && link.path === activeTab?.filePath);
          if (cancelled) return;
          if (activeTab?.isModified || !binding || binding.pending || binding.imageChanges || article.author_id !== user.id ||
              markdownText(article.content) !== projectImages(markdownText(source), binding.images)) {
            setDiverged(true);
            return;
          }
          setArticleContent(article.content);
        }
        if (!form.remember) setTitle(article.title);
        setVerified(true);
        setErrorMsg("");
        setEdition(article);
        setInitialAccess(article.access_state);
        if (!form.remember) form.change({ accessState: article.access_state,
          publication: article.publication ?? defaultPublication, slug: article.slug });
      } catch {
        if (!cancelled) {
          setStatus('error');
          setErrorMsg(t('publish.publishFailed'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [articleId, form.offline, offline]);

  const titleError = !title.trim() ? t('publish.titleError') : null;

  const handleSlugChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const filtered = raw
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "")
      .replace(/--+/g, "-");
    if (filtered.length <= 80) form.change({ slug: filtered });
  };

  const finalSlug = slug.trim();
  const serr = getSlugError(finalSlug, t);

  const handlePublish = async (publish: boolean) => {
    if (!verified || offline || form.offline || serr || titleError) return;
    setStatus("publishing");
    setErrorMsg("");
    try {
      if (articleId) {
        const updated = await articlesApi.update(articleId, {
          title: title.trim(),
          publish_snapshot: publish && accessState !== "private"
            ? { title: title.trim(), content: articleContent } : undefined,
          access_state: accessState,
          slug: finalSlug,
          publication,
        });
        dispatch({ type: 'SET_PUBLICATION', payload: { articleId, title: updated.title, edition: updated } });
      } else {
        let path = activeTab?.filePath;
        if (linkAfter && activeTab) {
          if (activeTab.isDraft || !path) {
            const saved = await window.api.saveFileAs(source, defaultFn + ".md", true);
            if (!saved) { setStatus("idle"); return; }
            path = saved.filePath;
            dispatch({ type: "SAVE_DRAFT_SUCCESS", payload: { tabId: activeTab.id, filePath: path,
              fileName: path.split(/[/\\]/).pop()!, content: source } });
          } else if (activeTab.isModified) await saveActiveFile();
          if (!/\.(md|markdown)$/i.test(path) || markdownText(await window.api.readFile(path, { silent: true })) !== markdownText(source)) {
            throw Error(t("desktop.saveFirst"));
          }
        }
        const created = await articlesApi.create({
          title: title.trim(),
          content: articleContent,
          access_state: accessState,
          slug: finalSlug,
          publication,
        });
        if (linkAfter && controller && path) {
          try {
            await controller.sync.put({ id: crypto.randomUUID(), account: controller.account, path,
              article: created.id, mode: "manual", title: created.title, role: "author", base: markdownText(source) });
          } catch { setUnlinked(true); }
        }
      }
      form.clear();
      setStatus("done");
      if (state.sidebarMode === "online") void fetchOnlineArticles();
    } catch (err: any) {
      setErrorMsg(err.message || t('publish.publishFailed'));
      setStatus("error");
    }
  };

  const handleCopy = () => {
    const url = `${config.siteUrl}/${username}/${finalSlug}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  if (status === "done") {
    return (
      <PublicationDialog label={t('publish.title')} onClose={onClose}>
        <div className="modal-overlay" onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
          <div
            className="modal-panel"
            style={{ textAlign: "center" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: "28px", marginBottom: "12px", color: "var(--accent)" }}>✓</div>
            <h2 className="modal-title" style={{ marginBottom: "8px" }}>
              {accessState === 'private' ? t('publish.savedPrivate') : isExisting ? t('publish.updated') : t('publish.published')}
            </h2>
            {unlinked && <p role="alert">{t('desktop.savedUnlinked')}</p>}
            {accessState !== 'private' && <p style={{ fontSize: "13px", color: "var(--text-muted)", marginBottom: "16px" }}>
              {`${new URL(config.siteUrl).hostname}/${username}/${finalSlug}`}
            </p>}
            <div style={{ display: "flex", gap: "8px", justifyContent: "center" }}>
              {accessState !== 'private' && <button onClick={handleCopy} className="btn-primary" style={{ width: "auto" }}>
                {copied ? t('publish.copied') : t('publish.copyLink')}
              </button>}
              <button aria-label={t('common.close')} onClick={onClose} className="btn-secondary">
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      </PublicationDialog>
    );
  }

  return (
    <PublicationDialog label={t('publish.title')} onClose={onClose}>
      <div className="modal-overlay" onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
        <div
          className="modal-panel"
          style={{ maxWidth: "490px", maxHeight: "calc(100vh - 32px)", overflowY: "auto" }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-header">
            <h2 className="modal-title">
              {isExisting ? t('publish.updateArticle') : t('publish.shareToTypeClub')}
            </h2>
            <button aria-label={t('common.close')} onClick={onClose} className="modal-close">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {controller && link && <div className="tc-publish-sync">
            <button type="button" className="btn-secondary" disabled={controller.busy || status === "publishing" ||
              (!controller.sync.reviews[link.id] && (controller.blocked || !!link.paused))}
              onClick={() => {
                const review = controller.sync.reviews[link.id];
                onClose();
                void controller.action(() => review ? controller.view(link, review) : controller.run(link));
              }}>{t(controller.sync.reviews[link.id] ? 'fileSync.review' : 'fileSync.run')}</button>
            <label><input type="checkbox" checked={link.mode === "auto"} disabled={controller.busy || !!link.pending || controller.sync.statuses[link.id] === "busy"}
              onChange={event => {
                const mode = event.target.checked ? "auto" : "manual";
                void controller.action(() => controller.sync.put({ ...link, mode, customMode: true }));
              }}/>{t('fileSync.auto')}</label>
          </div>}
          {diverged || (linkedFile && !linked) || (link && !articleId) ? <section>
            <p>{t(link?.pending || !linked ? 'fileSync.publishPending' : 'fileSync.beforePublish')}</p>
          </section> : loading ? (
            <div style={{ padding: "40px 0", textAlign: "center" }}>
              <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>{t('common.loading')}</div>
            </div>
          ) : (
            <>
              {status === "error" && <div className="modal-error">{errorMsg}</div>}
              <PublicationNotice form={form} t={t} />
              <PublicationReview hidePreview draft={{title: title.trim(), content: articleContent}}
                previous={edition?.published_snapshot} date={edition?.publication_updated_at}
                t={t} interactive={publication.checkbox_mode !== 'disabled'}
                tasks={publication.checkbox_mode === 'document' ? edition?.shared_tasks : null}
                saveCopy={async () => { await window.api.saveFileAs(articleContent, finalSlug + '-draft.md'); }}
                restore={verified && !form.offline && articleId && edition?.published_snapshot ? async () => {
                  await api.post('/articles/' + articleId + '/restore-publication', {
                    working_content: articleContent, published_content: edition.published_snapshot!.content,
                  });
                  onClose();
                } : undefined} />
              {accessState !== 'private' && <p style={{fontSize: 13, marginBottom: 12}}>{t('publish.frozen')}</p>}

              <div style={{ marginBottom: "16px" }}>
                <label className="modal-label">{t('publish.articleTitle')}</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className={`modal-input ${titleError ? "error" : ""}`}
                  placeholder={t('publish.titlePlaceholder')}
                />
                {titleError && <p className="modal-field-error">{titleError}</p>}
              </div>

              {controller && !link && !linkedFile && !articleId && (activeTab?.isDraft || /\.(md|markdown)$/i.test(activeTab?.filePath ?? '')) &&
                <div className="tc-publish-sync"><label><input type="checkbox" checked={linkAfter} disabled={status === "publishing"}
                  onChange={event => setLinkAfter(event.target.checked)}/>{t('desktop.linkPublish')}</label>
                  {!activeTab?.isDraft && activeTab?.filePath && !linkAfter && <button type="button" className="tc-existing-article"
                    disabled={status === "publishing"} onClick={() => {
                      onClose();
                      controller.request({ path: activeTab.filePath });
                    }}>{t('fileSync.linkArticle')}</button>}
                </div>}
              <PublicationAccess form={form} states={states} />
              <details className="tc-publish-options">
                <summary>{t('publish.moreOptions')}</summary>
                <PublicationFields value={publication} onChange={publication => form.change({ publication })} disabled={status === "publishing"} t={t} />
              </details>

              <div style={{ marginBottom: "20px" }}>
                <label className="modal-label">{t('publish.slug')}</label>
                <div style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "12px", color: "var(--text-secondary)" }}>
                  <span>{new URL(config.siteUrl).hostname}/{username}/</span>
                  <input
                    type="text"
                    value={slug}
                    onChange={handleSlugChange}
                    className={`modal-input ${serr ? "error" : ""}`}
                    style={{ flex: 1, minWidth: 0, padding: "6px 8px" }}
                    placeholder="my-article"
                  />
                  <button
                    onClick={handleCopy}
                    disabled={!articleId || initialAccess === 'private' || finalSlug !== edition?.slug}
                    className="modal-close"
                    title={t('publish.copyLink')}
                  >
                    {copied ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                      </svg>
                    )}
                  </button>
                </div>
                {serr && <p className="modal-field-error">{serr}</p>}
              </div>

              {controller && !link && articleId && !linkedFile && (
                <div className="tc-publish-link">
                  <button type="button" className="btn-secondary" disabled={status === "publishing"}
                    onClick={() => { onClose(); controller.request({ article: articleId, title }); }}>
                    <Link2 size={15} aria-hidden="true"/>
                    {t('fileSync.linkLocal')}
                  </button>
                </div>
              )}
              <div className="tc-publish-actions">
                {initialAccess !== 'private' && accessState !== 'private' && <button
                  onPointerDown={e => e.preventDefault()} className="btn-secondary"
                  onClick={() => handlePublish(false)} disabled={!verified || offline || form.offline || !!serr || !!titleError || status === 'publishing'}>
                  {t('publish.keep')}
                </button>}
                <button
                  onPointerDown={e => e.preventDefault()}
                  onClick={() => handlePublish(true)}
                  disabled={!verified || offline || form.offline || !!serr || !!titleError || status === "publishing"}
                  className="btn-primary"
                >
                  {status === "publishing"
                    ? t('publish.publishing')
                    : accessState === 'private'
                      ? t(initialAccess === 'private' ? 'publish.draft' : 'publish.withdraw')
                      : t(initialAccess === 'private' ? 'publish.publish' : 'publish.refresh')}
                </button>
              </div>
              {articleId && (
                <ArticleDownload key={articleId} t={t} disabled={status === "publishing"}
                  onDownload={async includeNotes => {
                    const { content } = await articlesApi.download(articleId, includeNotes)
                    await window.api.saveFileAs(content, (title.trim() || defaultFn) + ".md")
                  }}/>
              )}
            </>
          )}
        </div>
      </div>
    </PublicationDialog>
  );
}

function _slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[-\s]+/g, "-");
}
