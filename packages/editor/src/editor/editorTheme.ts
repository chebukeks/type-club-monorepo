import { markdownStyles } from './markdownStyles'
/**
 * editorTheme.ts — CSS-стили для ProseMirror-редактора.
 * Все цвета через CSS-переменные для поддержки тем.
 */

export function getEditorStyles(): string {
  return `
${markdownStyles}
/* ==========================================
   Базовые стили ProseMirror
   ========================================== */

.ProseMirror {
  font-family: 'Inter', 'SF Pro Text', -apple-system, sans-serif;
  font-size: var(--editor-font-size, 15px);
  line-height: 1.75;
  overflow-wrap: anywhere;
  color: var(--editor-text);
  padding: 24px calc(48px * var(--doc-scale, 1));
  padding-bottom: 70vh;
  max-width: calc(860px * var(--doc-scale, 1));
  margin: 0 auto;
  outline: none;
  min-height: 100%;
  caret-color: var(--editor-caret);
  box-shadow: inset 1px 0 0 0 var(--border-subtle, rgba(128,128,128,0.12)), inset -1px 0 0 0 var(--border-subtle, rgba(128,128,128,0.12));
}

/* Keep spaces typed next to inline decorations as regular, breakable spaces. */
.ProseMirror[contenteditable="true"] {
  white-space: pre-wrap;
  white-space: break-spaces;
}

/* Проверка орфографии: мгновенное выделение ошибок */
.ProseMirror .spelling-error {
  text-decoration-line: underline;
  text-decoration-style: wavy;
  text-decoration-color: var(--theme-spelling-color, var(--text-danger, #ef4444));
  text-decoration-thickness: 1px;
  text-underline-offset: 2px;
  text-decoration-skip-ink: none;
}

.typewriter-mode .ProseMirror {
  padding-top: 70vh;
  padding-bottom: 70vh;
}

.ProseMirror.preview-mode {
  padding-top: 24px;
  padding-bottom: 24px;
}

/* Нейтрализация внутрисепараторных <img> элементов ProseMirror в Chromium */
.ProseMirror-separator {
  display: inline !important;
  width: 0 !important;
  height: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  vertical-align: baseline !important;
  line-height: 0 !important;
  font-size: 0 !important;
  pointer-events: none !important;
}

/* ==========================================
   Suggestion Mode Styles
/* ==========================================
   Режим предложений (Suggestion Mode)
   ========================================== */

.suggestion-insert {
  background-color: rgba(59, 130, 246, 0.15);
  color: var(--sug-color, #3b82f6);
  border-bottom: 2px solid var(--sug-color, #3b82f6);
  text-decoration: none;
  padding: 1px 2px;
  border-radius: 2px;
}

.suggestion-delete {
  background-color: rgba(239, 68, 68, 0.15);
  color: var(--sug-color, #ef4444);
  text-decoration: line-through;
  text-decoration-color: var(--sug-color, #ef4444);
  padding: 1px 2px;
  border-radius: 2px;
  opacity: 0.8;
}

.suggestion-note,
.suggestion-note-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  vertical-align: 1px;
  background: #fef3c7;
  color: #d97706;
  border: 1px solid #fde68a;
  border-radius: 50%;
  margin: 0 4px;
  cursor: pointer;
  box-shadow: 0 1px 3px rgba(0,0,0,0.08);
  transition: transform 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.suggestion-note svg,
.suggestion-note-badge svg {
  display: block;
  width: 13px;
  height: 13px;
}

.dark .suggestion-note,
.dark .suggestion-note-badge {
  background: rgba(120, 53, 15, 0.4);
  color: #fbbf24;
  border-color: rgba(180, 83, 9, 0.5);
}

.suggestion-note:hover,
.suggestion-note-badge:hover {
  transform: scale(1.15);
  background: #fde68a;
  box-shadow: 0 2px 8px rgba(217, 119, 6, 0.25);
}

/* Custom Speech Bubble Popover for Notes */
.tc-delete-note {
  width: min(400px, 92vw);
  margin: auto;
  padding: 22px 24px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-strong);
  border-radius: 16px;
  box-shadow: 0 16px 40px #0004;
  font-family: inherit;
}
.tc-delete-note::backdrop { background: #0007; backdrop-filter: blur(5px); }
.tc-delete-note header, .tc-delete-note footer { display: flex; align-items: center; gap: 12px; }
.tc-delete-note header { font-size: 15px; line-height: 1.35; }
.tc-delete-note header span {
  padding: 10px;
  background: #ef444418;
  color: var(--text-danger, #ef4444);
  border-radius: 12px;
}
.tc-delete-note p {
  margin: 18px 0;
  padding: 12px 14px;
  font-size: 13px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 30dvh;
  overflow: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  border-radius: 12px;
  color: var(--text-secondary);
}
.tc-delete-note footer { justify-content: flex-end; }
.tc-delete-note button { cursor: pointer; border-radius: 8px; padding: 8px 16px; font-size: 13px; font-weight: 500; }
.tc-delete-note button:hover { background: var(--bg-hover); }
.tc-delete-note button:last-child { background: #dc2626; color: white; }
.tc-delete-note button:last-child:hover { background: #b91c1c; }

.suggestion-note-bubble {
  position: fixed;
  z-index: 99999;
  display: none;
  background: var(--bg-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-default);
  border-radius: 12px;
  padding: 8px 12px;
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.12), 0 8px 10px -6px rgba(0, 0, 0, 0.08);
  width: min(420px, 100vw - 24px);
  max-height: calc(100dvh - 24px);
  overflow: auto;
  font-size: 13px;
  font-family: 'Inter', system-ui, -apple-system, sans-serif;
  animation: fadeInPop 0.12s ease-out;
}

.suggestion-note-bubble > div { max-height: 42dvh; overflow: auto; }
.suggestion-note-bubble textarea {
  display: block;
  width: 100%;
  padding: 10px;
  margin: 8px 0;
  border: 1px solid var(--border-default);
  border-radius: 8px;
  background: var(--bg-base);
  color: inherit;
  font: inherit;
  line-height: 1.5;
  resize: vertical;
}
.suggestion-note-bubble textarea:focus { outline: 1px solid var(--accent); }
.suggestion-note-bubble footer { display: flex; justify-content: flex-end; gap: 6px; }
.suggestion-note-bubble button {
  color: var(--text-secondary);
  cursor: pointer;
  padding: 6px 8px;
  border-radius: 7px;
  font-size: 12px;
}
.suggestion-note-bubble button:hover { background: var(--bg-hover); }
.suggestion-note-bubble button.suggestion-note-save { background: var(--accent); color: var(--bg-base); font-weight: 600; padding-inline: 14px; }
.suggestion-note-bubble button:disabled { opacity: .55; cursor: default; }
.suggestion-note-bubble strong { flex: 1; overflow-wrap: anywhere; }
.suggestion-note-header {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 4px;
}
.suggestion-note-text + .suggestion-note-header { padding-top: 8px; border-top: 1px solid var(--border-default); }

.suggestion-note-author {
  font-size: 11px;
  font-weight: 600;
  color: #d97706;
}

.dark .suggestion-note-author {
  color: #fbbf24;
}

.suggestion-note-delete-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border-radius: 4px;
  background: transparent;
  border: none;
  color: #9ca3af;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.suggestion-note-delete-btn:hover {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
}

.suggestion-note-text {
  white-space: pre-wrap;
  margin-bottom: 12px;
  font-size: 14px;
  line-height: 1.45;
  color: inherit;
  word-break: break-word;
}

figure[data-sug-delete] {
  position: relative;
  outline: 2px dashed #ef4444;
  outline-offset: 4px;
  opacity: 0.7;
}

figure[data-sug-delete]::after {
  content: "Suggested deletion";
  position: absolute;
  top: 8px;
  right: 8px;
  background: #ef4444;
  color: white;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 4px;
  box-shadow: 0 2px 4px rgba(0,0,0,0.2);
}

html[lang="ru"] figure[data-sug-delete]::after,
html[data-lang="ru"] figure[data-sug-delete]::after {
  content: "Предложено удалить";
}

.suggestion-action-popup {
  position: fixed;
  z-index: 99999;
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  border-radius: 10px;
  padding: 5px 8px;
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.15);
  font-family: 'Inter', system-ui, -apple-system, sans-serif;
  font-size: 12px;
  user-select: none;
  animation: fadeInPop 0.12s ease-out;
}

@keyframes fadeInPop {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}

.suggestion-action-info {
  color: var(--text-muted, #6b7280);
  font-size: 12px;
  font-weight: 500;
  padding: 0 4px;
  white-space: nowrap;
}

.dark .suggestion-action-info {
  color: #9ca3af;
}

.suggestion-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.suggestion-action-btn.accept {
  background: var(--accent);
  color: #ffffff;
}
.suggestion-action-btn.accept:hover {
  background: var(--accent-hover);
}

.suggestion-action-btn.reject {
  background: var(--bg-hover);
  color: var(--text-secondary);
}
.suggestion-action-btn.reject:hover {
  background: var(--bg-active);
  color: var(--text-primary);
}

/* ==========================================
   Preview Mode / Reader View
   - Unaccepted insertions are completely HIDDEN from reader
   - Unaccepted deletions are rendered as NORMAL UNTOUCHED TEXT
   - Suggestion notes are completely HIDDEN from reader
   ========================================== */
.ProseMirror.preview-mode .suggestion-insert,
.preview-mode .suggestion-insert {
  display: none !important;
}

.ProseMirror.preview-mode .suggestion-delete,
.preview-mode .suggestion-delete {
  color: inherit !important;
  text-decoration: none !important;
  background: transparent !important;
  opacity: 1 !important;
  padding: 0 !important;
}

.ProseMirror.preview-mode .suggestion-note,
.preview-mode .suggestion-note,
.ProseMirror.preview-mode figure[data-sug-delete]::after,
.preview-mode figure[data-sug-delete]::after {
  display: none !important;
}

.ProseMirror.preview-mode figure[data-sug-delete],
.preview-mode figure[data-sug-delete] {
  outline: none !important;
  opacity: 1 !important;
}

.ProseMirror.is-over-limit {
  caret-color: #ec404eff;
}

@keyframes shake-editor {
  0% { transform: translateX(0); }
  25% { transform: translateX(-1px); }
  75% { transform: translateX(1px); }
  100% { transform: translateX(0); }
}

.shake-animation {
  animation: shake-editor 0.15s ease-in-out;
}

.ProseMirror ::selection {
  background: var(--editor-selection);
}

.ProseMirror p {
  margin: 0 0 0.5em 0;
}

/* Блочное изображение с подписью */
.image-block {
  margin: 1.2em 0;
  text-align: center;
  cursor: default;
}

/* Скрытие ровно одной пустой строки до и после изображения в Preview режиме */
.preview-mode p:has(br:only-child):has(+ .image-block),
.preview-mode p:empty:has(+ .image-block) {
  display: none;
}

.preview-mode .image-block + p:has(br:only-child),
.preview-mode .image-block + p:empty {
  display: none;
}

.image-block img {
  max-width: 100%;
  border-radius: 6px;
  display: block;
  margin: 0 auto;
}

.image-caption {
  margin-top: 8px;
  font-size: 0.85em;
  color: var(--text-muted);
  cursor: pointer;
  transition: color 0.15s;
  line-height: 1.4;
}
.image-caption:hover {
  color: var(--text-primary);
}
.image-caption.placeholder {
  font-style: italic;
  color: var(--text-disabled, rgba(128,128,128,0.35));
}

.image-caption-input {
  display: block;
  margin: 8px auto 0;
  padding: 4px 10px;
  font-size: 0.85em;
  text-align: center;
  color: var(--text-primary);
  background: var(--bg-hover);
  border: 1px solid var(--accent);
  border-radius: 4px;
  outline: none;
  width: 70%;
  max-width: 400px;
  font-family: inherit;
}

.image-action-btn {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-surface, #ffffff);
  color: var(--text-secondary, #4b5563);
  border: 1px solid var(--border-default, #e5e7eb);
  border-radius: 10px;
  cursor: pointer;
  z-index: 15;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  transition: all 0.15s ease;
  padding: 0;
  touch-action: manipulation;
  user-select: none;
}
.image-action-btn:hover {
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
  border-color: var(--border-strong, #d1d5db);
  transform: scale(1.05);
}
.image-action-btn:active {
  transform: scale(0.95);
}

/* Заголовки */
.ProseMirror h1,
.ProseMirror h2,
.ProseMirror h3,
.ProseMirror h4,
.ProseMirror h5,
.ProseMirror h6,
.ProseMirror [data-heading-slug],
.ProseMirror .suggestion-note-node {
  scroll-margin-top: var(--heading-scroll-margin, 80px);
}
.ProseMirror h1 { font-size: 2em; font-weight: 700; color: var(--editor-heading); line-height: 1.3; margin: 1em 0 0.4em 0; }
.ProseMirror h2 { font-size: 1.5em; font-weight: 650; color: var(--editor-heading); line-height: 1.35; margin: 0.8em 0 0.3em 0; }
.ProseMirror h3 { font-size: 1.25em; font-weight: 600; color: var(--editor-heading); line-height: 1.4; margin: 0.7em 0 0.3em 0; }
.ProseMirror h4 { font-size: 1.1em; font-weight: 600; color: var(--editor-heading); line-height: 1.45; margin: 0.6em 0 0.3em 0; }
.ProseMirror h5 { font-size: 1.05em; font-weight: 600; color: var(--editor-heading); line-height: 1.5; margin: 0.5em 0 0.2em 0; }
.ProseMirror h6 { font-size: 1em; font-weight: 600; color: var(--editor-heading); line-height: 1.5; margin: 0.5em 0 0.2em 0; }

.pm-heading-prefix {
  color: var(--editor-prefix);
  font-weight: 400;
  font-size: 0.65em;
  line-height: inherit;
  vertical-align: baseline;
  user-select: none;
  pointer-events: none;
  margin-right: 2px;
  display: none;
}

/* Показываем префикс только когда курсор внутри заголовка */
.heading-cursor-inside .pm-heading-prefix {
  display: inline;
}

/* Сворачивание заголовков */
.editor-heading {
  position: relative;
  padding-inline-end: 30px;
}
.heading-fold-btn, .heading-anchor-btn {
  position: absolute;
  left: -24px;
  top: 50%;
  transform: translateY(-50%);
  width: 20px;
  height: 20px;
  background: transparent;
  border: none;
  color: var(--text-dim);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  opacity: 0;
  transition: opacity 0.15s, background 0.15s;
  padding: 0;
}

.heading-anchor-btn {
  left: auto;
  right: 0;
  width: 26px;
  height: 26px;
}
.editor-heading:not([id]) .heading-anchor-btn { display: none; }
.editor-heading:hover :is(.heading-fold-btn, .heading-anchor-btn),
.editor-heading :is(.heading-fold-btn, .heading-anchor-btn):focus-visible,
.heading-anchor-btn.has-feedback {
  opacity: 1;
}

.heading-fold-btn:hover, .heading-anchor-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.heading-fold-btn svg {
  transition: transform 0.2s;
}

.is-folded .heading-fold-btn {
  opacity: 1;
}

.is-folded .heading-fold-btn svg {
  transform: rotate(-90deg);
}

.folded-content {
  display: none !important;
}

/* Цитаты */
.ProseMirror blockquote {
  border-left: 4px solid var(--editor-blockquote-border);
  padding: 8px 16px 8px 16px;
  margin: 16px 0;
  color: var(--editor-blockquote-text);
  background: var(--editor-blockquote-bg);
  border-radius: 4px;
}
.ProseMirror blockquote p { margin-bottom: 0.5em; color: inherit; }
.ProseMirror blockquote p:last-child { margin-bottom: 0; }

/* Списки */
.ProseMirror ul, .ProseMirror ol { padding-left: 24px; margin: 8px 0; }
.ProseMirror ul { list-style-type: disc; }
.ProseMirror ol { list-style-type: decimal; }
.ProseMirror li { margin-bottom: 4px; line-height: 1.6; }

/* Task list */
.ProseMirror li.task-list-item {
  list-style: none;
  position: relative;
  margin-left: -1.5em;
  padding-left: 1.75em;
}
.ProseMirror li.task-list-item::before {
  content: '';
  position: absolute;
  left: 0.25em; top: 0.25em;
  width: 1em; height: 1em;
  border: 0.08em solid var(--theme-task-color, var(--accent));
  border-radius: 0.25em;
  background: transparent;
  display: inline-block;
  pointer-events: none;
}
.ProseMirror li.task-list-item[data-checked="true"]::before {
  background: var(--theme-task-color, var(--accent));
  border-color: var(--theme-task-color, var(--accent));
}
.ProseMirror li.task-list-item[data-checked="true"]::after {
  content: '';
  position: absolute;
  left: 0.5625em; top: 0.375em;
  width: 0.25em; height: 0.5em;
  border: solid white;
  border-width: 0 0.125em 0.125em 0;
  transform: rotate(45deg);
  pointer-events: none;
}
.ProseMirror li.task-list-item[data-checked="true"] > p {
  color: var(--editor-strike);
  text-decoration: line-through;
}
.ProseMirror li.task-list-item.reader-task::before,
.ProseMirror li.task-list-item.reader-task::after { content: none; }
.ProseMirror .reader-task-checkbox {
  position: absolute;
  left: 0.25em;
  top: 0.3em;
  width: 1em;
  height: 1em;
  accent-color: var(--theme-task-color, var(--accent));
  cursor: pointer;
}
.ProseMirror li.reader-task[data-reader-checked="true"] > p {
  color: var(--editor-strike);
  text-decoration: line-through;
}
.ProseMirror li.reader-task[data-reader-checked="false"] > p {
  color: inherit;
  text-decoration: none;
}

/* Блоки кода */
.code-block-wrapper {
  background: var(--codeblock-bg);
  border-radius: 8px;
  margin: 16px 0;
  overflow: hidden;
  border: 1px solid var(--codeblock-border);
  position: relative;
}
.code-block-wrapper.is-mermaid,
.code-block-wrapper.is-mermaid .mermaid-render-wrapper { background: transparent; }
.code-block-wrapper.is-mermaid .mermaid-render-wrapper { padding: 8px 0; }
.ProseMirror .code-block-wrapper.is-mermaid.mermaid-preview { border: none; }
.mermaid-preview .code-block-header { display: none; }

.ProseMirror .html-insertion { margin: .65em 0; min-width: 0; }
.ProseMirror .html-insertion > pre,
.ProseMirror .html-insertion > .code-block-header { display: none; }
.ProseMirror .html-insertion.html-editing {
  border: 1px solid var(--codeblock-border);
  border-radius: 8px;
  overflow: hidden;
}
.ProseMirror .html-editing > .code-block-header {
  display: flex;
  padding: 4px 8px 4px 14px;
  gap: 4px;
}
.ProseMirror .html-editing .code-block-lang {
  margin-right: auto;
  padding: 0;
  text-transform: none;
}
.ProseMirror .html-editing .code-block-copy {
  width: 30px;
  height: 30px;
  color: var(--codeblock-lang);
}
.ProseMirror .html-editing .code-block-copy:focus-visible {
  outline: 2px solid var(--editor-link);
}
.ProseMirror .html-editing .html-copy-status {
  color: var(--codeblock-lang);
  font-size: 12px;
}
.ProseMirror .html-editing > .html-preview {
  padding: .8em 1em;
  border-top: 1px solid var(--codeblock-border);
}
.ProseMirror .html-insertion.html-editing > pre {
  display: block;
  background: var(--codeblock-bg);
  color: var(--codeblock-text);
  margin: 0;
  padding: .8em 1em;
  border-radius: 0;
  max-height: 45vh;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: .9em/1.55 'JetBrains Mono', Consolas, monospace;
}
.ProseMirror .html-insertion > pre code { display: block; min-height: 1.55em; }
.ProseMirror .html-preview {
  white-space: normal;
  overflow-wrap: anywhere;
  overflow-x: auto;
  display: flow-root;
  min-height: 1em;
}
.ProseMirror .html-preview.editable, .ProseMirror .html-preview.editable a { cursor: text; }
.ProseMirror .html-preview [align=center], .ProseMirror .html-preview center { text-align: center; }
.ProseMirror .html-preview [align=right] { text-align: right; }
.ProseMirror .html-preview [align=left] { text-align: left; }
.ProseMirror .html-preview [valign=middle] { vertical-align: middle; }
.ProseMirror .html-preview :is(p,h1,h2,h3,h4,h5,h6):first-child { margin-top: 0; }
.ProseMirror .html-preview :is(p,h1,h2,h3,h4,h5,h6):last-child { margin-bottom: 0; }
.ProseMirror .html-preview img {
  display: inline-block;
  max-width: 100%;
  height: auto;
  margin: 0;
  vertical-align: middle;
  border-radius: 0;
  border: none;
  cursor: inherit;
}
.ProseMirror .html-preview picture { display: inline; }
.ProseMirror .html-preview summary { display: list-item; cursor: pointer; }
.ProseMirror .html-preview table { margin: 0; }
.ProseMirror .html-preview pre { white-space: pre-wrap; }
.ProseMirror .html-preview kbd {
  font: .87em monospace;
  padding: .1em .35em;
  border-radius: 4px;
  border: 1px solid var(--table-border);
  background: var(--codeblock-bg);
}
.code-block-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 16px;
  background: var(--codeblock-header);
  user-select: none;
}
.code-block-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
.code-block-lang {
  color: var(--codeblock-lang);
  font-size: 12px;
  font-weight: 500;
  text-transform: lowercase;
  padding: 2px 6px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: transparent;
  border: none;
  cursor: default;
}
.code-block-lang.interactive {
  cursor: pointer;
  transition: all 0.15s ease;
}
.code-block-lang.interactive:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.08));
  color: var(--text-primary, #fff);
}

.ProseMirror.preview-mode .toc-menu-trigger { display: none; }
@media (hover: none) {
  .heading-anchor-btn { opacity: 1; }
}
.code-block-menu {
  position: fixed;
  z-index: 100000;
  box-sizing: border-box;
  overflow: auto;
  min-width: min(170px, 90vw);
  padding: 4px;
  border: 1px solid var(--border-default);
  border-radius: 8px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  box-shadow: 0 8px 28px rgb(0 0 0 / 20%);
}
.code-block-menu button {
  display: block;
  width: 100%;
  padding: 6px 9px;
  border-radius: 5px;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.code-block-menu button:hover, .code-block-menu button:focus-visible {
  outline: none;
  background: var(--bg-hover);
}
.code-block-menu button.destructive { color: var(--text-danger); }
.code-block-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: var(--bg-hover, rgba(255, 255, 255, 0.05));
  padding: 2px;
  border-radius: 6px;
}
.code-block-tab-btn {
  background: transparent;
  border: none;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 4px;
  color: var(--text-dim, #888);
  cursor: pointer;
  transition: all 0.15s ease;
}
.code-block-tab-btn:hover {
  color: var(--text-primary, #fff);
}
.code-block-tab-btn.active {
  background: var(--bg-active, rgba(255, 255, 255, 0.15));
  color: var(--accent, #6c8cff);
  font-weight: 600;
}
.mermaid-render-wrapper {
  padding: 20px;
  display: flex;
  justify-content: center;
  align-items: center;
  background: var(--codeblock-bg);
  overflow-x: auto;
  min-height: 80px;
}
.mermaid-render-wrapper svg,
.type-club-lightbox-overlay svg {
  max-width: 100%;
  height: auto;
}
.mermaid-render-wrapper svg foreignObject,
.type-club-lightbox-overlay svg foreignObject {
  overflow: visible;
}
.mermaid-render-wrapper svg foreignObject > div,
.type-club-lightbox-overlay svg foreignObject > div {
  width: 100% !important;
  display: table !important;
  white-space: break-spaces !important;
  text-align: center;
}
.mermaid-render-wrapper svg p,
.type-club-lightbox-overlay svg p {
  margin: 0;
}
/* Стили для слайдера масштабирования в лайтбоксе */
.type-club-lightbox-overlay input[type="range"] {
  -webkit-appearance: none;
  appearance: none;
  height: 28px;
  background: transparent;
  cursor: pointer;
  margin: 0;
  padding: 0;
}
.type-club-lightbox-overlay input[type="range"]::-webkit-slider-runnable-track {
  height: 6px;
  background: rgba(255, 255, 255, 0.3);
  border-radius: 3px;
  transition: background 0.2s;
}
.type-club-lightbox-overlay input[type="range"]:hover::-webkit-slider-runnable-track {
  background: rgba(255, 255, 255, 0.5);
}
.type-club-lightbox-overlay input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  margin-top: -5px;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
  cursor: pointer;
  transition: transform 0.1s, background 0.2s;
}
.type-club-lightbox-overlay input[type="range"]::-webkit-slider-thumb:hover {
  transform: scale(1.2);
  background: var(--accent, #6c8cff);
}
.mermaid-empty {
  font-size: 12px;
  color: var(--text-dim, #888);
  font-style: italic;
}
.mermaid-error {
  padding: 8px 16px;
  font-size: 12px;
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
  border-top: 1px solid rgba(239, 68, 68, 0.2);
  font-family: monospace;
  white-space: pre-wrap;
}
.code-block-copy {
  background: none;
  border: none;
  color: var(--codeblock-copy);
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s ease;
}
.code-block-copy:hover {
  color: var(--codeblock-copy-hover-text);
  background: var(--codeblock-copy-hover-bg);
}
.code-block-copy .copied-text {
  font-size: 11px;
  color: var(--codeblock-copied);
}
.ProseMirror .code-block-wrapper pre {
  margin: 0;
  padding: 16px;
  overflow-x: auto;
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  line-height: 1.5;
  color: var(--codeblock-text);
}
/* WebKit uses the containing line box for the caret on a trailing break. */
.ProseMirror .code-block-wrapper pre > code.code-block-content {
  display: block;
  min-height: 1.5em;
  font: inherit;
}
.ProseMirror .code-block-content br.ProseMirror-trailingBreak {
  font: inherit;
}
.ProseMirror pre { background: transparent; padding: 0; margin: 0; border: none; }
.ProseMirror pre code { color: inherit; padding: 0; background: none; border-radius: 0; font-family: inherit; font-size: inherit; }

/* Syntax Highlighting */
.ProseMirror .hljs-keyword, .ProseMirror .hljs-selector-tag, .ProseMirror .hljs-operator { color: var(--hljs-keyword); }
.ProseMirror .hljs-string, .ProseMirror .hljs-meta .hljs-string, .ProseMirror .hljs-doctag, .ProseMirror .hljs-regexp { color: var(--hljs-string); }
.ProseMirror .hljs-title, .ProseMirror .hljs-section, .ProseMirror .hljs-name, .ProseMirror .hljs-selector-id, .ProseMirror .hljs-selector-class { color: var(--hljs-title); }
.ProseMirror .hljs-number, .ProseMirror .hljs-built_in, .ProseMirror .hljs-literal, .ProseMirror .hljs-type, .ProseMirror .hljs-params, .ProseMirror .hljs-variable, .ProseMirror .hljs-template-variable, .ProseMirror .hljs-link { color: var(--hljs-number); }
.ProseMirror .hljs-comment, .ProseMirror .hljs-quote, .ProseMirror .hljs-meta { color: var(--hljs-comment); font-style: italic; }
.ProseMirror .hljs-attr, .ProseMirror .hljs-attribute { color: var(--hljs-attr); }
.ProseMirror .hljs-symbol, .ProseMirror .hljs-bullet, .ProseMirror .hljs-addition { color: var(--hljs-symbol); }
.ProseMirror .hljs-deletion { color: var(--hljs-deletion); }

/* Math */
.math-inline { position: relative; display: inline-block; cursor: text; }
.math-inline.is-inactive .math-inline-editor { display: none; }
.math-inline.is-active .math-inline-render { display: none; }
.math-inline.is-active { color: var(--math-text); font-family: inherit; font-size: 1em; }
.math-inline.is-active::before { content: "$"; color: var(--math-dollar); }
.math-inline.is-active::after { content: "$"; color: var(--math-dollar); }
.math-inline-render-anchor { position: relative; display: inline; }
.math-inline-render { font-size: 1em; color: var(--math-render); cursor: text; user-select: none; }
.math-inline-preview { display: inline-block; font-size: 1em; color: var(--math-render); user-select: none; }
.math-inline-tooltip-anchor { position: relative; display: inline; width: 0; height: 0; }
.math-inline-tooltip {
  position: absolute; top: 100%; left: 50%; transform: translateX(-50%);
  background: var(--tooltip-bg); border: 1px solid var(--tooltip-border);
  padding: 4px 8px; border-radius: 6px;
  box-shadow: 0 4px 12px var(--tooltip-shadow);
  z-index: 100; pointer-events: none; font-size: 1.1em; white-space: nowrap; color: var(--math-render);
}

/* Block Math */
.math-block-wrapper { margin: 16px 0; border: 1px solid transparent; border-radius: 8px; }
.math-block-editor-wrapper {
  background: var(--math-block-editor-bg); border: 1px solid var(--math-block-editor-border);
  border-radius: 8px 8px 0 0; padding: 12px; display: none;
  font-family: var(--font-code);
  color: var(--math-text); white-space: pre-wrap;
}
.math-block-preview-wrapper { background: transparent; padding: 12px; text-align: center; position: relative; }
.math-block-render .katex-display {
  overflow-x: auto;
  padding-block: 0.25em;
}
/* Center short equations but keep both ends of a wide equation reachable. */
.math-block-render .katex-display > .katex {
  width: max-content;
  min-width: 100%;
}
.math-block-preview-header {
  display: none; justify-content: space-between; align-items: center;
  background: var(--math-block-header-bg); padding: 6px 12px;
  font-size: 12px; color: var(--codeblock-lang);
  border: 1px solid var(--math-block-editor-border);
  border-top: none; border-radius: 0 0 8px 8px; margin: -12px -12px 12px -12px;
}
.math-block-actions { display: flex; align-items: center; gap: 6px; }
.math-btn-copy {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 32px; min-height: 32px; padding: 4px 6px; border-radius: 5px;
  background: none; border: none; color: var(--codeblock-copy); cursor: pointer;
}
.math-btn-copy:hover { background: var(--codeblock-copy-hover-bg); color: var(--codeblock-copy-hover-text); }
.math-btn-copy:has(span:not(:empty)) svg { display: none; }
.math-btn-ok { background: none; border: none; color: var(--math-btn-ok); cursor: pointer; padding: 2px 6px; border-radius: 4px; }
.math-btn-ok:hover { background: var(--math-btn-ok-hover); }
.math-block-wrapper.is-active .math-block-editor-wrapper { display: block; }
.math-block-wrapper.is-active .math-block-preview-header { display: flex; }
.math-block-wrapper.is-active .math-block-preview-wrapper {
  background: var(--math-block-active-bg);
  border: 1px dashed var(--math-block-active-border);
  border-top: none; border-radius: 0 0 8px 8px;
}

/* Tooltips */
.pm-tooltip {
  position: absolute; z-index: 1000;
  background: var(--tooltip-bg); border: 1px solid var(--tooltip-border);
  border-radius: 6px; padding: 6px;
  box-shadow: 0 4px 12px var(--tooltip-shadow);
}
.pm-tooltip-input {
  background: var(--tooltip-input-bg); border: 1px solid var(--tooltip-input-border);
  color: var(--codeblock-text); padding: 6px 12px; border-radius: 4px;
  font-size: 13px; outline: none; min-width: 250px; display: block;
}
.pm-tooltip-input:focus { border-color: var(--editor-link); }

/* Изображения и Ссылки */
.ProseMirror img {
  max-width: 100%;
  border-radius: 6px;
  margin: 12px auto;
  display: block;
  cursor: pointer;
  border: 1px solid transparent;
}
.ProseMirror img.ProseMirror-selectednode { border-color: var(--editor-link); }
.ProseMirror a { color: var(--editor-link); text-decoration: none; cursor: text; }
.ProseMirror a:hover { text-decoration: underline; }

/* Inline стили */
.ProseMirror strong { font-weight: 700; color: var(--editor-strong); }
.ProseMirror em { font-style: italic; color: var(--editor-em); }
.ProseMirror code {
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  background: var(--editor-code-bg); border-radius: 4px;
  padding: 1px 6px; font-size: 0.88em; color: var(--editor-code-text);
}
.ProseMirror s { text-decoration: line-through; color: var(--editor-strike); }
.ProseMirror mark { background: var(--editor-mark-bg); color: var(--editor-mark-text); border-radius: 3px; padding: 0 2px; }
/* Inline mark syntax — через ::before / ::after псевдоэлементы.
   Не создают отдельных DOM-нод, не переносятся на новую строку
   отдельно от текста, не взаимодействуют с trailing BR. */
.pm-mark-start::before {
  content: attr(data-mark-open);
  color: var(--editor-syntax);
  font-weight: 400;
  font-style: normal;
  text-decoration: none;
  font-family: 'Inter', sans-serif;
  font-size: 0.85em;
  line-height: 0;
  vertical-align: baseline;
  background: none;
  padding: 0;
  border-radius: 0;
}
.pm-mark-end::after {
  content: attr(data-mark-close);
  color: var(--editor-syntax);
  font-weight: 400;
  font-style: normal;
  text-decoration: none;
  font-family: 'Inter', sans-serif;
  font-size: 0.85em;
  line-height: 0;
  vertical-align: baseline;
  background: none;
  padding: 0;
  border-radius: 0;
}
/* Widget-стиль — только для пустых марок (storedMarks без текста) */
.pm-mark-syntax {
  color: var(--editor-syntax); font-weight: 400; font-style: normal;
  font-family: 'Inter', sans-serif; font-size: 0.85em; user-select: none; pointer-events: none;
  line-height: 0; vertical-align: baseline;
}
/* Скрыть trailing <br> после виджетов, бейджей примечаний и чужих курсоров — иначе появляется фантомная строка */
.pm-mark-syntax ~ br:last-child,
.suggestion-note ~ br:last-child,
.suggestion-note-badge ~ br:last-child,
.ProseMirror-yjs-cursor ~ br:last-child,
.ProseMirror-widget ~ br:last-child,
.ProseMirror-separator ~ br:last-child {
  display: none !important;
}

/* Горизонтальная линия */
.ProseMirror hr { border: none; border-top: 1px solid var(--editor-hr); margin: 16px 0; }

/* Таблицы */
.ProseMirror .tableWrapper {
  container-type: inline-size;
  max-width: 100%;
  overflow-x: auto;
  margin: 16px 0;
  border-radius: 8px;
  box-sizing: border-box;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb, rgba(128, 128, 128, 0.3)) transparent;
}
.ProseMirror .tableWrapper::-webkit-scrollbar {
  height: 6px;
}
.ProseMirror .tableWrapper::-webkit-scrollbar-track {
  background: transparent;
}
.ProseMirror .tableWrapper::-webkit-scrollbar-thumb {
  background: var(--scrollbar-thumb, rgba(128, 128, 128, 0.3));
  border-radius: 3px;
}
.ProseMirror .tableWrapper::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover, rgba(128, 128, 128, 0.5));
}
.ProseMirror table {
  border-collapse: separate; border-spacing: 0; width: 100%; max-width: 100%; margin: 16px 0;
  border-radius: 8px; overflow: hidden; border: 1px solid var(--table-border); table-layout: auto;
  box-sizing: border-box;
}
.ProseMirror .tableWrapper table {
  margin: 0;
  min-width: 100%;
  max-width: none;
}
.ProseMirror th, .ProseMirror td {
  padding: 8px 12px; border-bottom: 1px solid var(--table-border);
  border-right: 1px solid var(--table-border); vertical-align: top; position: relative;
  box-sizing: border-box;
  overflow-wrap: break-word;
  word-break: normal;
}
.ProseMirror th:last-child, .ProseMirror td:last-child { border-right: none; }
.ProseMirror tbody tr:last-child td { border-bottom: none; }
.ProseMirror th { background: var(--table-header-bg); font-weight: 600; color: var(--table-header-text); border-bottom: 2px solid var(--table-border); }
.ProseMirror td { background: var(--table-cell-bg); color: var(--table-cell-text); }
.ProseMirror tbody tr:nth-child(even) td { background: var(--table-even-bg); }
.ProseMirror tbody tr td.selectedCell,
.ProseMirror tr th.selectedCell {
  background-color: color-mix(in srgb, var(--table-selected) 40%, var(--table-cell-bg));
  box-shadow: inset 0 0 0 1px var(--accent);
}
.ProseMirror .column-resize-handle {
  position: absolute; right: -2px; top: 0; bottom: 0;
  width: 4px; z-index: 20; background-color: var(--accent);
  pointer-events: auto; cursor: col-resize;
}
.ProseMirror th p, .ProseMirror td p {
  margin: 0;
  overflow-wrap: break-word;
  word-break: normal;
}
.ProseMirror th code, .ProseMirror td code {
  overflow-wrap: break-word;
  word-break: normal;
  white-space: pre-wrap;
}

@container (max-width: 520px) {
  .ProseMirror .tableWrapper table { font-size: max(14px, 0.94em); }
  .ProseMirror .tableWrapper :is(td, th) { padding: 6px 8px; }
}

/* Gap Cursor */
.ProseMirror .ProseMirror-gapcursor { position: relative; }
.ProseMirror .ProseMirror-gapcursor::after {
  content: ""; display: block; position: absolute;
  top: -2px; width: 20px; border-top: 2px solid var(--accent);
  animation: ProseMirror-cursor-blink 1.1s steps(2, start) infinite;
}
@keyframes ProseMirror-cursor-blink { to { visibility: hidden; } }

/* ==========================================
   Preview Mode — кликабельные ссылки
   ========================================== */
.ProseMirror.preview-mode a {
  cursor: pointer;
  pointer-events: auto;
}
.ProseMirror.preview-mode a:hover {
  text-decoration: underline;
}

/* ==========================================
   Спойлеры
   ========================================== */
.pm-spoiler {
  background: var(--bg-hover);
  border-radius: 4px;
  padding: 0 4px;
  transition: all 0.2s ease;
}

/* В Preview режиме спойлеры скрыты черным фоном (цвет текста прозрачный или совпадает с фоном) */
.ProseMirror.preview-mode .pm-spoiler {
  background: var(--bg-active);
  color: transparent;
  cursor: pointer;
  user-select: none;
}

.ProseMirror.preview-mode .pm-spoiler.is-revealed {
  background: var(--bg-hover);
  color: var(--text-primary);
  user-select: text;
}

/* Интерактивные чекбоксы курсор */
.ProseMirror:not(.preview-mode) li.task-list-item::before {
  cursor: pointer;
  pointer-events: auto;
}

/* ==========================================
   Режимы акцентирования (Focus Mode)
   ========================================== */

/* Общее приглушение для режима "Абзац" и "Предложение" */
.focus-mode-paragraph .ProseMirror > *:not(.focus-active-paragraph),
.focus-mode-sentence .ProseMirror > *:not(.focus-active-paragraph) {
  opacity: 0.25;
}

/* Плавное появление ТОЛЬКО для активного элемента.
   Элементы, теряющие фокус, гаснут мгновенно — это убирает моргание
   при переключении между абзацами (из-за удаления inline focus-dimmed декораций). */
.focus-mode-paragraph .ProseMirror > .focus-active-paragraph,
.focus-mode-sentence .ProseMirror > .focus-active-paragraph {
  transition: opacity 0.3s ease-in-out;
}

/* Приглушение несвязанных предложений внутри активного абзаца */
.focus-mode-sentence .focus-dimmed {
  opacity: 0.25;
}

/* ==========================================
   Поиск по документу
   ========================================== */
.search-match {
  background: rgba(255, 215, 0, 0.3);
  border-radius: 2px;
}
.search-match-current {
  background: rgba(255, 165, 0, 0.6);
  border-radius: 2px;
  outline: 1px solid rgba(255, 165, 0, 0.8);
}

.search-bar {
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  width: 60%;
  max-width: 560px;
  min-width: 280px;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
}

.search-input {
  flex: 1;
  background: var(--bg-input);
  border: 1px solid var(--border-default);
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 13px;
  color: var(--text-primary);
  outline: none;
  font-family: inherit;
  min-width: 0;
}
.search-input:focus {
  border-color: var(--accent);
}
.search-input::placeholder {
  color: var(--text-dim);
}

.search-count {
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
  min-width: 70px;
  text-align: center;
}

.search-nav-btn {
  background: none;
  border: none;
  color: var(--text-dim);
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s;
}
.search-nav-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.search-nav-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

/* ── Table editing mode ── */
.table-edit-overlay, .te-done-btn {
  --te-accent: var(--accent, #5776d8);
  --te-surface: var(--bg-elevated, var(--table-header-bg));
  animation: te-appear 150ms ease-out both;
}

.table-edit-overlay::before {
  content: '';
  position: absolute;
  inset: -1px;
  border: 1px solid color-mix(in srgb, var(--te-accent) 65%, transparent);
  border-radius: 6px;
  pointer-events: none;
}

.te-col-drag, .te-row-drag {
  border-radius: 4px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
.te-col-drag:hover, .te-row-drag:hover {
  background-color: color-mix(in srgb, var(--te-accent) 12%, transparent);
}
.te-col-drag.te-dragging, .te-row-drag.te-dragging {
  background-color: color-mix(in srgb, var(--te-accent) 18%, transparent);
  cursor: grabbing;
}
.te-col-drag.te-drop-target, .te-row-drag.te-drop-target {
  box-shadow: inset 0 0 0 2px var(--te-accent);
  background-color: color-mix(in srgb, var(--te-accent) 25%, transparent);
}
.te-col-drag::after, .te-row-drag::after {
  content: '';
  position: absolute;
  border-radius: 4px;
  background: var(--te-accent);
  opacity: 0.48;
  pointer-events: none;
}
.te-col-drag::after { width: 14px; height: 2px; bottom: 3px; left: calc(50% - 7px); }
.te-row-drag::after { width: 2px; height: 14px; right: 3px; top: calc(50% - 7px); }

.te-col-add, .te-row-add, .te-col-del, .te-row-del, .te-done-btn {
  border: 1px solid var(--border-default, var(--table-border));
  background: var(--te-surface);
  color: var(--text-primary, var(--editor-text));
  font-family: inherit;
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
}
.te-col-add, .te-row-add, .te-col-del, .te-row-del {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  font-size: 13px;
  line-height: 1;
}
.te-col-del, .te-row-del { border-radius: 5px; color: var(--text-muted, var(--editor-text)); }
.te-col-del:hover, .te-row-del:hover {
  color: var(--text-danger, #d03549);
  background: color-mix(in srgb, var(--text-danger, #d03549) 12%, var(--te-surface));
}
.te-col-add, .te-row-add {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  font-weight: 650;
  box-shadow: 0 1px 4px #0002;
}
.te-col-add:hover, .te-row-add:hover, .te-done-btn:hover {
  border-color: var(--te-accent);
  background: color-mix(in srgb, var(--te-accent) 15%, var(--te-surface));
}
.table-edit-overlay button:focus-visible, .te-done-btn:focus-visible {
  outline: 2px solid var(--te-accent);
  outline-offset: 2px;
}
.te-done-btn {
  position: fixed;
  z-index: 20;
  border-radius: 8px;
  padding: 4px 10px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: 0 2px 8px #0002;
}
.te-done-btn::before { content: '✓'; margin-inline-end: 5px; }

@keyframes te-appear { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .table-edit-overlay, .te-done-btn { animation: none; }
  .table-edit-overlay > *, .te-done-btn { transition: none; }
}

/* ==========================================
   Совместная работа — курсоры и выделения
   ========================================== */
.ProseMirror-yjs-cursor {
  position: relative;
  display: inline;
  line-height: 0;
  vertical-align: baseline;
  pointer-events: none;
}
.ProseMirror-yjs-cursor > div {
  position: absolute;
  top: -1.2em;
  left: -1px;
  font-size: 10px;
  font-weight: 500;
  font-family: Inter, system-ui, sans-serif;
  color: #fff;
  padding: 1px 5px;
  border-radius: 3px;
  white-space: nowrap;
  line-height: 1.3;
  pointer-events: none;
  user-select: none;
}
.ProseMirror-yjs-selection {
  pointer-events: none;
  opacity: 0.3;
}

/* ==========================================
   Image & Diagram Lightbox Slider
   ========================================== */
.type-club-lightbox-slider {
  -webkit-appearance: none !important;
  -moz-appearance: none !important;
  appearance: none !important;
  width: 120px !important;
  height: 20px !important;
  background: transparent !important;
  cursor: pointer !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  outline: none !important;
  vertical-align: middle !important;
}
.type-club-lightbox-slider:focus {
  outline: none !important;
}
.type-club-lightbox-slider::-webkit-slider-runnable-track {
  width: 100% !important;
  height: 6px !important;
  background: rgba(255, 255, 255, 0.35) !important;
  border-radius: 3px !important;
  border: none !important;
  cursor: pointer !important;
  transition: background 0.15s ease !important;
}
.type-club-lightbox-slider:hover::-webkit-slider-runnable-track {
  background: rgba(255, 255, 255, 0.55) !important;
}
.type-club-lightbox-slider::-webkit-slider-thumb {
  -webkit-appearance: none !important;
  appearance: none !important;
  width: 16px !important;
  height: 16px !important;
  border-radius: 50% !important;
  background: #ffffff !important;
  cursor: pointer !important;
  margin-top: -5px !important;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5) !important;
  border: none !important;
  transition: transform 0.1s ease, background 0.15s ease !important;
}
.type-club-lightbox-slider:hover::-webkit-slider-thumb {
  transform: scale(1.15) !important;
}
.type-club-lightbox-slider:active::-webkit-slider-thumb {
  transform: scale(1.25) !important;
  background: #38bdf8 !important;
}
.type-club-lightbox-slider::-moz-range-track {
  width: 100% !important;
  height: 6px !important;
  background: rgba(255, 255, 255, 0.35) !important;
  border-radius: 3px !important;
  border: none !important;
  cursor: pointer !important;
  transition: background 0.15s ease !important;
}
.type-club-lightbox-slider:hover::-moz-range-track {
  background: rgba(255, 255, 255, 0.55) !important;
}
.type-club-lightbox-slider::-moz-range-thumb {
  width: 16px !important;
  height: 16px !important;
  border-radius: 50% !important;
  background: #ffffff !important;
  cursor: pointer !important;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5) !important;
  border: none !important;
  transition: transform 0.1s ease, background 0.15s ease !important;
}
.type-club-lightbox-slider:hover::-moz-range-thumb {
  transform: scale(1.15) !important;
}
.type-club-lightbox-slider:active::-moz-range-thumb {
  transform: scale(1.25) !important;
  background: #38bdf8 !important;
}

/* ==========================================
   Мобильная адаптивность редактора
   ========================================== */
@media (max-width: 768px) {
  .ProseMirror {
    padding: 16px 14px;
    padding-bottom: 50vh !important;
    box-shadow: none;
  }
  .image-action-btn {
    opacity: 1 !important;
    width: 32px;
    height: 32px;
    top: 8px;
    right: 8px;
  }
}
`
}

