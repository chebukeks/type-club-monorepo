import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, ArrowUpRight, Columns3, Download, FilePenLine, Menu, Plus,
  Terminal, Users, Workflow, X,
} from "lucide-react";
import { articlesApi, canModerate, type ArticleListItem } from "../api";
import { useAuth } from "../context/AuthContext";
import { useInstance } from "../context/InstanceContext";
import { useLanguage } from "../context/LanguageContext";
import { sourceRepositoryUrl } from "../sourceRepository";
import ArticleCard from "../components/ArticleCard";
import CopyButton from "../components/CopyButton";
import DesktopAppPreview from "../components/DesktopAppPreview";
import ThemeSwitcher from "../components/ThemeSwitcher";
import "./Landing.css";

const command = "docker compose -f docker-compose.selfhost.yml up -d --build --wait";
const docs = sourceRepositoryUrl.replace(/\/$/, "") + "/blob/main/";
const sections = [
  ["editor", "showcase.navEditor"], ["team", "showcase.navTeam"],
  ["desktop", "showcase.navApp"], ["server", "showcase.navServer"],
] as const;

const LiveEditorDemo = lazy(() => import("../components/LiveEditorDemo"));

function EditorDemo({ onEdit }: { onEdit: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!container.current || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const placeholder = <div className="lp-window tc-live-demo" aria-busy="true" />;
  return (
    <div id="editor" ref={container}>
      <Suspense fallback={placeholder}>
        {visible ? <LiveEditorDemo onEdit={onEdit} /> : placeholder}
      </Suspense>
    </div>
  );
}

function PublicationDemo() {
  const { t } = useLanguage();
  const [step, setStep] = useState(0);
  return (
    <div className="lp-example">
      <div className="lp-paper">
        <b><FilePenLine size={17}/> {t("showcase.draft")}</b>
        <p>{t("showcase.demoLine")} {step ? t("showcase.advice") : <ins>{t("showcase.advice")}</ins>}</p>
        <b><Users size={17}/> {t("showcase.reader")}</b>
        <p>{t("showcase.demoLine")} {step === 2 && t("showcase.advice")}</p>
      </div>
      <div className="lp-next">
        <span aria-live="polite">{t(step === 0 ? "showcase.editNote" : step === 1 ? "showcase.pending" : "showcase.published")}</span>
        <button type="button" className="lp-action" onClick={() => setStep((step + 1) % 3)}>
          {t(step === 0 ? "showcase.accept" : step === 1 ? "showcase.simulatePublish" : "showcase.reset")}
          <ArrowRight size={16}/>
        </button>
      </div>
    </div>
  );
}

export default function Landing() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const instance = useInstance();
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [menu, setMenu] = useState(false);
  const [dirty, setDirty] = useState(false);
  const start = user ? "/editor" : instance.registration_open ? "/register" : "/login";

  useEffect(() => {
    try {
      localStorage.setItem("typeclub_visited", "true");
    } catch { /* Storage is optional. */ }
    articlesApi.list(1, 4).then(setArticles).catch(() => {});
  }, []);

  useEffect(() => {
    if (!dirty) return;
    function protect(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);

  const download = <Link className="lp-action" to="/download"><Download size={18}/>{t("showcase.downloadApp")}</Link>;
  const write = <Link className="lp-action lp-primary" to={start}>{t("showcase.start")} <ArrowRight size={18}/></Link>;

  return (
    <div className="tc-landing" onClickCapture={e => {
      const link = (e.target as Element).closest("a");
      if (!link || link.getAttribute("href")?.startsWith("#") || link.target === "_blank" || e.ctrlKey || e.metaKey) return;
      if (dirty && !window.confirm(t("showcase.protect"))) e.preventDefault();
    }}>
      <header className="lp-header" onClick={e => {
        // Keep the first visit on / intact. Hash navigation would re-run the returning visitor redirect.
        const href = (e.target as Element).closest("a")?.getAttribute("href");
        if (!href?.startsWith("#") || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const section = document.getElementById(href.slice(1));
        if (!section) return;
        e.preventDefault();
        section.tabIndex = -1;
        section.focus({ preventScroll: true });
        section.scrollIntoView();
      }} onKeyDown={e => {
        if (menu && e.key === "Escape") {
          setMenu(false);
          document.getElementById("lp-toggle")?.focus();
        }
      }}>
        <div className="lp-wrap">
          <a href="#top" className="lp-brand" onClick={() => setMenu(false)}>
            <img src="/icons/icon_48x48.png" alt="" width="34" height="34"/>Type Club
          </a>
          <nav id="lp-nav" className={menu ? "is-open" : ""} onClick={() => setMenu(false)}>
            {sections.map(([id, key]) => <a key={id} href={"#" + id}>{t(key)}</a>)}
            <Link to="/articles">{t("showcase.navRead")}</Link>
          </nav>
          <div className="lp-controls">
            <ThemeSwitcher/>
            <Link to={user ? "/" : "/login"}>{t(user ? "landing.goToHub" : "auth.login")} <ArrowUpRight size={16}/></Link>
            <button type="button" id="lp-toggle" aria-label={t("showcase.navMenu")} aria-controls="lp-nav"
              aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <X/> : <Menu/>}</button>
          </div>
        </div>
      </header>
      <div>
        <section className="lp-hero" id="top">
          <div className="lp-ridge"/>
          <div className="lp-intro">
            <h1>{t("showcase.headlineA")} <em>{t("showcase.headlineB")}</em></h1>
            <p>{t("showcase.intro")}</p>
            <div className="lp-actions">{write}{download}</div>
          </div>
          <EditorDemo onEdit={() => setDirty(true)} />
        </section>

        <div className="lp-wrap">
          <section id="team" className="lp-split">
            <div className="lp-text">
              <strong>{t("showcase.workflow")}</strong>
              <h2>{t("showcase.versionTitle")}</h2>
              <p>{t("showcase.versionBody")}</p>
              <small>{t("showcase.example")} · {t("showcase.demoTitle")}</small>
            </div>
            <PublicationDemo/>
          </section>
          <div className="lp-features">
            {([["roles", Users], ["board", Columns3], ["mcp", Workflow]] as const).map(([key, Icon]) =>
              <div key={key}>
                <Icon size={25}/>
                <h3>{t(`showcase.${key}`)}</h3>
                <p>{t(`showcase.${key}Body`)}</p>
                {key === "mcp" && <a className="lp-link" href={docs + "packages/mcp-server/README.md"} target="_blank" rel="noreferrer">
                  {t("showcase.mcpLink")} <ArrowUpRight size={16}/>
                </a>}
              </div>
            )}
          </div>
          <section className="lp-split" id="desktop">
            <div className="lp-text">
              <strong>{t("showcase.desktopLabel")}</strong>
              <h2>{t("showcase.desktopTitle")}</h2>
              <p>{t("showcase.desktopBody")}</p>
              <p>{t("showcase.desktopFeatures")}</p>
              {download}
              <small>Windows · macOS · Linux</small>
            </div>
            <div className="lp-screen" aria-hidden="true"><DesktopAppPreview/></div>
          </section>
          <section className="lp-split" id="server">
            <div className="lp-text">
              <strong>{t("showcase.navServer")}</strong>
              <h2>{t("showcase.serverTitle")}</h2>
              <p>{t("showcase.serverBody")}</p>
              <a className="lp-link" href={docs + "selfhost/README.md"} target="_blank" rel="noreferrer">
                {t("showcase.guide")} <ArrowUpRight size={18}/>
              </a>
            </div>
            <div className="lp-shell">
              <b><Terminal size={18}/>{t("showcase.terminal")}</b>
              <code>{command}</code>
              <CopyButton label={t("showcase.commandCopy")} read={() => command}/>
              <p>{t("showcase.terminalHint")}</p>
            </div>
          </section>
          {!!articles.length && <section className="lp-feed">
            <h2>{t("landing.recentArticles")}</h2>
            <div className="grid gap-4 md:grid-cols-2">
              {articles.map(article => <ArticleCard key={article.id} article={article} isModerator={canModerate(user)}/>)}
            </div>
            <Link className="lp-link" to="/articles">{t("landing.browseArticles")} <ArrowRight size={17}/></Link>
          </section>}
          <section className="lp-faq">
            <h2>{t("showcase.faq")}</h2>
            {([1,2,3,4,5] as const).map(n =>
              <details key={n}>
                <summary>{t(`showcase.q${n}`)}<Plus size={20}/></summary>
                <p>{t(`showcase.a${n}`)}</p>
              </details>
            )}
          </section>
        </div>
        <section className="lp-end">
          <h2>{t("showcase.finalTitle")}</h2>
          {write}
        </section>
      </div>
      <footer className="lp-wrap">
        <b>Type Club · MIT</b>
        <Link to="/articles">{t("showcase.navRead")}</Link>
        <Link to="/download">{t("showcase.navApp")}</Link>
        <a href={sourceRepositoryUrl} target="_blank" rel="noreferrer">{t("showcase.source")} ↗</a>
      </footer>
    </div>
  );
}
