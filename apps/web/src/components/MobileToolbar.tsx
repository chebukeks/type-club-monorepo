import { openInsertMenu, editMarkdown } from '@type-club/editor'
import { showNotice } from "@type-club/editor";
import React, { useEffect, useState, useCallback, useRef } from "react";
import type { EditorView } from "prosemirror-view";
import { toggleMark, wrapIn } from "prosemirror-commands";
import { wrapInList } from "prosemirror-schema-list";
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  Highlighter,
  EyeOff,
  Heading,
  Pilcrow,
  List,
  ListOrdered,
  CheckSquare,
  Quote,
  Table as TableIcon,
  Sigma,
  CornerDownRight,
  Indent,
  Outdent,
  Undo2,
  Redo2,
  FileCode,
  Plus,
  Camera,
  Image as ImageIcon,
  Clipboard,
  ChevronLeft,
} from "lucide-react";
import { TextSelection } from "prosemirror-state";
import {
  schema,
  wrapInTaskList,
  universalExitCommand,
  undoCommand,
  redoCommand,
  indentInCode,
  insertCodeSymbol,
  indentListCommand,
  outdentListCommand,
  setHeadingLevel,
  isInList,
  isInTable,
  isInCodeBlock,
  isInExitableBlock,
  getActiveHeadingLevel,
  getListType,
  isInBlockquote,
  isMarkActive,
  canExit,
  isInMath,
} from "@type-club/editor";
import { useLanguage } from "../context/LanguageContext";
import { CameraDialog } from "./CameraDialog";
import { prepareCameraFile } from "../utils/cameraPhoto";

interface MobileToolbarProps {
  view: EditorView | null;
  onOpenTableSheet: () => void;
  onInsertTable: () => void;
  onInsertCodeBlock: () => void;
  onInsertMathBlock: () => void;
  onInsertImageFile: (fileOrUrl: File | string) => Promise<void>;
  onCameraBusy?: (busy: boolean) => void;
}

type ActivePopup = "format" | "heading" | "list" | "insert" | null;

const MATH_BUTTONS: { label: string; snippet: string; cursorOffset?: number }[] = [
  { label: "\\", snippet: "\\" },
  { label: "{ }", snippet: "{}", cursorOffset: 1 },
  { label: "^", snippet: "^{}", cursorOffset: 2 },
  { label: "_", snippet: "_{}", cursorOffset: 2 },
  { label: "a/b", snippet: "\\frac{}{}", cursorOffset: 6 },
  { label: "√x", snippet: "\\sqrt{}", cursorOffset: 6 },
  { label: "( )", snippet: "()", cursorOffset: 1 },
  { label: "=", snippet: "=" },
  { label: "+", snippet: "+" },
  { label: "−", snippet: "-" },
  { label: "·", snippet: "\\cdot " },
  { label: "π", snippet: "\\pi " },
  { label: "±", snippet: "\\pm " },
  { label: "≤", snippet: "\\le " },
  { label: "≥", snippet: "\\ge " },
  { label: "∞", snippet: "\\infty " },
];

const codeKeys = ["{}", "()", "[]", ";", ":", "=", '""', "''", "``", "/", "_", "=>"];

// WebKit can blur a contenteditable during the tap's compatibility mouse
// events even after pointerdown was canceled. Cancel only completed taps,
// keeping native horizontal scrolling and keyboard activation intact.
function bindToolbarTaps(root: HTMLElement) {
  let start: Touch | undefined;
  const begin = (e: TouchEvent) => {
    start = e.touches.length === 1 && (e.target as Element).closest("[data-editor-controls]")
      ? e.touches[0] : undefined;
  };
  const cancel = () => { start = undefined; };
  const move = (e: TouchEvent) => {
    const point = e.changedTouches[0];
    if (start && (point.identifier !== start.identifier ||
      Math.hypot(point.clientX - start.clientX, point.clientY - start.clientY) > 10)) cancel();
  };
  const end = (e: TouchEvent) => {
    move(e);
    if (!start || !e.cancelable || e.defaultPrevented) return;
    cancel();
    e.preventDefault();
    (e.target as Element).closest("button")?.click();
  };
  root.addEventListener("touchstart", begin, { passive: true });
  root.addEventListener("touchmove", move, { passive: true });
  root.addEventListener("touchcancel", cancel);
  root.addEventListener("touchend", end, { passive: false });
  return () => {
    root.removeEventListener("touchstart", begin);
    root.removeEventListener("touchmove", move);
    root.removeEventListener("touchcancel", cancel);
    root.removeEventListener("touchend", end);
  };
}

export default function MobileToolbar({
  view,
  onOpenTableSheet,
  onInsertTable,
  onInsertCodeBlock,
  onInsertMathBlock,
  onInsertImageFile,
  onCameraBusy,
}: MobileToolbarProps) {
  const { t, language } = useLanguage();
  const [activePopup, setActivePopup] = useState<ActivePopup>(null);
  const [insertSubmenu, setInsertSubmenu] = useState<"image" | null>(null);
  const [, setTick] = useState(0);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const insertFile = useRef(onInsertImageFile);
  insertFile.current = onInsertImageFile;
  const nativePending = useRef(false);
  const hasView = !!view;
  const toolbarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (toolbarRef.current) return bindToolbarTaps(toolbarRef.current);
  }, [hasView]);

  function openNativeCamera() {
    const input = cameraInputRef.current;
    if (!input) return onCameraBusy?.(false);
    nativePending.current = true;
    input.click();
  }

  useEffect(() => {
    const input = cameraInputRef.current;
    const finish = () => {
      nativePending.current = false;
      onCameraBusy?.(false);
    };
    // Older Android pickers may not emit cancel. Resume autosave on return
    // to the editor, without interrupting an image already being processed.
    const resume = () => { if (nativePending.current) finish(); };
    input?.addEventListener("cancel", finish);
    document.addEventListener("pointerdown", resume, true);
    return () => {
      document.removeEventListener("pointerdown", resume, true);
      input?.removeEventListener("cancel", finish);
      finish();
    };
  }, [onCameraBusy, hasView]);

  async function insertPhoto(file?: File) {
    nativePending.current = false;
    setCameraOpen(false);
    try {
      if (!file) return;
      const photo = /Android/i.test(navigator.userAgent) ? await prepareCameraFile(file) : file;
      await insertFile.current(photo);
      window.dispatchEvent(new CustomEvent("editor-flush-sync"));
    } catch {
      showNotice(t, t("toolbar.cameraFailed"));
    } finally {
      onCameraBusy?.(false);
    }
  }

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("mobile-toolbar-popup", {
        detail: { open: activePopup !== null },
      })
    );
  }, [activePopup]);

  // Update button active states when selection or doc changes
  useEffect(() => {
    const handleSelectionChange = () => {
      setTick((t) => t + 1);
    };

    document.addEventListener("selectionchange", handleSelectionChange);
    window.addEventListener("editor-selection-change", handleSelectionChange);
    return () => {
      window.removeEventListener("editor-selection-change", handleSelectionChange);
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, []);

  const runCommand = useCallback(
    (cmd: (state: any, dispatch: any, view: any) => boolean) => {
      if (!view) return;
      cmd(view.state, view.dispatch, view);
      view.focus();
    },
    [view]
  );

  const insertLatexSnippet = (snippet: string, cursorOffset?: number) => {
    if (!view) return;
    const { state, dispatch } = view;
    const { from, to } = state.selection;
    const selected = from !== to ? state.doc.textBetween(from, to) : "";

    let textToInsert = snippet;
    let newCursorPos = from + (cursorOffset !== undefined ? cursorOffset : snippet.length);

    if (selected) {
      if (snippet === "{}") {
        textToInsert = `{${selected}}`;
        newCursorPos = from + textToInsert.length;
      } else if (snippet === "()") {
        textToInsert = `(${selected})`;
        newCursorPos = from + textToInsert.length;
      } else if (snippet === "^{}") {
        textToInsert = `^{${selected}}`;
        newCursorPos = from + textToInsert.length;
      } else if (snippet === "_{}") {
        textToInsert = `_{${selected}}`;
        newCursorPos = from + textToInsert.length;
      } else if (snippet === "\\sqrt{}") {
        textToInsert = `\\sqrt{${selected}}`;
        newCursorPos = from + textToInsert.length;
      } else if (snippet === "\\frac{}{}") {
        textToInsert = `\\frac{${selected}}{}`;
        newCursorPos = from + textToInsert.length - 1;
      }
    }

    let tr = state.tr.insertText(textToInsert, from, to);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(newCursorPos)));
    dispatch(tr.scrollIntoView());
    view.focus();
  };

  const handlePasteImageFromClipboard = async () => {
    setActivePopup(null);
    setInsertSubmenu(null);
    try {
      if (navigator.clipboard && navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageType = item.types.find((type) => type.startsWith("image/"));
          if (imageType) {
            const blob = await item.getType(imageType);
            const ext = imageType.split("/")[1] || "png";
            const file = new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imageType });
            onInsertImageFile(file);
            return;
          }
        }
      }

      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        const trimmed = text.trim();
        if (
          trimmed.startsWith("data:image/") ||
          /^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg|avif|bmp)(\?.*)?$/i.test(trimmed)
        ) {
          onInsertImageFile(trimmed);
          return;
        }
      }

      showNotice(t, t("toolbar.clipboardNoImage"));
    } catch (err) {
      console.warn("Clipboard read error:", err);
      showNotice(t, t("toolbar.clipboardError"));
    }
  };

  if (!view) return null;

  const state = view.state;

  // Context queries
  const inList = isInList(state);
  const inTable = isInTable(state);
  const inCode = isInCodeBlock(state);
  const inBlockquote = isInBlockquote(state);
  const inMath = isInMath(state);
  const exitAvailable = canExit(state);
  const activeHeadingLevel = getActiveHeadingLevel(state);
  const listType = getListType(state);

  // Mark queries
  const boldActive = isMarkActive(state, schema.marks.strong);
  const italicActive = isMarkActive(state, schema.marks.em);
  const strikeActive = isMarkActive(state, schema.marks.s);
  const codeActive = isMarkActive(state, schema.marks.code);
  const highlightActive = isMarkActive(state, schema.marks.highlight);
  const spoilerActive = isMarkActive(state, schema.marks.spoiler);
  const hasActiveMark =
    boldActive || italicActive || strikeActive || codeActive || highlightActive || spoilerActive ||
    isMarkActive(state, schema.marks.sup) || isMarkActive(state, schema.marks.sub);

  // Toggle checklist
  const handleToggleTaskList = () => {
    if (!view) return;
    if (inList) {
      const { $head } = view.state.selection;
      for (let d = $head.depth; d > 0; d--) {
        if ($head.node(d).type.name === "list_item") {
          const itemPos = $head.before(d);
          const currentChecked = $head.node(d).attrs.checked;
          const nextChecked = currentChecked === null ? false : null;
          view.dispatch(view.state.tr.setNodeMarkup(itemPos, null, { checked: nextChecked }));
          view.focus();
          return;
        }
      }
    } else {
      wrapInTaskList(view.state, view.dispatch);
      view.focus();
    }
  };

  const btnBase =
    "flex items-center justify-center h-9 min-w-[34px] px-1.5 rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 active:bg-gray-200 dark:active:bg-gray-700 transition-colors shrink-0 touch-manipulation select-none";
  const btnActive = "bg-blue-100 text-blue-600 dark:bg-blue-950/80 dark:text-blue-400 font-bold";

  const popupBtnBase =
    "flex items-center justify-center h-10 min-w-[38px] px-2.5 rounded-xl text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 active:bg-gray-200 dark:active:bg-gray-700 transition-colors shrink-0 touch-manipulation select-none";

  const sep = <div className="w-[1px] h-5 bg-gray-200 dark:bg-gray-800 mx-0.5 shrink-0" />;

  const togglePopup = (popup: ActivePopup) => {
    setActivePopup((prev) => {
      if (prev === popup) {
        setInsertSubmenu(null);
        return null;
      }
      setInsertSubmenu(null);
      return popup;
    });
  };

  return (
    <div ref={toolbarRef} className="relative shrink-0 md:hidden select-none" onMouseDown={(e) => {
      if ((e.target as Element).closest("[data-editor-controls]")) e.preventDefault();
    }}>
      {/* Hidden file inputs for Camera and Gallery */}
      {cameraOpen && <CameraDialog
        onClose={() => void insertPhoto()}
        onNative={() => {
          setCameraOpen(false);
          openNativeCamera();
        }}
        onPhoto={insertPhoto}
      />}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="opacity-0 absolute -z-10 pointer-events-none w-0 h-0 overflow-hidden"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void insertPhoto(file);
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="opacity-0 absolute -z-10 pointer-events-none w-0 h-0 overflow-hidden"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onInsertImageFile(file);
          }
          e.target.value = "";
          setActivePopup(null);
          setInsertSubmenu(null);
        }}
      />

      {/* Backdrop to dismiss upward flyouts on outside touch */}
      {!inMath && !inCode && activePopup && (
        <div
          className="fixed inset-0 z-30"
          onPointerDown={(e) => {
            e.preventDefault();
            setActivePopup(null);
            setInsertSubmenu(null);
          }}
        />
      )}

      {/* Upward Flyout Menus */}
      {!inMath && !inCode && activePopup && (
        <div
          className="absolute bottom-full left-2 right-2 z-50 flex justify-center pointer-events-none"
        >
          <div
            data-editor-controls
            className="pointer-events-auto bg-white/95 dark:bg-gray-900/95 backdrop-blur-xl border border-gray-200/90 dark:border-gray-800/90 shadow-2xl rounded-2xl p-1.5 flex items-center gap-1 max-w-full overflow-x-auto no-scrollbar animate-in fade-in zoom-in-95 slide-in-from-bottom-2 duration-150 ease-out"
            onPointerDown={(e) => {
              // Keep focus inside editor
              e.preventDefault();
            }}
          >
            {/* Format Flyout */}
            {activePopup === "format" && (
              <>
                <button
                  type="button"
                  onClick={() => runCommand(toggleMark(schema.marks.strong))}
                  className={`${popupBtnBase} ${boldActive ? btnActive : ""}`}
                  title={t("toolbar.bold")}
                  aria-label={t("toolbar.bold")}
                >
                  <Bold size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => runCommand(toggleMark(schema.marks.em))}
                  className={`${popupBtnBase} ${italicActive ? btnActive : ""}`}
                  title={t("toolbar.italic")}
                  aria-label={t("toolbar.italic")}
                >
                  <Italic size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => runCommand(toggleMark(schema.marks.s))}
                  className={`${popupBtnBase} ${strikeActive ? btnActive : ""}`}
                  title={t("toolbar.strikethrough")}
                  aria-label={t("toolbar.strikethrough")}
                >
                  <Strikethrough size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => runCommand(toggleMark(schema.marks.code))}
                  className={`${popupBtnBase} ${codeActive ? btnActive : ""}`}
                  title={t("toolbar.code")}
                  aria-label={t("toolbar.code")}
                >
                  <Code size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => runCommand(toggleMark(schema.marks.highlight))}
                  className={`${popupBtnBase} ${highlightActive ? btnActive : ""}`}
                  title={t("toolbar.highlight")}
                  aria-label={t("toolbar.highlight")}
                >
                  <Highlighter size={18} />
                </button>
                {(['sup', 'sub'] as const).map(mark => (
                  <button type="button" key={mark} onPointerDown={event => event.preventDefault()}
                    onClick={() => runCommand(toggleMark(schema.marks[mark]))}
                    className={popupBtnBase + (isMarkActive(state, schema.marks[mark]) ? ' ' + btnActive : '')}
                    aria-label={t(mark === 'sup' ? 'md.sup' : 'md.sub')}>
                    {mark === 'sup' ? 'X²' : 'X₂'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => runCommand(toggleMark(schema.marks.spoiler))}
                  className={`${popupBtnBase} ${spoilerActive ? btnActive : ""}`}
                  title={t("toolbar.spoiler")}
                  aria-label={t("toolbar.spoiler")}
                >
                  <EyeOff size={18} />
                </button>
              </>
            )}

            {/* Heading Flyout */}
            {activePopup === "heading" && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    runCommand(setHeadingLevel(1));
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${activeHeadingLevel === 1 ? btnActive : ""}`}
                  title={t("toolbar.heading1")}
                  aria-label={t("toolbar.heading1")}
                >
                  <span className="font-bold text-xs">H1</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    runCommand(setHeadingLevel(2));
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${activeHeadingLevel === 2 ? btnActive : ""}`}
                  title={t("toolbar.heading2")}
                  aria-label={t("toolbar.heading2")}
                >
                  <span className="font-bold text-xs">H2</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    runCommand(setHeadingLevel(3));
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${activeHeadingLevel === 3 ? btnActive : ""}`}
                  title={t("toolbar.heading3")}
                  aria-label={t("toolbar.heading3")}
                >
                  <span className="font-bold text-xs">H3</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    runCommand(setHeadingLevel(0));
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${activeHeadingLevel === null ? btnActive : ""}`}
                  title={t("toolbar.paragraph")}
                  aria-label={t("toolbar.paragraph")}
                >
                  <Pilcrow size={18} />
                </button>
              </>
            )}

            {/* List Flyout */}
            {activePopup === "list" && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    runCommand(wrapInList(schema.nodes.bullet_list));
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${listType === "bullet" ? btnActive : ""}`}
                  title={t("toolbar.bulletList")}
                  aria-label={t("toolbar.bulletList")}
                >
                  <List size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    runCommand(wrapInList(schema.nodes.ordered_list));
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${listType === "ordered" ? btnActive : ""}`}
                  title={t("toolbar.orderedList")}
                  aria-label={t("toolbar.orderedList")}
                >
                  <ListOrdered size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleToggleTaskList();
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${listType === "task" ? btnActive : ""}`}
                  title={t("toolbar.taskList")}
                  aria-label={t("toolbar.taskList")}
                >
                  <CheckSquare size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    runCommand(wrapIn(schema.nodes.blockquote));
                    setActivePopup(null);
                  }}
                  className={`${popupBtnBase} ${inBlockquote ? btnActive : ""}`}
                  title={t("toolbar.quote")}
                  aria-label={t("toolbar.quote")}
                >
                  <Quote size={18} />
                </button>
              </>
            )}

            {/* Insert Flyout */}
            {activePopup === "insert" && (
              <>
                {insertSubmenu === "image" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setInsertSubmenu(null)}
                      className={`${popupBtnBase} px-2 shrink-0`}
                      title={t("common.back")}
                      aria-label={t("common.back")}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePopup(null);
                        setInsertSubmenu(null);
                        window.dispatchEvent(new CustomEvent("editor-flush-sync"));
                        if (/Android/i.test(navigator.userAgent)) onCameraBusy?.(true);
                        if (/Android/i.test(navigator.userAgent) && window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function") {
                          setCameraOpen(true);
                        } else {
                          openNativeCamera();
                        }
                      }}
                      className={`${popupBtnBase} flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 font-medium shrink-0`}
                      title={t("toolbar.takePhoto")}
                      aria-label={t("toolbar.takePhoto")}
                    >
                      <Camera size={16} />
                      <span className="text-[11px] font-semibold whitespace-nowrap">
                        {language === "ru" ? "Камера" : "Camera"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        galleryInputRef.current?.click();
                      }}
                      className={`${popupBtnBase} flex items-center gap-1 px-2.5 py-1.5 shrink-0`}
                      title={t("toolbar.choosePhoto")}
                      aria-label={t("toolbar.choosePhoto")}
                    >
                      <ImageIcon size={16} />
                      <span className="text-[11px] font-medium whitespace-nowrap">
                        {language === "ru" ? "Галерея" : "Gallery"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePasteImageFromClipboard}
                      className={`${popupBtnBase} flex items-center gap-1 px-2.5 py-1.5 shrink-0`}
                      title={t("toolbar.fromClipboard")}
                      aria-label={t("toolbar.fromClipboard")}
                    >
                      <Clipboard size={16} />
                      <span className="text-[11px] font-medium whitespace-nowrap">
                        {language === "ru" ? "Буфер" : "Clipboard"}
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className={popupBtnBase + ' shrink-0 whitespace-nowrap'}
                      onPointerDown={event => event.preventDefault()}
                      onClick={() => { setActivePopup(null); openInsertMenu(view) }}>
                      {t('md.insert')}
                    </button>
                    <button type="button" className={popupBtnBase + ' shrink-0 whitespace-nowrap'}
                      onPointerDown={event => event.preventDefault()}
                      onClick={() => { setActivePopup(null); editMarkdown(view) }}>
                      {t('md.edit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePopup(null);
                        if (inTable) {
                          onOpenTableSheet();
                        } else {
                          onInsertTable();
                        }
                      }}
                      className={`${popupBtnBase} flex items-center gap-1 px-2.5 py-1.5 shrink-0`}
                      title={t("toolbar.table")}
                      aria-label={t("toolbar.table")}
                    >
                      <TableIcon size={16} />
                      <span className="text-[11px] font-medium whitespace-nowrap">
                        {language === "ru" ? "Таблица" : "Table"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePopup(null);
                        onInsertCodeBlock();
                      }}
                      className={`${popupBtnBase} flex items-center gap-1 px-2.5 py-1.5 shrink-0`}
                      title={t("toolbar.codeBlock")}
                      aria-label={t("toolbar.codeBlock")}
                    >
                      <FileCode size={16} />
                      <span className="text-[11px] font-medium whitespace-nowrap">
                        {language === "ru" ? "Код" : "Code"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setActivePopup(null);
                        onInsertMathBlock();
                      }}
                      className={`${popupBtnBase} flex items-center gap-1 px-2.5 py-1.5 shrink-0`}
                      title={t("toolbar.math")}
                      aria-label={t("toolbar.math")}
                    >
                      <Sigma size={16} />
                      <span className="text-[11px] font-medium whitespace-nowrap">
                        {language === "ru" ? "Формула" : "Formula"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInsertSubmenu("image")}
                      className={`${popupBtnBase} flex items-center gap-1 px-2.5 py-1.5 shrink-0`}
                      title={t("toolbar.image")}
                      aria-label={t("toolbar.image")}
                    >
                      <ImageIcon size={16} />
                      <span className="text-[11px] font-medium whitespace-nowrap">
                        {language === "ru" ? "Фото" : "Image"}
                      </span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Main Bottom Toolbar */}
      <div
        data-editor-controls
        className="relative z-40 bg-white dark:bg-gray-950 border-t border-gray-200 dark:border-gray-800 px-2 py-1 flex items-center"
        onPointerDown={(e) => {
          // Prevent clicking toolbar from unfocusing editor
          e.preventDefault();
        }}
      >
        <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0 flex-1 py-0.5">
          {/* History */}
          <button
            type="button"
            onClick={() => runCommand(undoCommand)}
            className={btnBase}
            title={t("toolbar.undo")}
            aria-label={t("toolbar.undo")}
          >
            <Undo2 size={17} />
          </button>
          <button
            type="button"
            onClick={() => runCommand(redoCommand)}
            className={btnBase}
            title={t("toolbar.redo")}
            aria-label={t("toolbar.redo")}
          >
            <Redo2 size={17} />
          </button>

          {sep}

          {inCode ? (
            <>
              <button type="button" className={btnBase} title={t("toolbar.indent")} aria-label={t("toolbar.indent")}
                onPointerDown={(e) => e.preventDefault()} onClick={() => runCommand(indentInCode())}>
                <Indent size={17} />
              </button>
              <button type="button" className={btnBase} title={t("toolbar.outdent")} aria-label={t("toolbar.outdent")}
                onPointerDown={(e) => e.preventDefault()} onClick={() => runCommand(indentInCode(true))}>
                <Outdent size={17} />
              </button>
              {codeKeys.map(key => (
                <button key={key} type="button" className={`${btnBase} font-mono text-sm`}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => runCommand(insertCodeSymbol(key))}>
                  {key}
                </button>
              ))}
            </>
          ) : inMath ? (
            <>
              {MATH_BUTTONS.map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => insertLatexSnippet(btn.snippet, btn.cursorOffset)}
                  className={`${btnBase} font-mono text-xs px-2 min-w-[32px]`}
                  title={btn.snippet}
                  aria-label={btn.label}
                >
                  {btn.label}
                </button>
              ))}
            </>
          ) : (
            <>
              {/* Group 1: Format (Aa) */}
              <button
                type="button"
                onClick={() => togglePopup("format")}
                className={`${btnBase} ${activePopup === "format" || hasActiveMark ? btnActive : ""}`}
                title={t("toolbar.format")}
                aria-label={t("toolbar.format")}
              >
                <span className="font-serif font-bold text-sm tracking-tight leading-none">Aa</span>
              </button>

              {/* Group 2: Headings (H / H1 / H2 / H3) */}
              <button
                type="button"
                onClick={() => togglePopup("heading")}
                className={`${btnBase} ${
                  activePopup === "heading" || activeHeadingLevel !== null ? btnActive : ""
                }`}
                title={t("toolbar.headings")}
                aria-label={t("toolbar.headings")}
              >
                {activeHeadingLevel ? (
                  <span className="font-bold text-xs">H{activeHeadingLevel}</span>
                ) : (
                  <Heading size={17} />
                )}
              </button>

              {/* Group 3: Lists & Quotes */}
              <button
                type="button"
                onClick={() => togglePopup("list")}
                className={`${btnBase} ${
                  activePopup === "list" || inList || inBlockquote ? btnActive : ""
                }`}
                title={t("toolbar.lists")}
                aria-label={t("toolbar.lists")}
              >
                <List size={17} />
              </button>

              {/* Group 4: Insert (+) */}
              <button
                type="button"
                onClick={() => togglePopup("insert")}
                className={`${btnBase} ${activePopup === "insert" ? btnActive : ""}`}
                title={t("toolbar.insert")}
                aria-label={t("toolbar.insert")}
              >
                <Plus size={18} />
              </button>
            </>
          )}

          {/* Contextual Buttons (ONLY rendered when context applies and not in math) */}
          {!inMath && !inCode && (inList || inTable) && sep}

          {/* List Indent / Outdent */}
          {!inMath && !inCode && inList && (
            <>
              <button
                type="button"
                onClick={() => runCommand(outdentListCommand)}
                className={btnBase}
                title={t("toolbar.outdent")}
                aria-label={t("toolbar.outdent")}
              >
                <Outdent size={17} />
              </button>
              <button
                type="button"
                onClick={() => runCommand(indentListCommand)}
                className={btnBase}
                title={t("toolbar.indent")}
                aria-label={t("toolbar.indent")}
              >
                <Indent size={17} />
              </button>
            </>
          )}

          {/* Table Actions Sheet Trigger (Only inside Table) */}
          {!inMath && !inCode && inTable && (
            <button
              type="button"
              onClick={onOpenTableSheet}
              className={`${btnBase} bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 font-medium`}
              title={t("toolbar.tableActions")}
              aria-label={t("toolbar.tableActions")}
            >
              <TableIcon size={17} />
              <span className="text-[10px] ml-0.5 font-bold">⋯</span>
            </button>
          )}

        </div>
          {/* Keep Exit accessible even when the keys scroll horizontally. */}
          {exitAvailable && (
            <button
              type="button"
              onClick={() => runCommand(universalExitCommand)}
              className={`${btnBase} ${
                inTable || inCode || inMath
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 font-medium"
                  : "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200"
              } px-2 ml-1`}
              title={t("toolbar.exitTooltip")}
              aria-label={t("toolbar.exit")}
            >
              <CornerDownRight size={16} className="stroke-[2.5]" />
              <span className="text-[11px] font-medium ml-1 hidden min-[350px]:inline">
                {t("toolbar.exit")}
              </span>
            </button>
          )}
      </div>
    </div>
  );
}
