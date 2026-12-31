import { AutoformatSettings } from "@type-club/editor"
import { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useDesktopSync } from "./SyncCenter";
import { RefreshCw } from "lucide-react";
import { ShortcutSettings } from "./ShortcutSettings";
import { useEditor } from "../context/EditorContext";
import {
  Palette,
  Globe,
  Keyboard,
  X,
  Sparkles,
  Check,
  Plus,
  Download,
  Upload,
  RotateCcw,
  Save,
  Type,
  Code2,
  Layout,
  FileText,
  Table,
  Sun,
  Moon,
  Laptop,
  ExternalLink,
  Minimize2,
  GripHorizontal,
} from "lucide-react";
import { type Locale, type TranslationKey, spellcheckService } from "@type-club/editor";
import type { AppTheme, ThemeAppearance, ThemeColors, ThemeTypography } from "../types";
import { DARK_THEME, LIGHT_THEME, BUILTIN_THEMES, getThemeEditorSwatch } from "../utils/themePresets";

interface SettingsModalProps {
  onClose: () => void;
}

type SettingsTab = "autoformat" | "sync" | "theme" | "language" | "shortcuts" | "profile";
type ThemeCategory = "ui" | "editor" | "code" | "tables" | "typography" | "appearance";

const appearanceToggles = [
  "flatFrame", "compactControls", "shadedSidebarHeader", "outlinedTabs",
  "outlinedBlocks", "headingDividers", "compactTables", "ruledPaper",
] as const;

const builtinThemeNames: Partial<Record<string, TranslationKey>> = {
  dark: "theme.dark",
  light: "theme.light",
  peachy: "settings.theme.peachy",
  dissonance: "settings.theme.dissonance",
  parchment: "settings.theme.parchment",
  sage: "settings.theme.sage",
  lavender: "settings.theme.lavender",
  midnight: "settings.theme.midnight",
  pine: "settings.theme.pine",
  ember: "settings.theme.ember",
  "brick-box": "settings.theme.brickBox",
  "rubber-duck": "settings.theme.rubberDuck",
  bubblegum: "settings.theme.bubblegum",
  marbles: "settings.theme.marbles",
  "toy-rocket": "settings.theme.toyRocket",
  "tin-robot": "settings.theme.tinRobot",
  walnut: "settings.theme.walnut",
  sherbet: "settings.theme.sherbet",
  lagoon: "settings.theme.lagoon",
  aurora: "settings.theme.aurora",
  "amber-office": "settings.theme.amberOffice",
  "two-threads": "settings.theme.twoThreads",
  "twelve-sheets": "settings.theme.twelveSheets",
};

function localizeTheme(theme: AppTheme, t: (key: TranslationKey) => string): AppTheme {
  const nameKey = theme.isBuiltin ? builtinThemeNames[theme.id] : undefined;
  return { ...theme, name: nameKey ? t(nameKey) : theme.name };
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const {
    state,
    setTheme,
    setThemeMode,
    setLightThemeId,
    setDarkThemeId,
    setLanguage,
    t,
    saveCustomTheme,
    deleteCustomTheme,
    exportTheme,
    importThemes,
    applyLiveTheme,
  } = useEditor();

  const desktopSync = useDesktopSync();
  const [activeTab, setActiveTab] = useState<SettingsTab>("language");
  const [includeHistory, setIncludeHistory] = useState(false);
  const [migration, setMigration] = useState<"idle" | "busy" | "done" | "missing" | "failed">("idle");
  const importProfile = async () => {
    if (!window.api.importElectronProfile || migration === "busy") return;
    setMigration("busy");
    try {
      await window.api.importElectronProfile(includeHistory);
      setMigration("done");
    } catch (error) {
      setMigration(error === "missing" ? "missing" : "failed");
    }
  };
  const [closing, setClosing] = useState(false);
  const overlayMouseDownRef = useRef(false);

  // Dragging and detachment state (only for theme tab)
  const panelRef = useRef<HTMLDivElement>(null);
  const panelOffset = useRef({ x: 0, y: 0 });
  const drag = useRef<{ pointerId: number; originX: number; originY: number } | null>(null);
  const dragFrame = useRef<number | null>(null);

  const paintPosition = () => {
    dragFrame.current = null;
    const { x, y } = panelOffset.current;
    if (panelRef.current) panelRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  const stopDragging = () => {
    drag.current = null;
    if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current);
    dragFrame.current = null;
    panelRef.current?.classList.remove("dragging");
  };

  const resetPosition = () => {
    stopDragging();
    panelOffset.current = { x: 0, y: 0 };
    panelRef.current?.style.removeProperty("transform");
  };

  useEffect(() => () => {
    if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current);
  }, []);

  const [isDetached, setIsDetached] = useState(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const pipWindowRef = useRef<Window | null>(null);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTab !== "theme" || isDetached || drag.current || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select, textarea, a")) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      pointerId: e.pointerId,
      originX: e.clientX - panelOffset.current.x,
      originY: e.clientY - panelOffset.current.y,
    };
    panelRef.current?.classList.add("dragging");
  };

  // Keep the entire settings tree out of the pointer-move path.
  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.pointerId !== e.pointerId) return;
    panelOffset.current.x = e.clientX - start.originX;
    panelOffset.current.y = e.clientY - start.originY;
    if (dragFrame.current === null) dragFrame.current = requestAnimationFrame(paintPosition);
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== e.pointerId) return;
    stopDragging();
    paintPosition();
  };

  const handleSelectTab = (tabKey: SettingsTab) => {
    if (tabKey !== "theme") {
      resetPosition();
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
        pipWindowRef.current = null;
        setPipWindow(null);
        setIsDetached(false);
      }
    }
    setActiveTab(tabKey);
  };

  const handleToggleDetach = () => {
    if (isDetached) {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
      pipWindowRef.current = null;
      setPipWindow(null);
      setIsDetached(false);
      resetPosition();
      return;
    }

    try {
      const win = window.open(
        "about:blank",
        "_blank",
        "width=940,height=700,menubar=no,toolbar=no,location=no,status=no,resizable=yes"
      );

      if (!win) {
        console.error("Could not open detached window");
        return;
      }

      pipWindowRef.current = win;
      win.addEventListener("contextmenu", event => event.preventDefault(), true);
      win.document.title = t("settings.modalTitle") + " — Type Club";

      // Clone existing styles into detached window
      document.querySelectorAll('style, link[rel="stylesheet"]').forEach((el) => {
        try {
          win.document.head.appendChild(el.cloneNode(true));
        } catch {}
      });

      win.document.documentElement.className = document.documentElement.className;
      win.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "";
      win.document.documentElement.style.cssText = document.documentElement.style.cssText;
      win.document.body.className = document.body.className;
      win.document.body.style.margin = "0";
      win.document.body.style.padding = "0";
      win.document.body.style.height = "100vh";
      win.document.body.style.overflow = "hidden";
      win.document.body.style.background = "var(--bg-base)";
      win.document.body.style.display = "flex";
      win.document.body.style.flexDirection = "column";

      const observer = new MutationObserver(() => {
        if (win && !win.closed) {
          win.document.documentElement.className = document.documentElement.className;
          win.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "";
          win.document.documentElement.style.cssText = document.documentElement.style.cssText;
        }
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme"],
      });

      const handleWindowClose = () => {
        observer.disconnect();
        if (pipWindowRef.current !== win) return;
        pipWindowRef.current = null;
        setPipWindow(null);
        setIsDetached(false);
        resetPosition();
      };

      const pollTimer = setInterval(() => {
        if (!win || win.closed) {
          clearInterval(pollTimer);
          handleWindowClose();
        }
      }, 200);

      resetPosition();
      win.focus();
      setPipWindow(win);
      setIsDetached(true);
    } catch (err) {
      console.error("Failed to detach window:", err);
    }
  };

  // --- Dictionaries & Custom Words State ---
  const [spellcheckLangs, setSpellcheckLangs] = useState<string[]>(["ru-RU", "en-US"]);
  const [customWords, setCustomWords] = useState<string[]>([]);
  const [newWordInput, setNewWordInput] = useState("");

  // Live filter custom words based on input text (search & add)
  const filteredWords = useMemo(() => {
    const query = newWordInput.trim().toLowerCase();
    if (!query) return customWords;
    return customWords.filter((w) => w.toLowerCase().includes(query));
  }, [customWords, newWordInput]);

  const isWordAlreadyAdded = useMemo(() => {
    const trimmed = newWordInput.trim().toLowerCase();
    if (!trimmed) return false;
    return customWords.some((w) => w.toLowerCase() === trimmed);
  }, [customWords, newWordInput]);

  // --- Theme Editor State ---
  const [activeThemeCategory, setActiveThemeCategory] = useState<ThemeCategory>("ui");
  const [draftTheme, setDraftTheme] = useState<AppTheme>(() => {
    return localizeTheme(state.activeTheme || (state.theme === "light" ? LIGHT_THEME : DARK_THEME), t);
  });
  const [themeStatusMessage, setThemeStatusMessage] = useState<string | null>(null);

  // Sync draftTheme whenever state.activeTheme changes externally
  useEffect(() => {
    if (state.activeTheme) {
      setDraftTheme(localizeTheme(state.activeTheme, t));
    }
  }, [state.activeTheme, t]);

  // Load initial spellchecker languages and custom words
  useEffect(() => {
    window.api
      .getSpellcheckLanguages()
      .then((langs) => {
        if (Array.isArray(langs)) setSpellcheckLangs(langs);
      })
      .catch(() => {});

    window.api
      .getCustomDictionaryWords()
      .then((words) => {
        if (Array.isArray(words)) setCustomWords(words);
      })
      .catch(() => {});
  }, []);

  const handleClose = () => {
    setClosing(true);
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
    }
    setTimeout(onClose, 100);
  };

  useEffect(() => {
    return () => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
        pipWindowRef.current = null;
      }
    };
  }, []);

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    overlayMouseDownRef.current = e.target === e.currentTarget;
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && overlayMouseDownRef.current) {
      handleClose();
    }
    overlayMouseDownRef.current = false;
  };

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog.tc-sync[open]")) {
        handleClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleToggleDictLang = async (langCode: string) => {
    const next = spellcheckLangs.includes(langCode)
      ? spellcheckLangs.filter((l) => l !== langCode)
      : [...spellcheckLangs, langCode];
    setSpellcheckLangs(next);
    spellcheckService.setLanguages(next);
    await window.api.setSpellcheckLanguages(next);
  };

  const handleAddCustomWord = async () => {
    const trimmed = newWordInput.trim();
    if (!trimmed) return;
    if (!customWords.includes(trimmed)) {
      setCustomWords((prev) => [...prev, trimmed]);
      spellcheckService.addCustomWord(trimmed);
      await window.api.addCustomWord(trimmed);
    }
    setNewWordInput("");
  };

  const handleRemoveCustomWord = async (word: string) => {
    try {
      if (await window.api.removeCustomWord(word)) {
        const lower = word.trim().toLowerCase();
        setCustomWords((prev) => prev.filter((w) => w.trim().toLowerCase() !== lower));
        spellcheckService.removeCustomWord(word);
      }
    } catch (err) {
      console.error("Failed to remove a custom dictionary word:", err);
    }
  };

  // --- Theme Actions ---
  const handleUpdateDraftColor = (key: keyof ThemeColors, value: string) => {
    setDraftTheme((prev) => {
      const updated: AppTheme = {
        ...prev,
        colors: {
          ...prev.colors,
          [key]: value,
        },
      };
      applyLiveTheme(updated);
      return updated;
    });
  };

  const handleUpdateDraftTypography = <K extends keyof ThemeTypography>(
    key: K,
    value: ThemeTypography[K]
  ) => {
    setDraftTheme((prev) => {
      const updated: AppTheme = {
        ...prev,
        typography: {
          ...prev.typography,
          [key]: value,
        },
      };
      applyLiveTheme(updated);
      return updated;
    });
  };

  const handleUpdateDraftAppearance = <K extends keyof ThemeAppearance>(
    key: K,
    value: ThemeAppearance[K]
  ) => {
    const updated = { ...draftTheme, appearance: { ...draftTheme.appearance, [key]: value } };
    setDraftTheme(updated);
    applyLiveTheme(updated);
  };

  const handleSaveTheme = async () => {
    let name = draftTheme.name.trim();
    if (!name) {
      name = "Custom Theme";
    }

    const isCurrentlyBuiltin = draftTheme.isBuiltin || draftTheme.id === "dark" || draftTheme.id === "light";

    let finalTheme: AppTheme;
    if (isCurrentlyBuiltin) {
      const copyName = name === "Тёмная" || name === "Dark" || name === "Светлая" || name === "Light"
        ? `${name} (Копия)`
        : name;
      finalTheme = {
        ...draftTheme,
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: copyName,
        isBuiltin: false,
      };
    } else {
      finalTheme = {
        ...draftTheme,
        name,
        isBuiltin: false,
      };
    }

    if (!await saveCustomTheme(finalTheme)) return;
    await setTheme(finalTheme.id, finalTheme);
    setDraftTheme({ ...finalTheme });
    showThemeToast(t("settings.theme.saved"));
  };

  const handleResetTheme = () => {
    const original = state.activeTheme || (state.theme === "light" ? LIGHT_THEME : DARK_THEME);
    setDraftTheme(localizeTheme(original, t));
    applyLiveTheme(original);
  };

  const handleExportTheme = async () => {
    const success = await exportTheme(draftTheme);
    if (success) {
      showThemeToast(t("settings.theme.exportSuccess"));
    }
  };

  const handleImportThemes = async () => {
    const imported = await importThemes();
    if (imported && imported.length > 0) {
      showThemeToast(t("settings.theme.imported"));
    }
  };

  const handleDeleteTheme = async (theme: AppTheme) => {
    if (window.confirm(t("settings.theme.deleteConfirm", { name: theme.name }))) {
      await deleteCustomTheme(theme.id);
    }
  };

  const showThemeToast = (msg: string) => {
    setThemeStatusMessage(msg);
    setTimeout(() => setThemeStatusMessage(null), 2500);
  };

  const tabs: { key: SettingsTab; label: string; icon: typeof Globe; desc: string }[] = [
    {
      key: "language",
      label: t("settings.tab.language"),
      icon: Globe,
      desc: t("settings.tab.languageDesc"),
    },
    {
      key: "theme",
      label: t("settings.tab.theme"),
      icon: Palette,
      desc: t("settings.tab.themeDesc"),
    },
    {
      key: "autoformat",
      label: t("md.settings"),
      icon: FileText,
      desc: t("md.description"),
    },
    {
      key: "shortcuts",
      label: t("settings.tab.shortcuts"),
      icon: Keyboard,
      desc: t("settings.tab.shortcutsDesc"),
    },
  ];

  if (import.meta.env.VITE_FILE_SYNC === "true") tabs.push({ key: "sync", label: t("fileSync.title"), icon: RefreshCw, desc: t("desktop.syncDesc") });
  if (window.api.importElectronProfile) {
    tabs.push({ key: "profile", label: t("settings.profile.title"), icon: Download, desc: t("settings.profile.desc") });
  }
  const currentTabInfo = tabs.find((tItem) => tItem.key === activeTab) || tabs[0];

  const panelContent = (
    <div
      ref={panelRef}
      className={`modal-panel settings-panel ${activeTab === "theme" ? "no-shadow theme-tab" : ""} ${
        closing
          ? "animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards"
          : "animate-in fade-in zoom-in-95 duration-150 ease-out"
      }`}
      style={{
        width: "100%",
        maxWidth: isDetached ? "100%" : "940px",
        height: isDetached ? "100%" : "700px",
        maxHeight: isDetached ? "100%" : "92vh",
        padding: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        pointerEvents: "auto",
        borderRadius: isDetached ? 0 : undefined,
        border: isDetached ? "none" : undefined,
        boxShadow: isDetached ? "none" : undefined,
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div
        className="settings-header flex items-center justify-between select-none"
        style={{
          padding: "16px 20px 10px 20px",
          cursor: activeTab === "theme" && !isDetached ? "grab" : "default",
          touchAction: activeTab === "theme" && !isDetached ? "none" : undefined,
        }}
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
        onLostPointerCapture={handleHeaderPointerUp}
      >
        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
            {t("settings.modalTitle")}
          </h2>
          {activeTab === "theme" && !isDetached && (
            <span
              className="text-[11px] text-[var(--text-dim)] flex items-center gap-1 opacity-70 ml-1 cursor-grab"
              title={t("settings.theme.dragHint")}
            >
              <GripHorizontal size={13} />
            </span>
          )}
          {themeStatusMessage && (
            <span className="text-[11px] text-[var(--accent)] font-medium animate-in fade-in duration-150">
              • {themeStatusMessage}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {activeTab === "theme" && (
            <button
              onClick={handleToggleDetach}
              className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
              title={isDetached ? t("settings.theme.attachWindow") : t("settings.theme.detachWindow")}
            >
              {isDetached ? <Minimize2 size={15} /> : <ExternalLink size={15} />}
            </button>
          )}
          <button
            onClick={handleClose}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            title={t("common.close")}
          >
            <X size={15} />
          </button>
        </div>
      </div>

        {/* Body */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left Vertical Tabs */}
          <div
            className="bg-[var(--bg-elevated)] flex flex-col select-none"
            style={{ width: "210px", padding: "12px", flexShrink: 0 }}
          >
            <div
              className="flex flex-col rounded-lg bg-[var(--bg-surface)]"
              style={{ padding: "3px", gap: "3px" }}
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => handleSelectTab(tab.key)}
                    className={`flex items-center rounded-md transition-all border text-left text-[12.5px] font-medium ${
                      isActive
                        ? "bg-[var(--bg-base)] text-[var(--text-primary)] shadow-xs border-[var(--border-default)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border-transparent"
                    }`}
                    style={{ padding: "8px 12px", gap: "10px" }}
                  >
                    <Icon
                      size={15}
                      className={isActive ? "text-[var(--accent)]" : "text-[var(--text-dim)]"}
                    />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Content Area (Rounded window matching the app's editor container) */}
          <div
            className="flex-1 flex flex-col overflow-hidden bg-[var(--bg-elevated)]"
            style={{ padding: "0 12px 12px 0" }}
          >
            <div
              className="settings-scroll flex-1 overflow-y-auto rounded-xl border border-[var(--border-default)] shadow-xs bg-[var(--bg-base)] flex flex-col relative isolate"
              style={{ backgroundClip: "padding-box", padding: "18px 24px" }}
            >
              <div className="select-none" style={{ marginBottom: "16px" }}>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  {currentTabInfo.label}
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {currentTabInfo.desc}
                </p>
              </div>

              {/* TAB: THEME SETTINGS & EDITOR */}
              {activeTab === "theme" && (
                <div className="flex flex-col select-none" style={{ gap: "20px" }}>
                  {/* Mode Selector */}
                  <div>
                    <div
                      className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
                      style={{ marginBottom: "8px" }}
                    >
                      {t("settings.theme.activeMode")}
                    </div>
                    <div
                      className="flex items-center bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-xl"
                      style={{ padding: "4px", gap: "4px" }}
                    >
                      <button
                        onClick={() => setThemeMode('light')}
                        className={`flex-1 flex items-center justify-center rounded-lg text-[13px] font-medium cursor-pointer ${
                          state.theme === 'light'
                            ? 'bg-[var(--bg-base)] text-[var(--text-primary)] shadow-xs border border-[var(--border-default)]'
                            : 'text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
                        }`}
                        style={{ padding: "8px 12px", gap: "8px" }}
                      >
                        <Sun size={15} className={state.theme === 'light' ? 'text-amber-500' : ''} />
                        <span>{t('settings.theme.dayTheme')}</span>
                      </button>
                      <button
                        onClick={() => setThemeMode('dark')}
                        className={`flex-1 flex items-center justify-center rounded-lg text-[13px] font-medium cursor-pointer ${
                          state.theme === 'dark'
                            ? 'bg-[var(--bg-base)] text-[var(--text-primary)] shadow-xs border border-[var(--border-default)]'
                            : 'text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
                        }`}
                        style={{ padding: "8px 12px", gap: "8px" }}
                      >
                        <Moon size={15} className={state.theme === 'dark' ? 'text-indigo-400' : ''} />
                        <span>{t('settings.theme.nightTheme')}</span>
                      </button>
                      <button
                        onClick={() => setThemeMode('system')}
                        className={`flex-1 flex items-center justify-center rounded-lg text-[13px] font-medium cursor-pointer ${
                          state.theme === 'system'
                            ? 'bg-[var(--bg-base)] text-[var(--text-primary)] shadow-xs border border-[var(--border-default)]'
                            : 'text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
                        }`}
                        style={{ padding: "8px 12px", gap: "8px" }}
                      >
                        <Laptop size={15} className={state.theme === 'system' ? 'text-[var(--accent)]' : ''} />
                        <span>{t('settings.theme.systemTheme')}</span>
                      </button>
                    </div>
                  </div>

                  {/* 1. Built-in Themes */}
                  <div>
                    <div
                      className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
                      style={{ marginBottom: "8px" }}
                    >
                      {t("settings.theme.builtIn")}
                    </div>
                    <div
                      className="flex flex-col rounded-xl bg-[var(--bg-surface)] overflow-hidden"
                      style={{ padding: "4px" }}
                    >
                      {BUILTIN_THEMES.map((theme) => {
                        const bTheme = localizeTheme(theme, t);
                        const isDay = state.lightThemeId === bTheme.id;
                        const isNight = state.darkThemeId === bTheme.id;
                        const isEditing = draftTheme.id === bTheme.id;
                        return (
                          <div
                            key={bTheme.id}
                            onClick={() => {
                              setDraftTheme(bTheme);
                              if (bTheme.baseTheme === 'light') {
                                setLightThemeId(bTheme.id);
                              } else {
                                setDarkThemeId(bTheme.id);
                              }
                            }}
                            className={`flex items-center justify-between rounded-lg cursor-pointer hover:bg-[var(--bg-hover)] ${
                              isEditing ? 'bg-[var(--bg-hover)]/60' : ''
                            }`}
                            style={{ padding: "8px 12px" }}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className="w-3.5 h-3.5 rounded-full border border-black/10 shadow-xs flex-shrink-0"
                                style={{ backgroundColor: bTheme.colors.bgBase, backgroundImage: getThemeEditorSwatch(bTheme) }}
                              />
                              <span className="text-[13px] text-[var(--text-primary)] font-medium truncate">
                                {bTheme.name}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLightThemeId(bTheme.id);
                                  setDraftTheme(bTheme);
                                }}
                                title={t("settings.theme.selectDay")}
                                className={`flex items-center justify-center w-7 h-7 rounded-lg cursor-pointer ${
                                  isDay
                                    ? "bg-amber-500/15 border border-amber-500/40 text-amber-500 shadow-xs"
                                    : "text-[var(--text-dim)] hover:text-amber-500 hover:bg-[var(--bg-hover)] border border-transparent"
                                }`}
                              >
                                <Sun size={15} strokeWidth={isDay ? 2.5 : 2} />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDarkThemeId(bTheme.id);
                                  setDraftTheme(bTheme);
                                }}
                                title={t("settings.theme.selectNight")}
                                className={`flex items-center justify-center w-7 h-7 rounded-lg cursor-pointer ${
                                  isNight
                                    ? "bg-indigo-500/15 border border-indigo-500/40 text-indigo-400 shadow-xs"
                                    : "text-[var(--text-dim)] hover:text-indigo-400 hover:bg-[var(--bg-hover)] border border-transparent"
                                }`}
                              >
                                <Moon size={14} strokeWidth={isNight ? 2.5 : 2} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Custom Themes List */}
                  <div>
                    <div
                      className="flex items-center justify-between"
                      style={{ marginBottom: "8px" }}
                    >
                      <span className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        {t("settings.theme.custom")}
                      </span>
                      <button
                        onClick={handleImportThemes}
                        className="flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                      >
                        <Upload size={13} />
                        <span>{t("settings.theme.import")}</span>
                      </button>
                    </div>

                    <div
                      className="flex flex-col rounded-xl bg-[var(--bg-surface)] overflow-hidden"
                      style={{ padding: "4px" }}
                    >
                      {state.customThemes.length === 0 ? (
                        <div
                          className="text-center text-[12px] text-[var(--text-dim)]"
                          style={{ padding: "16px 12px" }}
                        >
                          {t("settings.theme.noCustomThemes")}
                        </div>
                      ) : (
                        state.customThemes.map((cTheme) => {
                          const isDay = state.lightThemeId === cTheme.id;
                          const isNight = state.darkThemeId === cTheme.id;
                          const isEditing = draftTheme.id === cTheme.id;
                          return (
                            <div
                              key={cTheme.id}
                              className={`flex items-center justify-between rounded-lg hover:bg-[var(--bg-hover)] group cursor-pointer ${
                                isEditing ? 'bg-[var(--bg-hover)]/60' : ''
                              }`}
                              style={{ padding: "8px 12px" }}
                              onClick={() => {
                                setDraftTheme({ ...cTheme });
                                if (cTheme.baseTheme === 'light') {
                                  setLightThemeId(cTheme.id);
                                } else {
                                  setDarkThemeId(cTheme.id);
                                }
                              }}
                            >
                              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                                <div
                                  className="w-3.5 h-3.5 rounded-full border border-black/10 shadow-xs shrink-0"
                                  style={{ backgroundColor: cTheme.colors.bgBase, backgroundImage: getThemeEditorSwatch(cTheme) }}
                                />
                                <span className="text-[13px] text-[var(--text-primary)] font-medium truncate">
                                  {cTheme.name}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setLightThemeId(cTheme.id);
                                    setDraftTheme({ ...cTheme });
                                  }}
                                  title={t("settings.theme.selectDay")}
                                  className={`flex items-center justify-center w-7 h-7 rounded-lg cursor-pointer ${
                                    isDay
                                      ? "bg-amber-500/15 border border-amber-500/40 text-amber-500 shadow-xs"
                                      : "text-[var(--text-dim)] hover:text-amber-500 hover:bg-[var(--bg-hover)] border border-transparent"
                                  }`}
                                >
                                  <Sun size={15} strokeWidth={isDay ? 2.5 : 2} />
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDarkThemeId(cTheme.id);
                                    setDraftTheme({ ...cTheme });
                                  }}
                                  title={t("settings.theme.selectNight")}
                                  className={`flex items-center justify-center w-7 h-7 rounded-lg cursor-pointer ${
                                    isNight
                                      ? "bg-indigo-500/15 border border-indigo-500/40 text-indigo-400 shadow-xs"
                                      : "text-[var(--text-dim)] hover:text-indigo-400 hover:bg-[var(--bg-hover)] border border-transparent"
                                  }`}
                                >
                                  <Moon size={14} strokeWidth={isNight ? 2.5 : 2} />
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteTheme(cTheme);
                                  }}
                                  className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--text-dim)] hover:text-red-400 hover:bg-red-500/10 ml-1"
                                  title={t("common.delete")}
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* 3. Theme Editor */}
                  <div>
                    <div
                      className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
                      style={{ marginBottom: "8px" }}
                    >
                      {t("settings.theme.editor")}
                    </div>

                    <div
                      className="flex flex-col rounded-xl bg-[var(--bg-surface)] overflow-hidden"
                      style={{ padding: "12px", gap: "12px" }}
                    >
                      {/* Theme Name input */}
                      <div>
                        <div className="text-[11px] text-[var(--text-dim)] mb-1">
                          {t("settings.theme.themeName")}
                        </div>
                        <input
                          type="text"
                          value={draftTheme.name}
                          onChange={(e) =>
                            setDraftTheme((prev) => ({ ...prev, name: e.target.value }))
                          }
                          placeholder={t("settings.theme.themeNamePlaceholder")}
                          className="w-full rounded-lg bg-[var(--bg-base)] border border-[var(--border-default)] text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                          style={{ padding: "7px 12px" }}
                        />
                        {(draftTheme.isBuiltin || draftTheme.id === "dark" || draftTheme.id === "light") && (
                          <div className="text-[11px] text-[var(--text-muted)] mt-1 opacity-80">
                            {t("settings.theme.cantOverwriteBuiltin")}
                          </div>
                        )}
                      </div>

                      {/* Category Selector Tabs */}
                      <div
                        className="flex flex-wrap rounded-lg bg-[var(--bg-base)]"
                        style={{ padding: "3px", gap: "3px" }}
                      >
                        {[
                          { key: "ui" as ThemeCategory, label: t("settings.theme.groupUi"), icon: Layout },
                          { key: "editor" as ThemeCategory, label: t("settings.theme.groupEditor"), icon: FileText },
                          { key: "code" as ThemeCategory, label: t("settings.theme.groupCode"), icon: Code2 },
                          { key: "tables" as ThemeCategory, label: t("settings.theme.groupTables"), icon: Table },
                          { key: "typography" as ThemeCategory, label: t("settings.theme.groupTypography"), icon: Type },
                          { key: "appearance" as ThemeCategory, label: t("settings.theme.groupAppearance"), icon: Sparkles },
                        ].map((cat) => {
                          const Icon = cat.icon;
                          const isCatActive = activeThemeCategory === cat.key;
                          return (
                            <button
                              key={cat.key}
                              aria-pressed={isCatActive}
                              onClick={() => setActiveThemeCategory(cat.key)}
                              className={`flex-auto flex items-center justify-center gap-1.5 rounded-md text-[11.5px] font-medium transition-all ${
                                isCatActive
                                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                                  : "text-[var(--text-dim)] hover:text-[var(--text-secondary)]"
                              }`}
                              style={{ padding: "6px 8px" }}
                            >
                              <Icon size={13} />
                              <span>{cat.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Category: UI Colors */}
                      {activeThemeCategory === "ui" && (
                        <div className="grid grid-cols-2 gap-2" style={{ maxHeight: "240px", overflowY: "auto", paddingRight: "4px" }}>
                          {[
                            { key: "bgBase" as keyof ThemeColors, label: t("settings.theme.bgBase") },
                            { key: "bgSurface" as keyof ThemeColors, label: t("settings.theme.bgSurface") },
                            { key: "bgElevated" as keyof ThemeColors, label: t("settings.theme.bgElevated") },
                            { key: "bgHover" as keyof ThemeColors, label: t("settings.theme.bgHover") },
                            { key: "bgActive" as keyof ThemeColors, label: t("settings.theme.bgActive") },
                            { key: "bgInput" as keyof ThemeColors, label: t("settings.theme.bgInput") },
                            { key: "borderDefault" as keyof ThemeColors, label: t("settings.theme.borderDefault") },
                            { key: "borderStrong" as keyof ThemeColors, label: t("settings.theme.borderStrong") },
                            { key: "textPrimary" as keyof ThemeColors, label: t("settings.theme.textPrimary") },
                            { key: "textSecondary" as keyof ThemeColors, label: t("settings.theme.textSecondary") },
                            { key: "textMuted" as keyof ThemeColors, label: t("settings.theme.textMuted") },
                            { key: "textDim" as keyof ThemeColors, label: t("settings.theme.textDim") },
                            { key: "menuHoverBg" as keyof ThemeColors, label: t("settings.theme.menuHoverBg") },
                            { key: "accent" as keyof ThemeColors, label: t("settings.theme.accent") },
                            { key: "accentHover" as keyof ThemeColors, label: t("settings.theme.accentHover") },
                            { key: "textDanger" as keyof ThemeColors, label: t("settings.theme.textDanger") },
                          ].map((c) => (
                            <ColorControl
                              key={c.key}
                              label={c.label}
                              value={draftTheme.colors[c.key]}
                              onChange={(val) => handleUpdateDraftColor(c.key, val)}
                            />
                          ))}
                          {([
                            ['editor', 'settings.theme.editorGradient'],
                            ['panels', 'settings.theme.panelGradient'],
                          ] as const).map(([key, label]) => (
                            <label key={key} className="col-span-2 flex flex-col gap-1 text-[11.5px] text-[var(--text-secondary)]">
                              {t(label)}
                              <input
                                type="text"
                                value={draftTheme.backgrounds?.[key] ?? ''}
                                placeholder="linear-gradient(…)"
                                onChange={(e) => {
                                  const value = e.target.value;
                                  const next = { ...draftTheme, backgrounds: { ...draftTheme.backgrounds, [key]: value } };
                                  setDraftTheme(next);
                                  applyLiveTheme(next);
                                }}
                                className="w-full rounded-md bg-[var(--bg-base)] border border-[var(--border-default)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)]"
                              />
                            </label>
                          ))}
                        </div>
                      )}

                      {/* Category: Editor Colors */}
                      {activeThemeCategory === "editor" && (
                        <div className="grid grid-cols-2 gap-2" style={{ maxHeight: "240px", overflowY: "auto", paddingRight: "4px" }}>
                          {[
                            { key: "editorText" as keyof ThemeColors, label: t("settings.theme.editorText") },
                            { key: "editorCaret" as keyof ThemeColors, label: t("settings.theme.editorCaret") },
                            { key: "editorSelection" as keyof ThemeColors, label: t("settings.theme.editorSelection") },
                            { key: "editorHeading" as keyof ThemeColors, label: t("settings.theme.editorHeading") },
                            { key: "editorLink" as keyof ThemeColors, label: t("settings.theme.editorLink") },
                            { key: "editorSyntax" as keyof ThemeColors, label: t("settings.theme.editorSyntax") },
                            { key: "editorHr" as keyof ThemeColors, label: t("settings.theme.editorHr") },
                            { key: "editorStrike" as keyof ThemeColors, label: t("settings.theme.editorStrike") },
                            { key: "editorCodeBg" as keyof ThemeColors, label: t("settings.theme.editorCodeBg") },
                            { key: "editorCodeText" as keyof ThemeColors, label: t("settings.theme.editorCodeText") },
                            { key: "editorMarkBg" as keyof ThemeColors, label: t("settings.theme.editorMarkBg") },
                            { key: "editorMarkText" as keyof ThemeColors, label: t("settings.theme.editorMarkText") },
                            { key: "editorBlockquoteBorder" as keyof ThemeColors, label: t("settings.theme.editorBlockquoteBorder") },
                            { key: "editorBlockquoteText" as keyof ThemeColors, label: t("settings.theme.editorBlockquoteText") },
                            { key: "editorBlockquoteBg" as keyof ThemeColors, label: t("settings.theme.editorBlockquoteBg") },
                          ].map((c) => (
                            <ColorControl
                              key={c.key}
                              label={c.label}
                              value={draftTheme.colors[c.key]}
                              onChange={(val) => handleUpdateDraftColor(c.key, val)}
                            />
                          ))}
                        </div>
                      )}

                      {/* Category: Code & Syntax Highlighting */}
                      {activeThemeCategory === "code" && (
                        <div className="grid grid-cols-2 gap-2" style={{ maxHeight: "240px", overflowY: "auto", paddingRight: "4px" }}>
                          {[
                            { key: "codeblockBg" as keyof ThemeColors, label: t("settings.theme.codeblockBg") },
                            { key: "codeblockBorder" as keyof ThemeColors, label: t("settings.theme.codeblockBorder") },
                            { key: "codeblockText" as keyof ThemeColors, label: t("settings.theme.codeblockText") },
                            { key: "codeblockLang" as keyof ThemeColors, label: t("settings.theme.codeblockLang") },
                            { key: "hljsKeyword" as keyof ThemeColors, label: t("settings.theme.hljsKeyword") },
                            { key: "hljsString" as keyof ThemeColors, label: t("settings.theme.hljsString") },
                            { key: "hljsTitle" as keyof ThemeColors, label: t("settings.theme.hljsTitle") },
                            { key: "hljsNumber" as keyof ThemeColors, label: t("settings.theme.hljsNumber") },
                            { key: "hljsComment" as keyof ThemeColors, label: t("settings.theme.hljsComment") },
                          ].map((c) => (
                            <ColorControl
                              key={c.key}
                              label={c.label}
                              value={draftTheme.colors[c.key]}
                              onChange={(val) => handleUpdateDraftColor(c.key, val)}
                            />
                          ))}
                        </div>
                      )}

                      {/* Category: Tables */}
                      {activeThemeCategory === "tables" && (
                        <div className="grid grid-cols-2 gap-2" style={{ maxHeight: "240px", overflowY: "auto", paddingRight: "4px" }}>
                          {[
                            { key: "tableBorder" as keyof ThemeColors, label: t("settings.theme.tableBorder") },
                            { key: "tableHeaderBg" as keyof ThemeColors, label: t("settings.theme.tableHeaderBg") },
                            { key: "tableHeaderText" as keyof ThemeColors, label: t("settings.theme.tableHeaderText") },
                            { key: "tableCellBg" as keyof ThemeColors, label: t("settings.theme.tableCellBg") },
                            { key: "tableCellText" as keyof ThemeColors, label: t("settings.theme.tableCellText") },
                            { key: "tableEvenBg" as keyof ThemeColors, label: t("settings.theme.tableEvenBg") },
                            { key: "tableSelected" as keyof ThemeColors, label: t("settings.theme.tableSelected") },
                          ].map((c) => (
                            <ColorControl
                              key={c.key}
                              label={c.label}
                              value={draftTheme.colors[c.key]}
                              onChange={(val) => handleUpdateDraftColor(c.key, val)}
                            />
                          ))}
                        </div>
                      )}

                      {activeThemeCategory === "appearance" && (
                        <div className="flex max-h-60 flex-col gap-3 overflow-y-auto" style={{ paddingInlineEnd: "4px" }}>
                          <div className="grid grid-cols-2 gap-2">
                            {appearanceToggles.map(key => (
                              <label
                                key={key}
                                className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-default)] text-[11.5px]"
                                style={{ padding: "6px 8px" }}
                              >
                                <input
                                  type="checkbox"
                                  className="shrink-0 cursor-pointer accent-[var(--accent)]"
                                  checked={draftTheme.appearance?.[key] ?? false}
                                  onChange={(e) => handleUpdateDraftAppearance(key, e.target.checked)}
                                />
                                {t(`settings.theme.appearance.${key}`)}
                              </label>
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            {([
                              "spellingColor", "taskColor",
                              ...(draftTheme.appearance?.outlinedTabs
                                ? ["tabBackground", "tabHover", "tabBorder", "tabActiveBackground", "tabActiveBorder"] as const
                                : []),
                              ...(draftTheme.appearance?.ruledPaper ? ["ruleColor"] as const : []),
                            ] as const).map(key => (
                              <ColorControl
                                key={key}
                                label={t(`settings.theme.appearance.${key}`)}
                                value={draftTheme.appearance?.[key] ?? ""}
                                placeholder={t("settings.theme.appearance.defaultColor")}
                                onChange={(value) => handleUpdateDraftAppearance(key, value || undefined)}
                              />
                            ))}
                          </div>
                          {draftTheme.appearance?.ruledPaper && (
                            <label className="flex flex-col gap-1 text-[11.5px]">
                              <span className="flex justify-between">
                                {t("settings.theme.appearance.ruleGap")}
                                <span>{draftTheme.appearance.ruleGap ?? 36}%</span>
                              </span>
                              <input
                                type="range"
                                min={0}
                                max={60}
                                value={draftTheme.appearance.ruleGap ?? 36}
                                onChange={(e) => handleUpdateDraftAppearance("ruleGap", Number(e.target.value))}
                                className="w-full accent-[var(--accent)]"
                              />
                            </label>
                          )}
                        </div>
                      )}

                      {activeThemeCategory === "typography" && (
                        <div className="flex flex-col gap-3" style={{ maxHeight: "240px", overflowY: "auto", paddingRight: "4px" }}>
                          {/* UI Font */}
                          <div>
                            <div className="text-[11px] text-[var(--text-dim)] mb-1">
                              {t("settings.theme.fontUi")}
                            </div>
                            <select
                              value={draftTheme.typography.fontFamilyUi}
                              onChange={(e) => handleUpdateDraftTypography("fontFamilyUi", e.target.value)}
                              className="w-full rounded-lg bg-[var(--bg-base)] border border-[var(--border-default)] text-[12.5px] text-[var(--text-primary)] outline-none"
                              style={{ padding: "6px 10px" }}
                            >
                              <option value="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">Inter (Default)</option>
                              <option value="'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif">Segoe UI</option>
                              <option value="'Segoe UI', Tahoma, Arial, sans-serif">Segoe UI / Tahoma</option>
                              <option value="'Trebuchet MS', Arial, sans-serif">Trebuchet MS</option>
                              <option value="'Roboto', sans-serif">Roboto</option>
                              <option value="system-ui, -apple-system, sans-serif">System UI</option>
                            </select>
                          </div>

                          {/* Editor Font */}
                          <div>
                            <div className="text-[11px] text-[var(--text-dim)] mb-1">
                              {t("settings.theme.fontEditor")}
                            </div>
                            <select
                              value={draftTheme.typography.fontFamilyEditor}
                              onChange={(e) => handleUpdateDraftTypography("fontFamilyEditor", e.target.value)}
                              className="w-full rounded-lg bg-[var(--bg-base)] border border-[var(--border-default)] text-[12.5px] text-[var(--text-primary)] outline-none"
                              style={{ padding: "6px 10px" }}
                            >
                              <option value="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">Inter (Sans-Serif)</option>
                              <option value="'Georgia', serif">Georgia (Serif)</option>
                              <option value="'Merriweather', serif">Merriweather (Serif)</option>
                              <option value="'Lora', serif">Lora (Serif)</option>
                              <option value="'PT Serif', serif">PT Serif (Serif)</option>
                              <option value="'PT Sans', sans-serif">PT Sans</option>
                              <option value="'Caveat', 'Segoe Print', 'Bradley Hand', cursive">Caveat</option>
                              <option value="'Segoe UI', Tahoma, Arial, sans-serif">Segoe UI / Tahoma</option>
                              <option value="'Trebuchet MS', Arial, sans-serif">Trebuchet MS</option>
                            </select>
                          </div>

                          {/* Code Font */}
                          <div>
                            <div className="text-[11px] text-[var(--text-dim)] mb-1">
                              {t("settings.theme.fontCode")}
                            </div>
                            <select
                              value={draftTheme.typography.fontFamilyCode}
                              onChange={(e) => handleUpdateDraftTypography("fontFamilyCode", e.target.value)}
                              className="w-full rounded-lg bg-[var(--bg-base)] border border-[var(--border-default)] text-[12.5px] text-[var(--text-primary)] outline-none"
                              style={{ padding: "6px 10px" }}
                            >
                              <option value="'Fira Code', 'Consolas', 'Monaco', 'Courier New', monospace">Fira Code</option>
                              <option value="'JetBrains Mono', monospace">JetBrains Mono</option>
                              <option value="'Consolas', monospace">Consolas</option>
                              <option value="'Courier New', monospace">Courier New</option>
                            </select>
                          </div>

                          {/* Editor Font Size & Line Height */}
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <div className="flex items-center justify-between text-[11px] text-[var(--text-dim)] mb-1">
                                <span>{t("settings.theme.fontSize")}</span>
                                <span className="font-mono text-[var(--text-secondary)]">{draftTheme.typography.fontSizeEditor}px</span>
                              </div>
                              <input
                                type="range"
                                min={12}
                                max={24}
                                step={0.5}
                                value={draftTheme.typography.fontSizeEditor}
                                onChange={(e) => handleUpdateDraftTypography("fontSizeEditor", Number(e.target.value))}
                                className="w-full accent-[var(--accent)]"
                              />
                            </div>

                            <div>
                              <div className="flex items-center justify-between text-[11px] text-[var(--text-dim)] mb-1">
                                <span>{t("settings.theme.lineHeight")}</span>
                                <span className="font-mono text-[var(--text-secondary)]">{draftTheme.typography.lineHeightEditor}</span>
                              </div>
                              <input
                                type="range"
                                min={1.2}
                                max={2.2}
                                step={0.05}
                                value={draftTheme.typography.lineHeightEditor}
                                onChange={(e) => handleUpdateDraftTypography("lineHeightEditor", Number(e.target.value))}
                                className="w-full accent-[var(--accent)]"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Action Buttons */}
                      <div
                        className="flex items-center justify-between gap-2"
                        style={{ marginTop: "8px" }}
                      >
                        <div className="flex items-center gap-2">
                          <button
                            onClick={handleSaveTheme}
                            className="flex items-center gap-1.5 rounded-lg bg-[var(--accent)] text-white text-[12px] font-medium hover:opacity-90 transition-all shadow-xs cursor-pointer"
                            style={{ padding: "6px 14px" }}
                          >
                            <Save size={13} />
                            <span>{t("settings.theme.save")}</span>
                          </button>
                          <button
                            onClick={handleResetTheme}
                            className="flex items-center gap-1.5 rounded-lg bg-[var(--bg-hover)] text-[var(--text-secondary)] text-[12px] font-medium hover:bg-[var(--bg-active)] transition-all cursor-pointer"
                            style={{ padding: "6px 12px" }}
                          >
                            <RotateCcw size={13} />
                            <span>{t("settings.theme.reset")}</span>
                          </button>
                        </div>

                        <button
                          onClick={handleExportTheme}
                          className="flex items-center gap-1.5 rounded-lg bg-[var(--bg-hover)] text-[var(--text-secondary)] text-[12px] font-medium hover:bg-[var(--bg-active)] transition-all cursor-pointer"
                          style={{ padding: "6px 12px" }}
                        >
                          <Download size={13} />
                          <span>{t("settings.theme.export")}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: LANGUAGE & DICTIONARIES */}
              {activeTab === "language" && (
                <div className="flex flex-col select-none" style={{ gap: "20px" }}>
                  {/* 1. Interface Language */}
                  <div>
                    <div
                      className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
                      style={{ marginBottom: "8px" }}
                    >
                      {t("settings.language.uiLanguage")}
                    </div>
                    <div
                      className="flex flex-col rounded-xl bg-[var(--bg-surface)] overflow-hidden"
                      style={{ padding: "4px" }}
                    >
                      {[
                        { key: "ru" as Locale, label: "Русский" },
                        { key: "en" as Locale, label: "English" },
                      ].map((item) => {
                        const isSelected = state.language === item.key;
                        return (
                          <div
                            key={item.key}
                            onClick={() => setLanguage(item.key)}
                            className="flex items-center justify-between rounded-lg cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                            style={{ padding: "9px 14px" }}
                          >
                            <span className="text-[13px] text-[var(--text-primary)] font-medium">
                              {item.label}
                            </span>
                            <div
                              className={`w-4 h-4 rounded-full border flex items-center justify-center transition-colors ${
                                isSelected
                                  ? "bg-[var(--accent)] border-[var(--accent)] text-white"
                                  : "border-[var(--border-strong)] bg-[var(--bg-base)]"
                              }`}
                            >
                              {isSelected && <Check size={11} strokeWidth={3} />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Spellcheck Dictionaries */}
                  <div>
                    <div
                      className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
                      style={{ marginBottom: "8px" }}
                    >
                      {t("settings.language.dictionaries")}
                    </div>
                    <div
                      className="flex flex-col rounded-xl bg-[var(--bg-surface)] overflow-hidden"
                      style={{ padding: "4px" }}
                    >
                      {[
                        { code: "ru-RU", label: t("settings.language.dictRussian") },
                        { code: "en-US", label: t("settings.language.dictEnglish") },
                      ].map((dict) => {
                        const isEnabled = spellcheckLangs.includes(dict.code);
                        return (
                          <div
                            key={dict.code}
                            onClick={() => handleToggleDictLang(dict.code)}
                            className="flex items-center justify-between rounded-lg cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                            style={{ padding: "9px 14px" }}
                          >
                            <span className="text-[13px] text-[var(--text-primary)] font-medium">
                              {dict.label}
                            </span>
                            <div
                              className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors ${
                                isEnabled
                                  ? "bg-[var(--accent)] border-[var(--accent)] text-white"
                                  : "border-[var(--border-strong)] bg-[var(--bg-base)]"
                              }`}
                            >
                              {isEnabled && <Check size={11} strokeWidth={3} />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 3. Custom Dictionary */}
                  <div>
                    <div
                      className="flex items-center justify-between"
                      style={{ marginBottom: "8px" }}
                    >
                      <span className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        {t("settings.language.customDictionary")}
                      </span>
                      {customWords.length > 0 && (
                        <span className="text-[11.5px] text-[var(--text-dim)]">
                          {newWordInput.trim()
                            ? `${filteredWords.length} / ${customWords.length}`
                            : customWords.length}
                        </span>
                      )}
                    </div>

                    {/* Search & Add word input bar */}
                    <div
                      className="flex items-center gap-2 rounded-xl bg-[var(--bg-surface)]"
                      style={{ padding: "6px 8px 6px 12px", marginBottom: "8px" }}
                    >
                      <input
                        type="text"
                        value={newWordInput}
                        onChange={(e) => setNewWordInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !isWordAlreadyAdded) {
                            e.preventDefault();
                            handleAddCustomWord();
                          }
                        }}
                        placeholder={t("settings.language.addWordPlaceholder")}
                        className="flex-1 bg-transparent border-none outline-none text-[13px] text-[var(--text-primary)] placeholder-[var(--text-dim)]"
                      />
                      {newWordInput && (
                        <button
                          onClick={() => setNewWordInput("")}
                          className="text-[var(--text-dim)] hover:text-[var(--text-primary)] transition-colors p-1"
                          title={t("common.clear")}
                        >
                          <X size={14} />
                        </button>
                      )}
                      <button
                        onClick={handleAddCustomWord}
                        disabled={!newWordInput.trim() || isWordAlreadyAdded}
                        className={`flex items-center gap-1 text-[12px] font-medium rounded-lg transition-all ${
                          isWordAlreadyAdded
                            ? "bg-[var(--bg-hover)] text-[var(--text-dim)] cursor-not-allowed opacity-75"
                            : newWordInput.trim()
                            ? "bg-[var(--accent)] text-white hover:opacity-90 shadow-xs cursor-pointer"
                            : "bg-[var(--bg-hover)] text-[var(--text-dim)] cursor-not-allowed opacity-60"
                        }`}
                        style={{ padding: "6px 12px" }}
                      >
                        {isWordAlreadyAdded ? (
                          <>
                            <Check size={14} className="text-green-400" />
                            <span>{t("settings.language.alreadyInDict")}</span>
                          </>
                        ) : (
                          <>
                            <Plus size={14} />
                            <span>{t("settings.language.addWord")}</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Custom words list with live search filtering */}
                    <div
                      className="flex flex-col rounded-xl bg-[var(--bg-surface)] max-h-44 overflow-y-auto"
                      style={{ padding: "4px" }}
                    >
                      {customWords.length === 0 ? (
                        <div
                          className="text-center text-[12px] text-[var(--text-dim)]"
                          style={{ padding: "16px 12px" }}
                        >
                          {t("settings.language.noCustomWords")}
                        </div>
                      ) : filteredWords.length === 0 ? (
                        <div
                          className="text-center text-[12px] text-[var(--text-dim)]"
                          style={{ padding: "16px 12px" }}
                        >
                          {t("settings.language.wordNotFoundInDict")}
                        </div>
                      ) : (
                        filteredWords.map((word) => (
                          <div
                            key={word}
                            className="flex items-center justify-between rounded-lg transition-colors hover:bg-[var(--bg-hover)] group"
                            style={{ padding: "7px 12px" }}
                          >
                            <span className="text-[13px] text-[var(--text-primary)] font-mono select-text">
                              {word}
                            </span>
                            <button
                              onClick={() => handleRemoveCustomWord(word)}
                              className="w-6 h-6 flex items-center justify-center rounded text-[var(--text-dim)] hover:text-red-400 hover:bg-red-500/10 transition-colors"
                              title={t("common.delete")}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: KEYBOARD SHORTCUTS */}
              {activeTab === "sync" && (desktopSync?.settings ?? <p>{t("desktop.accounts")}</p>)}
              {activeTab === "autoformat" && <AutoformatSettings t={t} />}
              {activeTab === "shortcuts" && <ShortcutSettings />}
              {activeTab === "profile" && (
                <div className="flex flex-col items-start gap-4 text-sm">
                  <p>{t("settings.profile.info")}</p>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={includeHistory} disabled={migration === "busy"}
                      onChange={event => { setIncludeHistory(event.target.checked); setMigration("idle"); }} />
                    {t("settings.profile.history")}
                  </label>
                  <button className="rounded-md border border-[var(--border-default)] px-4 py-2 hover:bg-[var(--bg-hover)] disabled:opacity-60"
                    disabled={migration === "busy" || migration === "done"} onClick={importProfile}>
                    {t("settings.profile.import")}
                  </button>
                  {migration !== "idle" && <p role="status">{t(`settings.profile.${migration}`)}</p>}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
  );

  if (isDetached && pipWindow) {
    return createPortal(panelContent, pipWindow.document.body);
  }

  return (
    <div
      className={`modal-overlay settings-overlay ${activeTab === "theme" ? "no-blur" : ""} ${
        closing
          ? "animate-out fade-out duration-100 ease-in fill-mode-forwards"
          : "animate-in fade-in duration-150 ease-out"
      }`}
      onMouseDown={handleOverlayMouseDown}
      onClick={handleOverlayClick}
      style={{
        pointerEvents: activeTab === "theme" ? "none" : "auto",
      }}
    >
      {panelContent}
    </div>
  );
}

/** Color Picker row control */
function ColorControl({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (val: string) => void;
}) {
  const colorInputRef = useRef<HTMLInputElement>(null);

  // Convert rgba(...) or named color to hex for the native input if needed
  const hexValue = useMemo(() => {
    if (value && value.startsWith("#")) {
      return value.length === 7 ? value : value.slice(0, 7);
    }
    return "#6c8cff";
  }, [value]);

  return (
    <div
      className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-base)] border border-[var(--border-default)]"
      style={{ padding: "6px 8px" }}
    >
      <span className="text-[11.5px] text-[var(--text-secondary)] truncate flex-1" title={label}>
        {label}
      </span>
      <div className="flex items-center gap-1.5 shrink-0">
        <div
          onClick={() => colorInputRef.current?.click()}
          className="w-5 h-5 rounded-md border border-black/20 shadow-xs cursor-pointer transition-transform hover:scale-105 relative"
          style={{ backgroundColor: value }}
        >
          <input
            ref={colorInputRef}
            type="color"
            aria-label={label}
            value={hexValue}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 opacity-0 cursor-pointer pointer-events-none"
          />
        </div>
        <input
          type="text"
          aria-label={label}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="w-16 bg-transparent border-none outline-none font-mono text-[10.5px] text-[var(--text-primary)] text-right"
        />
      </div>
    </div>
  );
}
