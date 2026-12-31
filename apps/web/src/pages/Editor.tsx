import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { Link, useParams, useNavigate, useSearchParams } from "react-router-dom";
import { api, articlesApi, collaborationApi, type GuestCollaboration } from "../api";
import { FileProposals } from "@type-club/editor";
import { MarkdownEditor, EditorMode } from "../components/MarkdownEditor";
import EditorHeader from "../components/EditorHeader";
import PublishModal from "../components/PublishModal";
import { generateRandomSlug } from "../slug";
import TableOfContents from "../components/TableOfContents";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useCollaboration } from "../hooks/useCollaboration";
import { trackEditorViewport } from "../utils/keyboardOffset";
import { defaultPublication, publicationLabel, type Edition, type PublicationInfo, type PublicationOptions, type TocItem, type SuggestionItem } from "@type-club/editor";

export function GuestEditor() {
  const { id } = useParams();
  const stored = sessionStorage.getItem(`collaboration-guest:${id}`);
  const guest = useMemo(() => {
    try {
      return stored ? JSON.parse(stored) as GuestCollaboration : null;
    } catch {
      return null;
    }
  }, [stored]);
  return guest ? <Editor key={id} guest={guest} /> : <GuestEditorUnavailable />;
}

function GuestEditorUnavailable() {
  const { t } = useLanguage();
  return <div className="p-6">
    <p role="alert">{t("join.unavailable")}</p>
    <Link to="/" className="text-blue-600 dark:text-blue-400">{t("auth.goHome")}</Link>
  </div>;
}

export default function Editor({ guest }: { guest?: GuestCollaboration }) {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useLanguage();
  const isNew = !id;
  const initialSuggest = searchParams.get("mode") === "suggest";

  const [articleId, setArticleId] = useState<number | null>(id ? parseInt(id) : null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [editorMode, setEditorMode] = useState<EditorMode>("seamless");
  const [autosave, setAutosave] = useState(true);
  const [showPublish, setShowPublish] = useState(false);
  const [edition, setEdition] = useState<PublicationInfo>({});
  const status = useMemo(() => publicationLabel(edition, { title, content }), [title, content, edition]);
  const [accessState, setAccessState] = useState("private");
  const [publication, setPublication] = useState(defaultPublication);
  const [slug, setSlug] = useState("");
  const [authorNickname, setAuthorNickname] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [loaded, setLoaded] = useState(id ? false : true);
  const [userRole, setUserRole] = useState<"author" | "co_author" | "editor" | null>(guest?.role ?? null);
  const [suggestionModeActive, setSuggestionModeActive] = useState(initialSuggest);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);

  const containerRef = useRef<HTMLDivElement>(null);
  const viewportCleanup = useRef<(() => void) | undefined>();
  const attachViewport = useCallback((element: HTMLDivElement | null) => {
    viewportCleanup.current?.();
    viewportCleanup.current = element ? trackEditorViewport(element) : undefined;
  }, []);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const docScale = 1.0;
  const docHalfWidth = 430 * docScale;
  const leftPos = containerWidth / 2 + docHalfWidth + 16;
  const rightPos = 24;
  const availableWidth = containerWidth - rightPos - leftPos;

  const showRightSidebar = availableWidth >= 180 && containerWidth >= 900;

  const { user } = useAuth();
  const accountId = user?.id;
  const editorUser = guest ?? user;
  const collab = useCollaboration(loaded && userRole ? articleId : null, editorUser, userRole, guest?.token);
  // Collaboration is active for any saved article; the collab-server then owns
  // content persistence, so the client only manages metadata (title/slug/state).
  const collabActive = collab.config !== null;

  const autosaveRef = useRef(autosave);
  const cameraBusy = useRef(false);
  const onCameraBusy = useCallback((busy: boolean) => { cameraBusy.current = busy; }, []);
  autosaveRef.current = autosave;
  const contentRef = useRef(content);
  contentRef.current = content;
  const [canRename, setCanRename] = useState(true);
  const savedTitle = useRef(title);
  const titleRef = useRef(title);
  titleRef.current = title;

  // Load existing article & determine user role
  useEffect(() => {
    if (!articleId || (!guest && !accountId)) return;
    let cancelled = false;
    const loadArticle = guest ? collaborationApi.guestArticle(guest) : articlesApi.get(articleId);
    loadArticle.then(async (a) => {
      if (cancelled) return;
      const role = guest?.role ?? (a.author_id === accountId ? "author" :
        (await collaborationApi.list(articleId)).find((member) => member.user_id === accountId && member.accepted)?.role);
      if (cancelled) return;
      if (!role) {
        navigate("/my-articles", { replace: true });
        return;
      }
      setUserRole(role);
      setCanRename(a.can_rename ?? role !== "editor");
      savedTitle.current = a.title;
      setTitle(a.title);
      setContent(a.content);
      setEdition(a);
      setAccessState(a.access_state);
      setPublication(a.publication ?? defaultPublication);
      setSlug(a.slug || generateRandomSlug());
      setAuthorNickname(a.author_nickname || "");
      setLoaded(true);

    }).catch(() => {
      if (cancelled) return;
      if (guest) setLoadError(true);
      else navigate("/my-articles", { replace: true });
    });
    return () => { cancelled = true; };
  }, [articleId, guest, accountId, navigate]);

  // Autosave
  // Collaborative saves can advance the publication while the editor is open.
  useEffect(() => {
    if (!showPublish || !articleId || !publication.auto_update) return;
    let active = true;
    articlesApi.get(articleId).then(latest => {
      if (active) setEdition(latest);
    }).catch(() => { /* Keep the last known edition while offline. */ });
    return () => { active = false; };
  }, [showPublish, articleId, publication.auto_update]);

  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  useEffect(() => {
    if (guest || userRole === "editor" || showPublish) return;
    const interval = setInterval(async () => {
      if (!autosaveRef.current) return;
      // Creating a draft navigates away from the file input waiting for Android.
      if (!articleId && cameraBusy.current) return;
      if (articleId && !loadedRef.current) return;
      if (!titleRef.current.trim() && !contentRef.current.trim()) return;
      try {
        if (articleId) {
          // Content is owned and persisted by the collab-server. Only sync
          // metadata (title) from the client to avoid clobbering the live doc.
          const title = titleRef.current;
          if (!canRename || savedTitle.current === title) return;
          await articlesApi.update(articleId, { title });
          savedTitle.current = title;
        } else {
          const defaultSlug = generateRandomSlug();
          const res = await articlesApi.create({ title: titleRef.current || t('common.untitled'), content: contentRef.current, slug: defaultSlug });
          setArticleId(res.id);
          setSlug(res.slug || defaultSlug);
          navigate(`/editor/${res.id}`, { replace: true });
        }
      } catch {
        // silently fail on autosave
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [articleId, guest, navigate, t, userRole, canRename, showPublish]);

  const handlePublish = useCallback(
    async (newState: string, newSlug: string, options: PublicationOptions, reviewed: Edition, publish: boolean) => {
      const metadata = { access_state: newState, slug: newSlug, publication: options };
      if (!articleId) {
        const res = await articlesApi.create({ ...reviewed, ...metadata });
        setArticleId(res.id);
        navigate(`/editor/${res.id}`, { replace: true });
      } else {
        const res = await articlesApi.update(articleId, {
          ...metadata, title: titleRef.current || t('common.untitled'),
          publish_snapshot: publish ? reviewed : undefined,
        });
        setEdition(res);
      }
      setAccessState(newState);
      setSlug(newSlug);
      setPublication(options);
    },
    [articleId, navigate, t]
  );

  if (loadError || (guest && collab.denied)) {
    return <GuestEditorUnavailable />;
  }

  if (articleId && !loaded) {
    return (
      <div className="h-screen flex items-center justify-center bg-[var(--bg-base)]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div ref={attachViewport} className="flex flex-col overflow-hidden md:h-screen max-md:fixed max-md:inset-0 max-md:pb-[var(--editor-bottom,0px)] max-md:bg-white dark:max-md:bg-gray-950">
      {import.meta.env.VITE_FILE_SYNC === 'true' && articleId && userRole === 'author' &&
        <FileProposals key={articleId} article={articleId} api={api} t={t} />}
      <EditorHeader
        title={title}
        canRename={canRename}
        setTitle={setTitle}
        guestNickname={guest?.nickname}
        editorMode={editorMode}
        setEditorMode={(m) => {
          setEditorMode(m);
          if (m !== "seamless") setSuggestionModeActive(false);
        }}
        onPublish={() => {
          if (userRole === "author" || isNew) {
            window.dispatchEvent(new Event('editor-flush-sync'));
            setShowPublish(true);
          }
        }}
        isNew={isNew}
        publicationLabel={accessState === 'private' ? t('editor.publish') : status === 'publish.changed' ? t('publish.refresh') : t('publish.title')}
        publicationStatus={t(status)}
        articleId={articleId}
        slug={slug}
        authorNickname={authorNickname}
        collabActive={collabActive}
        collabSynced={collab.synced}
        userRole={userRole}
        suggestionModeActive={suggestionModeActive}
        onToggleSuggestionMode={(active) => {
          setSuggestionModeActive(active);
          if (active) setEditorMode("seamless");
        }}
      />

      <div ref={containerRef} className="flex-1 relative flex flex-col overflow-hidden">
        <MarkdownEditor
          content={content}
          editorMode={editorMode}
          onChange={setContent}
          sharedTasks={edition.shared_tasks}
          onCameraBusy={onCameraBusy}
          textZoom={100}
          documentZoom={100}
          collaboration={collab.config ?? undefined}
          userRole={userRole}
          userId={editorUser?.id}
          userNickname={editorUser?.nickname}
          readOnly={Boolean(guest && !collab.synced)}
          suggestionModeActive={suggestionModeActive}
          articleId={articleId}
          onTocUpdate={(t, s) => {
            setToc(t);
            if (s) setSuggestions(s);
          }}
        />

        {showRightSidebar ? (
          <div
            style={{
              right: "24px",
              width: `${Math.min(280, availableWidth)}px`,
              maxWidth: "280px",
              top: "16px",
              bottom: "24px",
            }}
            className="absolute z-30 pointer-events-auto"
          >
            <TableOfContents variant="sidebar" toc={toc} suggestions={suggestions} isEditor={true} />
          </div>
        ) : (
          <TableOfContents variant="floating" toc={toc} suggestions={suggestions} isEditor={true} />
        )}
      </div>

      {showPublish && (
        <PublishModal
          draft={{ title: title || t('common.untitled'), content }}
          edition={edition}
          currentState={accessState}
          currentSlug={slug}
          currentPublication={publication}
          articleId={articleId}
          onApply={handlePublish}
          onClose={() => setShowPublish(false)}
        />
      )}
    </div>
  );
}
