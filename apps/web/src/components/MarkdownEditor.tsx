import { editMarkdown, openInsertMenu } from "@type-club/editor"
import { scrollBehavior } from "../motion";
import { showNotice } from "@type-club/editor";
import { createEmptyTable, listAndQuoteActions, ContextPopup, clearInlineAction, createSuggestionId } from '@type-club/editor'
import { useState, useRef, useMemo, useEffect, useLayoutEffect } from "react";
import { MessageCircleMore, Copy, Link2, HardDriveDownload, CloudUpload, Trash2, X, RefreshCw } from "lucide-react";
import { ChangeImageSourceModal } from "./ChangeImageSourceModal";
import { toggleMark } from "prosemirror-commands";
import { TextSelection, NodeSelection, Selection } from "prosemirror-state";
import {
  deleteTable,
  addRowBefore,
  addRowAfter,
  addColumnBefore,
  addColumnAfter,
  deleteRow,
  deleteColumn,
} from "prosemirror-tables";
import type { EditorView } from "prosemirror-view";

import { EditorCore, schema, tableEditPluginKey, universalExitCommand, insertImageNode, PASTE_IMAGE_FILES_EVENT } from "@type-club/editor";
import type { EditorMode, CollaborationConfig, TocItem, SuggestionItem, PasteImageFilesDetail } from "@type-club/editor";
import { api } from '../api'
import { useLanguage } from "../context/LanguageContext";
import AddNoteModal from "./AddNoteModal";
import MobileToolbar from "./MobileToolbar";

export type { EditorMode } from "@type-club/editor";

const CODE_LANGUAGES = [
  "javascript", "typescript", "python", "bash", "html", "css", "json", "mermaid", "sql",
  "rust", "go", "java", "cpp", "c", "ruby", "php", "yaml", "xml", "diff",
  "markdown", "dockerfile", "graphql"
];

interface MarkdownEditorProps {
  content: string;
  editorMode: EditorMode;
  onChange: (content: string) => void;
  onCameraBusy?: (busy: boolean) => void;
  textZoom?: number;
  documentZoom?: number;
  readOnly?: boolean;
  articleUrl?: string;
  interactiveTasks?: boolean;
  sharedTasks?: Record<string, boolean> | null;
  taskProgressKey?: string;
  onSaveTask?: (id: string, checked: boolean) => Promise<void>;
  collaboration?: CollaborationConfig;
  userRole?: "author" | "co_author" | "editor" | null;
  userId?: number;
  userNickname?: string;
  suggestionModeActive?: boolean;
  onTocUpdate?: (toc: TocItem[], suggestions?: SuggestionItem[]) => void;
  articleId?: number | null;
}

export function MarkdownEditor({
  content,
  editorMode,
  onChange,
  onCameraBusy,
  textZoom = 100,
  documentZoom = 100,
  readOnly = false,
  articleUrl,
  interactiveTasks,
  sharedTasks,
  taskProgressKey,
  onSaveTask,
  collaboration,
  userRole,
  userId,
  userNickname,
  suggestionModeActive,
  onTocUpdate,
  articleId,
}: MarkdownEditorProps) {
  const { t } = useLanguage();
  function uploadError(error: unknown) {
    const message = error instanceof Error ? error.message : ""
    switch (message) {
      case "image_limit": return t("instance.imageLimitError")
      case "article_limit": return t("instance.articleLimitError")
      case "user_limit": return t("instance.userLimitError")
      case "server_limit": return t("instance.serverLimitError")
      default: return t("image.contextMenu.uploadFailed") + (message ? " · " + message : "")
    }
  }
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [ctxSubmenu, setCtxSubmenu] = useState<"table" | "code" | "lists" | null>(null);
  const [ctxTable, setCtxTable] = useState<number | null>(null);
  const [tableCols, setTableCols] = useState(3);
  const [tableRows, setTableRows] = useState(3);
  const [codeLang, setCodeLang] = useState("");
  const [showLangDropdown, setShowLangDropdown] = useState(false);
  const [showAddNoteModal, setShowAddNoteModal] = useState(false);
  const [codeLangPicker, setCodeLangPicker] = useState<{
    pos: number;
    currentLang: string;
    anchor: HTMLButtonElement;
  } | null>(null);
  
  const [showTableSheet, setShowTableSheet] = useState(false);
  const [editorView, setEditorView] = useState<EditorView | null>(null);

  const [changeImageSrcTarget, setChangeImageSrcTarget] = useState<{ pos: number; src: string } | null>(null);
  const [imageContextMenu, setImageContextMenu] = useState<{
    visible: boolean;
    x: number;
    y: number;
    src: string;
    alt: string;
    title: string;
    pos: number;
  } | null>(null);

  const viewRef = useRef<EditorView | null>(null);
  useEffect(() => {
    if (!articleId) return;
    const handler = async (event: Event) => {
      if (!viewRef.current?.dom.contains(event.target as Node)) return;
      const { href } = (event as CustomEvent<{href: string}>).detail;
      const hash = href.includes('#') ? href.slice(href.indexOf('#')) : '';
      try {
        const result = await api.get<{ path: string }>('/articles/' + articleId + '/relative?working=' +
          (!readOnly) + '&href=' + encodeURIComponent(href));
        const url = new URL(result.path + hash, window.location.origin);
        if (url.origin === window.location.origin) window.location.assign(url.href);
      } catch { showNotice(t, t('projectSync.linkError')); }
    };
    const anchor = () => {
      if (!window.location.hash) return;
      const root = viewRef.current?.dom
      if (!root) return
      try {
        const id = CSS.escape(decodeURIComponent(window.location.hash.slice(1)))
        const target = root.querySelector('#' + id) ?? root.querySelector('[data-heading-slug="' + id + '"]')
        target?.scrollIntoView({ block: 'start' })
      } catch { /* Ignore malformed fragments. */ }
    };
    window.addEventListener('editor-open-relative-link', handler);
    window.addEventListener('editor-mode-ready', anchor);
    window.addEventListener('hashchange', anchor);
    return () => {
      window.removeEventListener('editor-open-relative-link', handler);
      window.removeEventListener('editor-mode-ready', anchor);
      window.removeEventListener('hashchange', anchor);
    };
  }, [articleId, readOnly, t]);

  const isSuggestionActive = userRole === "editor" || (suggestionModeActive ?? false);

  useEffect(() => {
    const handleCodeBlockLang = (e: Event) => {
      if (readOnly || editorMode !== "seamless" || isSuggestionActive) return;
      const { pos, currentLang, anchor } = (e as CustomEvent).detail;
      setCodeLangPicker(previous => previous?.anchor === anchor ? null : { pos, currentLang, anchor });
    };
    window.addEventListener("editor-change-code-block-lang", handleCodeBlockLang);

    const handleImageContextMenu = (e: Event) => {
      if (readOnly || editorMode !== "seamless") return;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      const event = e as CustomEvent<{
        pos: number;
        src: string;
        alt: string;
        title: string;
        clientX: number;
        clientY: number;
      }>;
      setImageContextMenu({
        visible: true,
        x: event.detail.clientX,
        y: event.detail.clientY,
        src: event.detail.src,
        alt: event.detail.alt,
        title: event.detail.title,
        pos: event.detail.pos,
      });
    };
    window.addEventListener("editor-image-context-menu", handleImageContextMenu);

    const closeImageMenu = () => setImageContextMenu(null);
    window.addEventListener("click", closeImageMenu);

    return () => {
      window.removeEventListener("editor-change-code-block-lang", handleCodeBlockLang);
      window.removeEventListener("editor-image-context-menu", handleImageContextMenu);
      window.removeEventListener("click", closeImageMenu);
    };
  }, [readOnly, editorMode, isSuggestionActive]);

  const handleSelectCodeLang = (newLang: string) => {
    if (viewRef.current && codeLangPicker) {
      const tr = viewRef.current.state.tr;
      const node = viewRef.current.state.doc.nodeAt(codeLangPicker.pos);
      if (node && (node.type.name === "code_block" || node.type.name === "fence")) {
        tr.setNodeMarkup(codeLangPicker.pos, null, {
          ...node.attrs,
          params: newLang === "plaintext" ? "" : newLang,
        });
        viewRef.current.dispatch(tr);
        viewRef.current.focus();
      }
    }
    setCodeLangPicker(null);
  };

  useEffect(() => {
    const handleOpenModal = () => setShowAddNoteModal(true);
    window.addEventListener("editor-open-add-note-modal", handleOpenModal);
    return () => window.removeEventListener("editor-open-add-note-modal", handleOpenModal);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const { pos } = (e as CustomEvent<{ pos: number }>).detail;
      if (!viewRef.current || viewRef.current.isDestroyed) return;
      try {
        let domNode: Node | null = null;
        try { domNode = viewRef.current.nodeDOM(pos); } catch {}
        if (!domNode) {
          try { domNode = viewRef.current.domAtPos(pos).node; } catch {}
        }
        let el = domNode instanceof Element ? domNode : domNode?.parentElement;
        const target = el?.closest("h1, h2, h3, h4, h5, h6, [data-heading-slug], .suggestion-note-node") as HTMLElement | null;
        if (target) el = target;
        if (el) {
          el.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        }
      } catch (err) {
        console.error("Scroll to TOC position failed:", err);
      }
    };
    window.addEventListener("editor-scroll-to", handler);
    return () => window.removeEventListener("editor-scroll-to", handler);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const { pos } = (e as CustomEvent<{ pos: number; toPos: number; item: SuggestionItem }>).detail;
      if (!viewRef.current || viewRef.current.isDestroyed) return;
      try {
        const view = viewRef.current;
        if (!readOnly) view.focus();

        const maxPos = view.state.doc.content.size;
        const validPos = Math.min(Math.max(0, pos), maxPos);

        const $pos = view.state.doc.resolve(validPos);
        let sel: Selection;
        if ($pos.nodeAfter && $pos.nodeAfter.isInline) {
          sel = TextSelection.create(view.state.doc, validPos);
        } else if ($pos.nodeAfter && !$pos.nodeAfter.isInline) {
          sel = NodeSelection.create(view.state.doc, validPos);
        } else {
          sel = TextSelection.create(view.state.doc, validPos);
        }
        if (!readOnly) {
          view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
        }

        let domNode: Node | null = null;
        try { domNode = view.nodeDOM(validPos); } catch {}
        if (!domNode) {
          try { domNode = view.domAtPos(validPos).node; } catch {}
        }
        let el = domNode instanceof Element ? domNode : domNode?.parentElement;
        const target = el?.closest("h1, h2, h3, h4, h5, h6, [data-heading-slug], .suggestion-note-node") as HTMLElement | null;
        if (target) el = target;
        if (el) {
          el.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        }
      } catch (err) {
        console.error("Scroll to suggestion failed:", err);
      }
    };
    window.addEventListener("editor-scroll-to-suggestion", handler);
    return () => window.removeEventListener("editor-scroll-to-suggestion", handler);
  }, [readOnly]);

  const handleAddNoteSubmit = (noteText: string) => {
    const view = viewRef.current;
    if (!view || !noteText.trim()) return;
    const { from } = view.state.selection;
    const noteNode = view.state.schema.nodes.suggestion_note.create({
      noteId: createSuggestionId(),
      sugAuthorId: userId ?? 0,
      sugAuthorName: userNickname || t('editor.advisor'),
      sugColor: "#f59e0b",
      noteText: noteText.trim(),
      sugCreatedAt: new Date().toISOString(),
    });
    const tr = view.state.tr.insert(from, noteNode);
    tr.setMeta("suggestionAction", true);
    view.dispatch(tr);
    view.focus();
  };

  const closeCtxMenu = () => {
    setCtxMenu(null);
    setCtxSubmenu(null);
    setCtxTable(null);
  };

  const handleCopyImage = async (src: string) => {
    try {
      let blob: Blob
      if (src.startsWith('data:')) {
        const comma = src.indexOf(',')
        const header = src.slice(0, comma)
        const base64 = src.slice(comma + 1)
        const mime = header.match(/data:([^;]+)/)?.[1] || 'image/png'
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        blob = new Blob([bytes], { type: mime })
      } else {
        let resolvedSrc = src;
      if (resolvedSrc.startsWith('/uploads/')) {
        const baseUrl = window.location.origin;
        resolvedSrc = `${baseUrl}${resolvedSrc}`;
      }
      const res = await fetch(resolvedSrc)
        blob = await res.blob()
      }
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
    } catch (e) {
      console.error('Failed to copy image', e)
    }
  }

  const handleEmbedImage = async (src: string, pos: number) => {
    try {
      let resolvedSrc = src;
      if (resolvedSrc.startsWith('/uploads/')) {
        const baseUrl = window.location.origin;
        resolvedSrc = `${baseUrl}${resolvedSrc}`;
      }
      const res = await fetch(resolvedSrc)
      const blob = await res.blob()
      const reader = new FileReader()
      reader.onloadend = () => {
        const dataUri = reader.result as string
        const view = viewRef.current
        if (view) {
          const node = view.state.doc.nodeAt(pos)
          if (node) {
            const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: dataUri })
            view.dispatch(tr)
          }
        }
      }
      reader.readAsDataURL(blob)
    } catch (e) {
      console.error('Failed to embed image', e)
    }
  }

  const handleUploadImage = async (src: string, pos: number) => {
    if (!articleId) {
      showNotice(t, t('image.contextMenu.onlineArticleOnly') || 'Not an online article')
      return
    }
    if (!userId || userId < 0) {
      showNotice(t, t('image.contextMenu.notLoggedIn') || 'Not logged in')
      return
    }
    try {
      const { articlesApi } = await import('../api')
      let response: { url: string } | null = null
      if (src.startsWith('data:')) {
        const comma = src.indexOf(',')
        const header = src.slice(0, comma)
        const base64 = src.slice(comma + 1)
        const mime = header.match(/data:([^;]+)/)?.[1] || 'image/png'
        const ext = mime.split('/')[1] || 'png'
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const file = new File([bytes], `image-${Date.now()}.${ext}`, { type: mime })
        response = await articlesApi.uploadImage(articleId, file)
      } else {
        let resolvedSrc = src;
        if (resolvedSrc.startsWith('/uploads/')) {
          const baseUrl = window.location.origin;
          resolvedSrc = `${baseUrl}${resolvedSrc}`;
        }
        try {
          const res = await fetch(resolvedSrc)
          if (!res.ok) throw new Error(`HTTP error ${res.status}`)
          const blob = await res.blob()
          const ext = blob.type.split('/')[1] || 'png'
          const file = new File([blob], `image-${Date.now()}.${ext}`, { type: blob.type })
          response = await articlesApi.uploadImage(articleId, file)
        } catch (fetchErr) {
          console.warn('Client fetch failed (likely CORS), falling back to backend download:', fetchErr)
          response = await articlesApi.uploadImageFromUrl(articleId, resolvedSrc)
        }
      }
      const view = viewRef.current
      if (view && response?.url) {
        const node = view.state.doc.nodeAt(pos)
        if (node) {
        const fullUrl = response.url.startsWith('/')
          ? `${window.location.origin.replace(/\/$/, '')}${response.url}`
          : response.url;
        const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: fullUrl })
          view.dispatch(tr)
        }
      }
    } catch (e) {
      console.error('Failed to upload image', e)
      showNotice(t, uploadError(e))
    }
  }

  const handleDeleteImage = (pos: number) => {
    const view = viewRef.current;
    if (!view) return;
    const node = view.state.doc.nodeAt(pos);
    if (node) {
      view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
      view.focus();
    }
    setImageContextMenu(null);
  };

  const handleChangeImageSource = (newSrc: string) => {
    if (!changeImageSrcTarget || !viewRef.current) return;
    const view = viewRef.current;
    const node = view.state.doc.nodeAt(changeImageSrcTarget.pos);
    if (node) {
      const tr = view.state.tr.setNodeMarkup(changeImageSrcTarget.pos, undefined, {
        ...node.attrs,
        src: newSrc,
      });
      view.dispatch(tr);
      view.focus();
    }
    setChangeImageSrcTarget(null);
  };

  const handleInsertImageFile = async (fileOrUrl: File | string, alt: string | null = null) => {
    const view = viewRef.current;
    if (!view) return;

    if (typeof fileOrUrl === "string") {
      insertImageNode(view, fileOrUrl, alt);
      return;
    }

    const file = fileOrUrl;

    // Онлайн-статья: сначала загружаем файл на сервер и вставляем только URL.
    // base64 в Yjs-документе превышает лимит сообщения коллаб-сервера (1 МБ),
    // сокет рвётся, а изображение не синхронизируется.
    if (articleId && userId && userId > 0) {
      try {
        const { articlesApi } = await import("../api");
        const response = await articlesApi.uploadImage(articleId, file);
        const fullUrl = response.url.startsWith("/")
          ? `${window.location.origin.replace(/\/$/, "")}${response.url}`
          : response.url;
        const currentView = viewRef.current;
        if (currentView) insertImageNode(currentView, fullUrl, alt);
      } catch (err: unknown) {
        console.error("Image upload failed", err);
        showNotice(t, uploadError(err));
      }
      return;
    }

    // Локальный документ без коллаборации: встраиваем как data: URI
    const dataUri = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const currentView = viewRef.current;
    if (currentView) insertImageNode(currentView, dataUri, alt);
  };

  const handleInsertImageFileRef = useRef(handleInsertImageFile);
  handleInsertImageFileRef.current = handleInsertImageFile;

  // Картинки-файлы из буфера обмена (Ctrl+V): событие диспатчит pastePlugin
  useEffect(() => {
    const onPasteImageFiles = (e: Event) => {
      const detail = (e as CustomEvent<PasteImageFilesDetail>).detail;
      if (!detail) return;
      void (async () => {
        for (const [index, file] of detail.files.entries()) {
          await handleInsertImageFileRef.current(file, detail.altTexts?.[index]);
        }
      })();
    };
    window.addEventListener(PASTE_IMAGE_FILES_EVENT, onPasteImageFiles);
    return () => window.removeEventListener(PASTE_IMAGE_FILES_EVENT, onPasteImageFiles);
  }, []);

  const ctxMenuStyle = useMemo((): React.CSSProperties | null => {
    if (!ctxMenu) return null;
    return {
      top: ctxMenu.y,
      left: ctxMenu.x,
      minWidth: ctxSubmenu === "table" ? "260px" : ctxSubmenu === "code" ? "250px" : "230px",
    };
  }, [ctxMenu, ctxSubmenu, ctxTable]);

  const handleContextMenu = (e: React.MouseEvent) => {
    // If touch pointer or touch device, DO NOT suppress native selection!
    const isTouch =
      (e.nativeEvent as any).pointerType === 'touch' ||
      ('ontouchstart' in window && !window.matchMedia('(pointer: fine)').matches);

    if (isTouch) {
      return;
    }

    const view = viewRef.current;
    if (editorMode !== "seamless") return;
    const target = e.target as HTMLElement;
    if (target && target.closest('.image-block, .media-container, img')) {
      return;
    }
    e.preventDefault();
    setCtxTable(null);
    setCtxSubmenu(null);
    setTableCols(3);
    setTableRows(3);
    setCodeLang("");

    if (view) {
      try {
        const clickPos = view.posAtDOM(e.target as Node, 0);
        const $click = view.state.doc.resolve(clickPos);
        for (let d = $click.depth; d > 0; d--) {
          if ($click.node(d).type.name === "table") {
            setCtxTable($click.before(d));
            setCtxMenu({ x: e.clientX, y: e.clientY });
            return;
          }
        }
      } catch {
        // click outside editor content
      }
    }

    setCtxMenu({ x: e.clientX, y: e.clientY });
  };

  const handleTableCopy = () => {
    const view = viewRef.current;
    if (!view || ctxTable === null) return;
    const tr = view.state.tr.setSelection(NodeSelection.create(view.state.doc, ctxTable));
    view.dispatch(tr);
    view.dom.focus();
    document.execCommand("copy");
    closeCtxMenu();
  };

  const handleTableCut = () => {
    const view = viewRef.current;
    if (!view || ctxTable === null) return;
    const tr = view.state.tr.setSelection(NodeSelection.create(view.state.doc, ctxTable));
    view.dispatch(tr);
    view.dom.focus();
    document.execCommand("copy");
    deleteTable(view.state, view.dispatch);
    view.focus();
    closeCtxMenu();
  };

  const handleTableEdit = () => {
    const view = viewRef.current;
    if (!view || ctxTable === null) return;
    view.dispatch(view.state.tr.setMeta(tableEditPluginKey, ctxTable));
    view.focus();
    closeCtxMenu();
  };

  const handleTableDelete = () => {
    const view = viewRef.current;
    if (!view || ctxTable === null) return;
    const { state, dispatch } = view;
    const tr = state.tr.setSelection(NodeSelection.create(state.doc, ctxTable));
    dispatch(tr);
    deleteTable(view.state, dispatch);
    closeCtxMenu();
  };

  const handleClipboard = async (action: "copy" | "cut" | "paste") => {
    const view = viewRef.current;
    closeCtxMenu();
    if (!view) return;
    view.focus();
    if (action === "copy") {
      document.execCommand("copy");
    } else if (action === "cut") {
      document.execCommand("cut");
    } else if (action === "paste") {
      document.execCommand("paste");
    }
  };

  const applyFormat = (command: string) => {
    const view = viewRef.current;
    closeCtxMenu();
    if (!view) return;
    view.focus();
    const markType = (schema.marks as any)[command];
    if (markType) {
      toggleMark(markType)(view.state, view.dispatch);
    }
  };

  const insertBlockNode = (node: import("prosemirror-model").Node) => {
    const view = viewRef.current;
    closeCtxMenu();
    if (!view) return;
    view.focus();
    const { state, dispatch } = view;
    const { $from } = state.selection;

    let targetDepth = $from.depth;
    while (targetDepth > 1 && $from.node(targetDepth).type.name !== "table") {
      targetDepth--;
    }
    const targetNode = $from.node(targetDepth);
    const isEmptyParagraph =
      targetNode.type.name === "paragraph" && targetNode.content.size === 0;

    const replaceParagraph = isEmptyParagraph && targetDepth > 0;
    const pos = replaceParagraph
      ? $from.before(targetDepth)
      : targetDepth > 0 ? $from.after(targetDepth) : $from.pos;
    const tr = replaceParagraph
      ? state.tr.replaceWith(pos, pos + targetNode.nodeSize, node)
      : state.tr.insert(pos, node);
    if (node.type === schema.nodes.math_block && tr.doc.nodeAt(pos)?.type === node.type) {
      tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    }
    if ((node.type === schema.nodes.table || node.type === schema.nodes.code_block) &&
        tr.doc.nodeAt(pos)?.type === node.type) {
      tr.setSelection(Selection.near(tr.doc.resolve(pos + 1)));
    }
    dispatch(tr.scrollIntoView());
  };

  const insertTable = () => {
    insertBlockNode(createEmptyTable(tableRows, tableCols));
  };

  const insertCodeBlock = (lang = codeLang) => {
    const codeBlock = schema.nodes.code_block.create({ params: lang });
    insertBlockNode(codeBlock);
  };

  const insertMathBlock = () => {
    const mathBlock = schema.nodes.math_block.create();
    insertBlockNode(mathBlock);
  };

  const formatItems = [
    { label: t('md.sup'), hotkey: 'Ctrl+Shift+/', command: 'sup' },
    { label: t('md.sub'), hotkey: 'Ctrl+Shift+,', command: 'sub' },
    { label: t('editor.format.bold'), hotkey: "Ctrl+B", command: "strong" },
    { label: t('editor.format.italic'), hotkey: "Ctrl+I", command: "em" },
    { label: t('editor.format.code'), hotkey: "Ctrl+E", command: "code" },
    { label: t('editor.format.strikethrough'), hotkey: "Ctrl+Shift+X", command: "s" },
    { label: t('editor.format.highlight'), hotkey: "Ctrl+Shift+H", command: "highlight" },
    { label: t('editor.format.spoiler'), hotkey: "Ctrl+Shift+S", command: "spoiler" },
  ];

  const btnClass = "flex items-center justify-between w-full hover:bg-gray-100 dark:hover:bg-gray-800 text-left text-xs text-gray-800 dark:text-gray-200 transition-colors";
  const sepClass = "border-t border-gray-200 dark:border-gray-700 my-1 mx-1.5 opacity-80";

  const numInput = (label: string, value: number, setValue: (v: number) => void, min = 1, max = 10) => (
    <div className="flex items-center gap-2" style={{ padding: '6px 12px' }}>
      <span className="text-xs text-gray-500 dark:text-gray-400 w-16">{label}</span>
      <button
        className="w-5 h-5 flex items-center justify-center rounded text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-30 text-xs"
        disabled={value <= min}
        onClick={() => setValue(value - 1)}
      >−</button>
      <span className="w-8 text-center text-xs text-gray-700 dark:text-gray-300">{value}</span>
      <button
        className="w-5 h-5 flex items-center justify-center rounded text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-30 text-xs"
        disabled={value >= max}
        onClick={() => setValue(value + 1)}
      >+</button>
    </div>
  );

  const tablePreview = useMemo(() => {
    const rows: JSX.Element[] = [];
    for (let r = 0; r < tableRows; r++) {
      const cells: JSX.Element[] = [];
      for (let c = 0; c < tableCols; c++) {
        cells.push(
          <td key={c} className={`border border-gray-300 dark:border-gray-600 px-2 py-0.5 text-[11px] ${r === 0 ? "font-semibold bg-gray-100 dark:bg-gray-800" : ""}`}>
            &nbsp;
          </td>
        );
      }
      rows.push(<tr key={r}>{cells}</tr>);
    }
    return rows;
  }, [tableCols, tableRows]);

  const languagesList = useMemo(() => [
    { label: t('editor.noLanguage'), value: "" },
    ...CODE_LANGUAGES.map((lang) => ({
      label: lang.charAt(0).toUpperCase() + lang.slice(1),
      value: lang,
    }))
  ], [t]);

  // Resolve the target before the popup covers the click coordinates.
  const clearFormat = useMemo(() => clearInlineAction(editorView, ctxMenu), [editorView, ctxMenu])
  const clearItem = !isSuggestionActive && clearFormat && (
    <button className={btnClass} style={{ padding: '6px 12px' }} onPointerDown={event => event.preventDefault()}
      onClick={() => { clearFormat(); closeCtxMenu() }}>
      <span>{t('editor.menu.clearInline')}</span>
    </button>
  )

  return (
    <div
      className="flex-1 flex flex-col overflow-auto bg-[var(--bg-base)]"
      onContextMenu={handleContextMenu}
      onClick={() => closeCtxMenu()}
    >
      <EditorCore
        className="scroll-pt-[var(--article-anchor-offset)] [--heading-scroll-margin:0px]"
        content={content}
        editorMode={editorMode}
        nativeTextAssistance={navigator.maxTouchPoints > 0}
        onChange={onChange}
        textZoom={textZoom}
        documentZoom={documentZoom}
        readOnly={readOnly}
        articleUrl={articleUrl}
        interactiveTasks={interactiveTasks}
        sharedTasks={sharedTasks}
        taskProgressKey={taskProgressKey}
        onSaveTask={onSaveTask}
        collaboration={collaboration}
        userRole={userRole}
        userId={userId}
        userNickname={userNickname}
        suggestionModeActive={suggestionModeActive}
        onTocUpdate={onTocUpdate}
        onEditorView={(v) => {
          viewRef.current = v;
          setEditorView(v);
        }}
      />

      {!readOnly && editorMode === "seamless" && (
        <MobileToolbar
          view={editorView || viewRef.current}
          onOpenTableSheet={() => setShowTableSheet(true)}
          onInsertTable={() => insertBlockNode(createEmptyTable(3, 3))}
          onInsertCodeBlock={() => insertCodeBlock()}
          onInsertMathBlock={insertMathBlock}
          onInsertImageFile={handleInsertImageFile}
          onCameraBusy={onCameraBusy}
        />
      )}

      {showTableSheet && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setShowTableSheet(false)}
        >
          <div
            className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 animate-in slide-in-from-bottom-3 rounded-t-2xl p-4 shadow-2xl flex flex-col gap-3 max-h-[80vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-2">
              <span className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                {t('toolbar.tableActions')}
              </span>
              <button
                onClick={() => setShowTableSheet(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs font-medium">
              <button
                className="p-2.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 flex items-center gap-2 transition-colors text-left"
                onClick={() => {
                  if (viewRef.current) addRowBefore(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>➕ {t('toolbar.addRowBefore')}</span>
              </button>

              <button
                className="p-2.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 flex items-center gap-2 transition-colors text-left"
                onClick={() => {
                  if (viewRef.current) addRowAfter(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>➕ {t('toolbar.addRowAfter')}</span>
              </button>

              <button
                className="p-2.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 flex items-center gap-2 transition-colors text-left"
                onClick={() => {
                  if (viewRef.current) addColumnBefore(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>➕ {t('toolbar.addColumnBefore')}</span>
              </button>

              <button
                className="p-2.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 flex items-center gap-2 transition-colors text-left"
                onClick={() => {
                  if (viewRef.current) addColumnAfter(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>➕ {t('toolbar.addColumnAfter')}</span>
              </button>

              <button
                className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/60 flex items-center gap-2 transition-colors text-left"
                onClick={() => {
                  if (viewRef.current) deleteRow(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>🗑️ {t('toolbar.deleteRow')}</span>
              </button>

              <button
                className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/60 flex items-center gap-2 transition-colors text-left"
                onClick={() => {
                  if (viewRef.current) deleteColumn(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>🗑️ {t('toolbar.deleteColumn')}</span>
              </button>
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
              <button
                className="w-full p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-100 font-medium text-xs flex items-center justify-center gap-1.5 transition-colors"
                onClick={() => {
                  if (viewRef.current) universalExitCommand(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>↵ {t('toolbar.exitTooltip')}</span>
              </button>

              <button
                className="w-full p-2.5 rounded-lg bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 hover:bg-red-200 font-medium text-xs flex items-center justify-center gap-1.5 transition-colors"
                onClick={() => {
                  if (viewRef.current) deleteTable(viewRef.current.state, viewRef.current.dispatch);
                  setShowTableSheet(false);
                }}
              >
                <span>🗑️ {t('toolbar.deleteTable')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {ctxMenu && ctxTable !== null && (
        <ContextPopup
          className="fixed bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 animate-in zoom-in-95 rounded-lg shadow-xl z-50 py-1 flex flex-col text-xs"
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          {clearItem}
          <button className={btnClass} style={{ padding: '6px 12px' }} onClick={handleTableCopy}>
            <span>{t('editor.table.copy')}</span>
          </button>
          {!isSuggestionActive && (
            <>
              <button className={btnClass} style={{ padding: '6px 12px' }} onPointerDown={e => e.preventDefault()}
                onClick={() => { closeCtxMenu(); if (viewRef.current) editMarkdown(viewRef.current, ctxMenu) }}>{t('md.edit')}</button>
              <button className={btnClass} style={{ padding: '6px 12px' }} onClick={handleTableCut}>
                <span>{t('editor.table.cut')}</span>
              </button>
              <button className={btnClass} style={{ padding: '6px 12px' }} onClick={handleTableEdit}>
                <span>{t('editor.table.edit')}</span>
              </button>
              <button className={btnClass} style={{ padding: '6px 12px' }} onClick={handleTableDelete}>
                <span>{t('editor.table.delete')}</span>
              </button>
            </>
          )}
        </ContextPopup>
      )}

      {ctxMenu && !ctxSubmenu && ctxTable === null && (
        <ContextPopup
          className="fixed bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 animate-in zoom-in-95 rounded-lg shadow-xl z-50 py-1 flex flex-col text-xs"
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          {clearItem}
          <button className={btnClass} style={{ padding: '6px 12px' }} onClick={() => handleClipboard("copy")}>
            <span>{t('editor.menu.copy')}</span>
            <span className="text-[10px] text-gray-400">Ctrl+C</span>
          </button>
          <button className={btnClass} style={{ padding: '6px 12px' }} onClick={() => handleClipboard("cut")}>
            <span>{t('editor.menu.cut')}</span>
            <span className="text-[10px] text-gray-400">Ctrl+X</span>
          </button>
          <button className={btnClass} style={{ padding: '6px 12px' }} onClick={() => handleClipboard("paste")}>
            <span>{t('editor.menu.paste')}</span>
            <span className="text-[10px] text-gray-400">Ctrl+V</span>
          </button>
          {!isSuggestionActive && (
            <>
              <div className={sepClass} />
              <button className={btnClass} style={{ padding: '6px 12px' }} onPointerDown={e => e.preventDefault()}
                onClick={() => { closeCtxMenu(); openInsertMenu(viewRef.current) }}>{t('md.insert')}</button>
              <button className={btnClass} style={{ padding: '6px 12px' }} onPointerDown={e => e.preventDefault()}
                onClick={() => { closeCtxMenu(); if (viewRef.current) editMarkdown(viewRef.current, ctxMenu) }}>{t('md.edit')}</button>
              {formatItems.map((item) => (
                <button
                  key={item.command}
                  className={btnClass}
                  style={{ padding: '6px 12px' }}
                  onClick={() => applyFormat(item.command)}
                >
                  <span>{item.label}</span>
                  <span className="text-[10px] text-gray-400">{item.hotkey}</span>
                </button>
              ))}
              <div className={sepClass} />
              <button className={btnClass} style={{ padding: '6px 12px' }} onPointerDown={(e) => e.preventDefault()} onClick={() => setCtxSubmenu("lists")}>
                <span>{t('editor.menu.listsAndQuotes')}</span>
                <span className="text-[10px] text-gray-400">▸</span>
              </button>
              <button className={btnClass} style={{ padding: '6px 12px' }} onClick={() => setCtxSubmenu("table")}>
                <span>{t('editor.menu.createTable')}</span>
                <span className="text-[10px] text-gray-400">▸</span>
              </button>
              <button className={btnClass} style={{ padding: '6px 12px' }} onClick={() => setCtxSubmenu("code")}>
                <span>{t('editor.menu.createCodeBlock')}</span>
                <span className="text-[10px] text-gray-400">▸</span>
              </button>
              <button className={btnClass} style={{ padding: '6px 12px' }} onPointerDown={(event) => event.preventDefault()} onClick={insertMathBlock}>
                <span>{t('editor.menu.createMathBlock')}</span>
              </button>
            </>
          )}
          {(userRole === "editor" || isSuggestionActive) && (
            <>
              <div className={sepClass} />
              <button
                className={btnClass}
                style={{ padding: '6px 12px' }}
                onClick={() => {
                  closeCtxMenu();
                  setShowAddNoteModal(true);
                }}
              >
                <div className="flex items-center gap-1.5">
                  <MessageCircleMore size={14} className="text-amber-500 shrink-0" />
                  <span>{t('editor.menu.createNote')}</span>
                </div>
                <span className="text-[10px] text-gray-400">Ctrl+Q</span>
              </button>
            </>
          )}
        </ContextPopup>
      )}

      {ctxMenu && ctxSubmenu === "lists" && (
        <ContextPopup
          className="fixed bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 animate-in zoom-in-95 rounded-lg shadow-xl z-50 py-1 flex flex-col text-xs"
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          <button className={btnClass} style={{ padding: '6px 12px' }} onPointerDown={(e) => e.preventDefault()} onClick={() => setCtxSubmenu(null)}>
            <span>{t('common.back')}</span>
          </button>
          <div className={sepClass} />
          {listAndQuoteActions.map(({ label, command }) => (
            <button
              key={label}
              type="button"
              className={btnClass}
              style={{ padding: '6px 12px' }}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                closeCtxMenu();
                if (!editorView) return;
                command(editorView.state, editorView.dispatch);
                editorView.focus();
              }}
            >
              {t(label)}
            </button>
          ))}
        </ContextPopup>
      )}

      {ctxMenu && ctxSubmenu === "table" && (
        <ContextPopup
          className="fixed bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 animate-in zoom-in-95 rounded-lg shadow-xl z-50 py-1 flex flex-col text-xs"
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          <button className={btnClass} style={{ padding: '6px 12px' }} onClick={() => setCtxSubmenu(null)}>
            <span>{t('common.back')}</span>
          </button>
          <div className={sepClass} />
          {numInput(t('editor.table.columns'), tableCols, setTableCols)}
          {numInput(t('editor.table.rows'), tableRows, setTableRows)}
          <div className={sepClass} />
          <div className="overflow-x-auto" style={{ padding: '6px 12px' }}>
            <table className="w-full border-collapse">
              <tbody>{tablePreview}</tbody>
            </table>
          </div>
          <div className={sepClass} />
          <div style={{ padding: '6px 12px' }}>
            <button
              className="w-full rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
              style={{ padding: '6px 12px' }}
              onClick={insertTable}
            >{t('common.create')}</button>
          </div>
        </ContextPopup>
      )}

      {ctxMenu && ctxSubmenu === "code" && (
        <ContextPopup
          className="fixed bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 animate-in zoom-in-95 rounded-lg shadow-xl z-50 py-1 flex flex-col text-xs"
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          <button className={btnClass} style={{ padding: '6px 12px' }} onClick={() => setCtxSubmenu(null)}>
            <span>{t('common.back')}</span>
          </button>
          <div className={sepClass} />
          <div style={{ padding: '6px 12px' }}>
            <span className="text-xs text-gray-500 dark:text-gray-400">{t('editor.code.language')}</span>
            <div className="relative mt-1.5">
              <input
                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 text-xs text-gray-700 dark:text-gray-300 outline-none focus:border-gray-400"
                placeholder={t('editor.noLanguage')}
                value={codeLang}
                onChange={(e) => setCodeLang(e.target.value)}
                onFocus={() => setShowLangDropdown(true)}
                onBlur={() => setTimeout(() => setShowLangDropdown(false), 200)}
              />
              {showLangDropdown && (
                <div className="absolute left-0 right-0 top-full mt-0.5 max-h-40 overflow-y-auto bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded shadow-lg z-[60]">
                  {languagesList.filter(l => !codeLang || l.label.toLowerCase().includes(codeLang.toLowerCase()) || l.value.includes(codeLang)).map((l) => (
                    <div
                      key={l.value}
                      className={`text-xs cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 ${l.value === codeLang ? "text-gray-900 dark:text-gray-100 font-medium" : "text-gray-600 dark:text-gray-400"}`}
                      style={{ padding: '6px 12px' }}
                      onMouseDown={() => { setCodeLang(l.value); setShowLangDropdown(false); }}
                    >{l.label}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className={sepClass} />
          <div className="flex gap-2" style={{ padding: '6px 12px' }}>
            <button
              className="flex-1 rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
              style={{ padding: '6px 12px' }}
              onClick={() => insertCodeBlock()}
            >{t('common.create')}</button>
            {codeLang && (
              <button
                className="flex-1 rounded bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 text-xs hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                style={{ padding: '6px 12px' }}
                onClick={() => insertCodeBlock("")}
              >{t('editor.noLanguage')}</button>
            )}
          </div>
        </ContextPopup>
      )}

      {codeLangPicker && (
        <WebCodeBlockLangPopover
          currentLang={codeLangPicker.currentLang}
          anchor={codeLangPicker.anchor}
          onSelect={handleSelectCodeLang}
          onClose={() => setCodeLangPicker(null)}
          t={t}
        />
      )}

      {imageContextMenu && imageContextMenu.visible && (
        <>
          {/* Mobile Bottom Sheet for Image Actions */}
          <div
            className="sm:hidden fixed inset-0 z-50 flex flex-col justify-end bg-black/40 backdrop-blur-xs animate-in fade-in duration-150"
            onClick={() => setImageContextMenu(null)}
          >
            <div
              className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 animate-in slide-in-from-bottom-3 rounded-t-2xl p-4 shadow-2xl flex flex-col gap-2 max-h-[80vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-2.5">
                <span className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                  {t('toolbar.imageActions')}
                </span>
                <button
                  onClick={() => setImageContextMenu(null)}
                  className="p-1 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-col gap-1.5 text-xs font-medium pt-1">
                <button
                  className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 flex items-center gap-3 transition-colors text-left"
                  onClick={() => {
                    handleCopyImage(imageContextMenu.src);
                    setImageContextMenu(null);
                  }}
                >
                  <Copy className="w-4 h-4 text-gray-500 dark:text-gray-400 shrink-0" />
                  <span>{t('image.contextMenu.copy') || 'Copy Image'}</span>
                </button>

                <button
                  className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 flex items-center gap-3 transition-colors text-left"
                  onClick={() => {
                    setChangeImageSrcTarget({ pos: imageContextMenu.pos, src: imageContextMenu.src });
                    setImageContextMenu(null);
                  }}
                >
                  <RefreshCw className="w-4 h-4 text-gray-500 dark:text-gray-400 shrink-0" />
                  <span>{t('image.contextMenu.changeSource') || 'Change Source'}</span>
                </button>

                {!imageContextMenu.src.startsWith('data:') && (
                  <button
                    className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 flex items-center gap-3 transition-colors text-left"
                    onClick={() => {
                      navigator.clipboard.writeText(imageContextMenu.src);
                      setImageContextMenu(null);
                    }}
                  >
                    <Link2 className="w-4 h-4 text-gray-500 dark:text-gray-400 shrink-0" />
                    <span>{t('image.contextMenu.copyLink') || 'Copy Image Link'}</span>
                  </button>
                )}

                {!imageContextMenu.src.startsWith('data:') && (
                  <button
                    className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 flex items-center gap-3 transition-colors text-left"
                    onClick={() => {
                      handleEmbedImage(imageContextMenu.src, imageContextMenu.pos);
                      setImageContextMenu(null);
                    }}
                  >
                    <HardDriveDownload className="w-4 h-4 text-gray-500 dark:text-gray-400 shrink-0" />
                    <span>{t('image.contextMenu.embed') || 'Embed in document'}</span>
                  </button>
                )}

                {articleId && (
                  <button
                    className="w-full px-3 py-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/40 flex items-center gap-3 transition-colors text-left"
                    onClick={() => {
                      handleUploadImage(imageContextMenu.src, imageContextMenu.pos);
                      setImageContextMenu(null);
                    }}
                  >
                    <CloudUpload className="w-4 h-4 text-blue-500 shrink-0" />
                    <span>{t('image.contextMenu.uploadToTypeClub') || 'Upload to type-club.ru'}</span>
                  </button>
                )}

                <button
                  className="w-full px-3 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 flex items-center gap-3 transition-colors text-left"
                  onClick={() => {
                    handleDeleteImage(imageContextMenu.pos);
                  }}
                >
                  <Trash2 className="w-4 h-4 text-red-500 shrink-0" />
                  <span>{t('toolbar.deleteImage')}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Desktop Popover Menu */}
          <ContextPopup
            className="animate-in zoom-in-95 hidden sm:flex fixed z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-xl flex-col backdrop-blur-xl py-1"
            style={{
              top: imageContextMenu.y,
              left: Math.min(imageContextMenu.x, window.innerWidth - 220),
              minWidth: '200px',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="text-left text-xs hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 transition-colors flex items-center gap-2.5"
              style={{ padding: '7px 12px' }}
              onClick={() => {
                handleCopyImage(imageContextMenu.src);
                setImageContextMenu(null);
              }}
            >
              <Copy className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400 shrink-0" />
              <span>{t('image.contextMenu.copy') || 'Copy Image'}</span>
            </button>

            <button
              className="text-left text-xs hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 transition-colors flex items-center gap-2.5"
              style={{ padding: '7px 12px' }}
              onClick={() => {
                setChangeImageSrcTarget({ pos: imageContextMenu.pos, src: imageContextMenu.src });
                setImageContextMenu(null);
              }}
            >
              <RefreshCw className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400 shrink-0" />
              <span>{t('image.contextMenu.changeSource') || 'Change Source'}</span>
            </button>
            
            {!imageContextMenu.src.startsWith('data:') && (
              <button
                className="text-left text-xs hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 transition-colors flex items-center gap-2.5"
                style={{ padding: '7px 12px' }}
                onClick={() => {
                  navigator.clipboard.writeText(imageContextMenu.src);
                  setImageContextMenu(null);
                }}
              >
                <Link2 className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400 shrink-0" />
                <span>{t('image.contextMenu.copyLink') || 'Copy Image Link'}</span>
              </button>
            )}

            {!imageContextMenu.src.startsWith('data:') && (
              <button
                className="text-left text-xs hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 transition-colors flex items-center gap-2.5"
                style={{ padding: '7px 12px' }}
                onClick={() => {
                  handleEmbedImage(imageContextMenu.src, imageContextMenu.pos);
                  setImageContextMenu(null);
                }}
              >
                <HardDriveDownload className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400 shrink-0" />
                <span>{t('image.contextMenu.embed') || 'Embed in document'}</span>
              </button>
            )}

            {articleId && (
              <button
                className="text-left text-xs hover:bg-blue-50 dark:hover:bg-blue-950/40 text-blue-600 dark:text-blue-400 transition-colors flex items-center gap-2.5"
                style={{ padding: '7px 12px' }}
                onClick={() => {
                  handleUploadImage(imageContextMenu.src, imageContextMenu.pos);
                  setImageContextMenu(null);
                }}
              >
                <CloudUpload className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>{t('image.contextMenu.uploadToTypeClub') || 'Upload to type-club.ru'}</span>
              </button>
            )}

            <div className={sepClass} />

            <button
              className="text-left text-xs hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 transition-colors flex items-center gap-2.5"
              style={{ padding: '7px 12px' }}
              onClick={() => {
                handleDeleteImage(imageContextMenu.pos);
              }}
            >
              <Trash2 className="w-3.5 h-3.5 text-red-500 shrink-0" />
              <span>{t('toolbar.deleteImage')}</span>
            </button>
          </ContextPopup>
        </>
      )}

      {changeImageSrcTarget && (
        <ChangeImageSourceModal
          currentSrc={changeImageSrcTarget.src}
          onClose={() => setChangeImageSrcTarget(null)}
          onApply={handleChangeImageSource}
        />
      )}

      <AddNoteModal
        isOpen={showAddNoteModal}
        onClose={() => setShowAddNoteModal(false)}
        onSubmit={handleAddNoteSubmit}
      />
    </div>
  );
}

function WebCodeBlockLangPopover({
  currentLang,
  anchor,
  onSelect,
  onClose,
  t,
}: {
  currentLang: string;
  anchor: HTMLButtonElement;
  onSelect: (lang: string) => void;
  onClose: () => void;
  t: (key: any) => string;
}) {
  const [search, setSearch] = useState("");
  const popoverRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const popup = popoverRef.current!;
    const viewport = window.visualViewport;
    const reposition = () => {
      if (!anchor.isConnected) return onClose();
      const rect = anchor.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      const height = viewport?.height ?? window.innerHeight;
      const width = viewport?.width ?? window.innerWidth;
      popup.style.maxHeight = Math.max(0, height - 24) + "px";
      popup.style.top = Math.max(top + 12, Math.min(rect.bottom + 6, top + height - popup.offsetHeight - 12)) + "px";
      popup.style.left = Math.max(left + 12, Math.min(rect.left, left + width - popup.offsetWidth - 12)) + "px";
    };
    const handleDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!popup.contains(target) && !anchor.contains(target)) onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    reposition();
    window.addEventListener("pointerdown", handleDown, true);
    window.addEventListener("keydown", handleKey);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    viewport?.addEventListener("resize", reposition);
    viewport?.addEventListener("scroll", reposition);
    return () => {
      window.removeEventListener("pointerdown", handleDown, true);
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      viewport?.removeEventListener("resize", reposition);
      viewport?.removeEventListener("scroll", reposition);
    };
  }, [anchor, onClose, search]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return CODE_LANGUAGES;
    return CODE_LANGUAGES.filter((l) => l.toLowerCase().includes(q));
  }, [search]);

  return (
    <div
      ref={popoverRef}
      className="fixed z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg shadow-2xl p-2 flex flex-col gap-1.5 backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100"
      style={{ width: "min(210px, calc(100vw - 24px))" }}
      onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button")) e.preventDefault(); }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider px-1">
        {t("editor.code.language")}
      </div>
      <input
        type="text"
        autoFocus={window.matchMedia("(pointer: fine)").matches && navigator.maxTouchPoints === 0}
        value={search}
        placeholder={t("editor.noLanguage")}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onSelect(search.trim());
          }
        }}
        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 text-base md:text-xs text-gray-800 dark:text-gray-200 outline-none focus:border-blue-500"
      />
      <div className="min-h-0 max-h-40 overflow-y-auto overscroll-contain flex flex-col gap-0.5">
        <button
          type="button"
          className={`text-left text-xs rounded hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors ${
            !search ? "font-semibold text-blue-600 dark:text-blue-400" : "text-gray-700 dark:text-gray-300"
          }`}
          style={{ padding: '6px 12px' }}
          onClick={() => onSelect("")}
        >
          {t("editor.noLanguage")}
        </button>
        {filtered.map((lang) => (
          <button
            key={lang}
            type="button"
            className={`text-left text-xs rounded hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors ${
              lang === currentLang
                ? "font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40"
                : "text-gray-700 dark:text-gray-300"
            }`}
            style={{ padding: '6px 12px' }}
            onClick={() => onSelect(lang)}
          >
            {lang}
          </button>
        ))}
      </div>
      {search.trim() && !filtered.includes(search.trim().toLowerCase()) && (
        <button
          type="button"
          className="w-full mt-1 py-1 rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
          onClick={() => onSelect(search.trim())}
        >
          {search.trim()}
        </button>
      )}
    </div>
  );
}
