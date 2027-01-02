import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Files, Folder, FolderOpen, FolderPlus, FolderInput, Folders, Columns3, Settings2, Pencil, Lightbulb, Trash2, Plus, Search, GripVertical } from "lucide-react";
import { folderTrail, projectFolders } from "./projectFolders";
import { ProjectBoard, type ProjectMaterialsProps } from "@type-club/editor";
import { useBoardTouch } from "./useBoardTouch";
import ArticleCover from "./ArticleCover";
import "./projectMaterials.css";

type Article = ProjectMaterialsProps["articles"][number];

const viewKey = "tc.project.view";

export default function ProjectMaterials(props: ProjectMaterialsProps) {
  const { t, articles, paths = [], folder = "", navigate, add, createFolder, editFolder } = props;
  const [query, search] = useState(props.initialQuery ?? "");
  const [kanban, switchView] = useState(() => {
    try { return sessionStorage.getItem(viewKey) === "board"; } catch { return false; }
  });
  const board = props.board && kanban;
  const startTouch = useBoardTouch();
  const { counts, children, folders } = useMemo(() => projectFolders(paths, articles), [paths, articles]);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [treeOpen, setTreeOpen] = useState(false);
  const filter = query.trim().toLowerCase();
  const matches = articles.filter(a => !filter ? a.folder === folder :
    (!folder || a.folder === folder || a.folder.startsWith(folder + "/")) &&
    [a.title, a.folder, a.nickname].some(value => value.toLowerCase().includes(filter)));
  const subfolders = filter ? [] : children.get(folder) ?? [];

  function visit(path: string) {
    const next = new Set(collapsed);
    for (const part of folderTrail(path)) next.delete(part.path);
    setCollapsed(next);
    setTreeOpen(false);
    navigate?.(path);
  }

  function branch(path: string): React.ReactNode {
    const nested = children.get(path);
    const expanded = !collapsed.has(path);
    const current = path === folder;
    const inside = !!path && folder.startsWith(path + "/");
    const Icon = !path ? Files : current || inside ? FolderOpen : Folder;
    const label = path.slice(path.lastIndexOf("/") + 1) || t("project.all");
    return <li key={path}>
      <div className="pm-path" data-current={current || (inside && !expanded)}>
        {nested && <button className="pm-toggle" aria-expanded={expanded} aria-label={label} onClick={() => {
          const next = new Set(collapsed);
          if (expanded) next.add(path);
          else next.delete(path);
          setCollapsed(next);
        }}><ChevronRight/></button>}
        <button className="pm-location" onClick={() => visit(path)} title={path || label} aria-current={current}>
          <Icon/><span>{label}</span><small>{counts.get(path) ?? 0}</small>
        </button>
        {path && editFolder && <button className="pm-config" title={t("project.folderSettings")}
          aria-label={t("project.folderSettings") + " · " + path} onClick={() => editFolder(path)}><Settings2/></button>}
      </div>
      {nested && expanded && <ul>{nested.map(branch)}</ul>}
    </li>;
  }

  function card(a: Article, controls?: React.ReactNode, movable = false) {
    const canEdit = a.my_role === "author" || a.my_role === "co_author";
    const access = a.access_state === "public" ? "public" : a.access_state === "link" ? "link" : "private";

    const actions = [
      [Pencil, "myArticles.edit", canEdit && (() => props.open?.(a.id, query)), "edit"],
      [Lightbulb, "myArticles.suggest", !!a.my_role && (() => props.open?.(a.id, query, true)), "suggest"],
      [Settings2, "project.articleSettings", props.edit, "settings"],
      [FolderInput, "project.move", props.move, "move"],
      [Trash2, "project.detach", props.remove, "remove"],
    ] as const;
    return <article key={a.id} className="article-card pm-card"
      onTouchStart={movable && props.moveCard ? e => startTouch(e, a.title || a.slug, stage => {
        if (stage !== a.board_stage) props.moveCard?.(a, stage);
      }) : undefined}>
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
      {controls}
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
    {board ? <ProjectBoard {...props} renderCard={card} query={query} filter={<div className="pm-folders">
      <select value={folder} aria-label={t("project.directory")} onChange={e => visit(e.target.value)}>
        {["", ...folders].map(path => <option key={path} value={path}>{path || t("project.all")}</option>)}
      </select>
      {folder && editFolder && <button aria-label={t("project.folderSettings")} onClick={() => editFolder(folder)}><Settings2/></button>}
    </div>}/> : <div className="pm-explorer">
      <div className="pm-folders" data-open={treeOpen}>
        <button className="pm-tree-switch" aria-expanded={treeOpen} onClick={() => setTreeOpen(!treeOpen)}>
          <Folders/>{t("project.directory")}<ChevronRight/>
        </button>
        <ul className="pm-tree" aria-label={t("project.directory")}>{branch("")}</ul>
      </div>
      <div className="pm-contents">
        {folder && <div className="pm-trail">
          <button onClick={() => visit("")}>{t("project.all")}</button>
          {folderTrail(folder).map(part => <span key={part.path}><ChevronRight/>
            {part.path === folder ? <strong>{part.name}</strong> : <button onClick={() => visit(part.path)}>{part.name}</button>}
          </span>)}
        </div>}
        {!!subfolders.length && <div className="pm-grid pm-directories">
          {subfolders.map(path => <button className="pm-directory" key={path} title={path} onClick={() => visit(path)}>
            <Folder/><strong>{path.slice(path.lastIndexOf("/") + 1)}</strong>
            <small title={t("project.articles")}><Files/>{counts.get(path) ?? 0}</small><ChevronRight/>
          </button>)}
        </div>}
        {!matches.length && !subfolders.length && <p className="pm-empty">{t(filter ? "project.noMatches" : "project.empty")}</p>}
        {!!matches.length && <div className="pm-grid">{matches.map(a => card(a))}</div>}
      </div>
    </div>}
  </div>;
}
