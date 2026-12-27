import { useState } from "react";
import { Link } from "react-router-dom";
import { Files, Folder, FolderOpen, FolderPlus, FolderInput, Folders, Columns3, Settings2, Pencil, Lightbulb, Trash2, Plus, Search, GripVertical } from "lucide-react";
import type { BoardStage, ProjectMaterialsProps } from "@type-club/editor";
import ArticleCover from "./ArticleCover";
import "./projectMaterials.css";

type Article = ProjectMaterialsProps["articles"][number];
const stages = ["idea", "writing", "review", "ready"] as const;
const viewKey = "tc.project.view";

export default function ProjectMaterials(props: ProjectMaterialsProps) {
  const { t, articles, paths = [], folder = "", navigate, add, createFolder, editFolder, moveCard } = props;
  const [query, search] = useState(props.initialQuery ?? "");
  const [kanban, switchView] = useState(() => {
    try { return sessionStorage.getItem(viewKey) === "board"; } catch { return false; }
  });
  const board = props.board && kanban;
  const [dragging, drag] = useState<Article>();
  const [target, highlight] = useState<BoardStage>();
  const counts = new Map<string, number>();
  for (const article of articles) {
    let path = "";
    for (const part of article.folder.split("/").filter(Boolean)) {
      path = path ? path + "/" + part : part;
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  const folders = ["", ...paths.slice().sort((a, b) => a.localeCompare(b))];
  const filter = query.trim().toLowerCase();
  const matches = articles.filter(a => (!folder || a.folder === folder || a.folder.startsWith(folder + "/")) &&
    [a.title, a.folder, a.nickname].some(value => value.toLowerCase().includes(filter)));

  function card(a: Article) {
    const canEdit = a.my_role === "author" || a.my_role === "co_author";
    const access = a.access_state === "public" ? "public" : a.access_state === "link" ? "link" : "private";
    const movable = !!(board && moveCard && a.board_stage);
    const actions = [
      [Pencil, "myArticles.edit", canEdit && (() => props.open?.(a.id, query)), "edit"],
      [Lightbulb, "myArticles.suggest", !!a.my_role && (() => props.open?.(a.id, query, true)), "suggest"],
      [Settings2, "project.articleSettings", props.edit, "settings"],
      [FolderInput, "project.move", props.move, "move"],
      [Trash2, "project.detach", props.remove, "remove"],
    ] as const;
    return <article key={a.id} className="article-card pm-card" draggable={movable}
      onDragStart={event => {
        if (!movable) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(a.id));
        drag(a);
      }} onDragEnd={() => { drag(undefined); highlight(undefined); }}>
      <ArticleCover src={a.cover_url}/>
      <div className="pm-meta">
        {movable && <GripVertical/>}
        <span>{t(`publish.${access}`)}</span>
        {a.updated_at && <time dateTime={a.updated_at}>{new Date(a.updated_at).toLocaleDateString()}</time>}
      </div>
      <Link draggable={false} className="pm-title article-cover-text" to={"/" + encodeURIComponent(a.nickname) + "/" + encodeURIComponent(a.slug)}>
        {a.title || a.slug}
      </Link>
      <small className="article-cover-text">@{a.nickname}{a.folder && " · " + a.folder}</small>
      <div className="pm-buttons">
        {actions.map(([Icon, key, action, name]) => action && <button key={key} type="button"
          className={"article-cover-control pm-" + name} title={t(key)} aria-label={t(key)} onClick={() => action(a)}>
          <Icon/>
        </button>)}
      </div>
      {movable && <select aria-label={t("project.stage") + " · " + a.title} value={a.board_stage}
        onChange={event => moveCard?.(a, event.target.value as BoardStage)}>
        {stages.map(stage => <option key={stage} value={stage}>{t(`project.${stage}`)}</option>)}
      </select>}
    </article>;
  }

  return <div className="pm-materials">
    <div className="pm-bar">
      {props.board && <div className="pm-switch">
        {([["explorer", Folders], ["board", Columns3]] as const).map(([view, Icon]) =>
          <button key={view} aria-pressed={kanban === (view === "board")} onClick={() => {
            switchView(view === "board");
            try { sessionStorage.setItem(viewKey, view); } catch { /* session storage disabled */ }
          }}><Icon/>{t(`project.${view}`)}</button>)}
      </div>}
      <div className="pm-search"><Search/><input type="search" aria-label={t("project.find")} placeholder={t("project.find")}
        value={query} onChange={event => search(event.target.value)}/></div>
      {createFolder && <button className="tc-soft" title={t("project.newFolder")} aria-label={t("project.newFolder")} onClick={createFolder}><FolderPlus/></button>}
      {add && <button className="tc-primary" onClick={add}><Plus/>{t("project.add")}</button>}
    </div>
    <div className={board ? "pm-board" : "pm-explorer"}>
      <div className="pm-folders">
        <select value={folder} aria-label={t("project.directory")} onChange={e => navigate?.(e.target.value)}>
          {folders.map(path => <option key={path} value={path}>{path || t("project.all")}</option>)}
        </select>
        {folder && editFolder && <button aria-label={t("project.folderSettings")} onClick={() => editFolder(folder)}><Settings2/></button>}
        {!board && folders.map(path => {
          const Icon = !path ? Files : path === folder ? FolderOpen : Folder;
          return <div className="pm-path" key={path} data-current={path === folder}>
            <button onClick={() => navigate?.(path)} title={path} aria-current={path === folder}
              style={{ paddingLeft: 9 + Math.min(5, path.split("/").length - 1) * 12 }}>
              <Icon/><span>{path ? path.split("/").pop() : t("project.all")}</span>
              <small>{path ? counts.get(path) ?? 0 : articles.length}</small>
            </button>
            {path && editFolder && <button title={t("project.folderSettings")} aria-label={t("project.folderSettings") + " · " + path} onClick={() => editFolder(path)}><Settings2/></button>}
          </div>;
        })}
      </div>
      {!matches.length && <p className="pm-empty">{t(filter ? "project.noMatches" : "project.empty")}</p>}
      {board ? <div className="pm-lanes">{stages.map(stage => {
        const cards = matches.filter(a => a.board_stage === stage);
        return <section key={stage} data-stage={stage} data-target={target === stage}
          onDragOver={event => { if (dragging && moveCard) { event.preventDefault(); highlight(stage); } }}
          onDrop={event => {
            if (!dragging || !moveCard) return;
            event.preventDefault();
            moveCard(dragging, stage);
            drag(undefined);
            highlight(undefined);
          }}>
          <div className="pm-heading">{t(`project.${stage}`)}<small>{cards.length}</small></div>
          {cards.map(card)}
        </section>;
      })}</div> : !!matches.length && <div className="pm-grid">{matches.map(card)}</div>}
    </div>
  </div>;
}
