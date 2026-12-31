import type { TranslationKey } from '@type-club/editor'

export const shortcuts = {
  newWindow: ['files', 'menu.file.newWindow', 'Mod+Alt+KeyN'],
  newFile: ['files', 'menu.file.newFile', 'Mod+KeyN'],
  newFolder: ['files', 'menu.file.newFolder', 'Mod+Shift+KeyN'],
  openFile: ['files', 'menu.file.openFile', 'Mod+KeyO'],
  openFolder: ['files', 'menu.file.openFolder', 'Mod+Shift+KeyO'],
  save: ['files', 'menu.file.save', 'Mod+KeyS'],
  saveAs: ['files', 'menu.file.saveAs', 'Mod+Shift+KeyS'],
  refresh: ['files', 'settings.shortcuts.refresh', 'F5'],
  rename: ['files', 'settings.shortcuts.rename', 'F2'],
  sidebar: ['view', 'settings.shortcuts.sidebar', 'Mod+Shift+KeyB'],
  nextTab: ['view', 'settings.shortcuts.nextTab', 'Mod+Tab'],
  previousTab: ['view', 'settings.shortcuts.previousTab', 'Mod+Shift+Tab'],
  search: ['view', 'titlebar.search', 'Mod+KeyF'],
  appZoomIn: ['view', 'settings.shortcuts.appZoomIn', 'Mod+Equal'],
  appZoomOut: ['view', 'settings.shortcuts.appZoomOut', 'Mod+Minus'],
  appZoomReset: ['view', 'settings.shortcuts.appZoomReset', 'Mod+Digit0'],
  textZoomIn: ['view', 'settings.shortcuts.textZoomIn', 'Mod+Shift+Equal'],
  textZoomOut: ['view', 'settings.shortcuts.textZoomOut', 'Mod+Shift+Minus'],
  textZoomReset: ['view', 'settings.shortcuts.textZoomReset', 'Mod+Shift+Digit0'],
  documentZoomIn: ['view', 'settings.shortcuts.documentZoomIn', 'Mod+Alt+Equal'],
  documentZoomOut: ['view', 'settings.shortcuts.documentZoomOut', 'Mod+Alt+Minus'],
  documentZoomReset: ['view', 'settings.shortcuts.documentZoomReset', 'Mod+Alt+Digit0'],
  bold: ['editor', 'editor.format.bold', 'Mod+KeyB'],
  italic: ['editor', 'editor.format.italic', 'Mod+KeyI'],
  inlineCode: ['editor', 'editor.format.code', 'Mod+KeyE'],
  strike: ['editor', 'editor.format.strikethrough', 'Mod+Shift+KeyX'],
  highlight: ['editor', 'editor.format.highlight', 'Mod+Shift+KeyH'],
  sup: ['editor', 'md.sup', 'Mod+Shift+Slash'],
  sub: ['editor', 'md.sub', 'Mod+Shift+Comma'],
  noteBack: ['insertMenu', 'settings.shortcuts.noteBack', 'Shift+Enter'],
  slashUp: ['insertMenu', 'settings.shortcuts.slashUp', 'ArrowUp'],
  slashDown: ['insertMenu', 'settings.shortcuts.slashDown', 'ArrowDown'],
  slashPick: ['insertMenu', 'settings.shortcuts.slashPick', 'Enter'],
  slashComplete: ['insertMenu', 'settings.shortcuts.slashComplete', 'Tab'],
  slashClose: ['insertMenu', 'settings.shortcuts.slashClose', 'Escape'],
  slashSpace: ['insertMenu', 'settings.shortcuts.slashSpace', 'Space'],
  quote: ['editor', 'settings.shortcuts.quote', 'Mod+Shift+Period'],
  heading1: ['editor', 'settings.shortcuts.heading1', 'Mod+Digit1'],
  heading2: ['editor', 'settings.shortcuts.heading2', 'Mod+Digit2'],
  heading3: ['editor', 'settings.shortcuts.heading3', 'Mod+Digit3'],
  heading4: ['editor', 'settings.shortcuts.heading4', 'Mod+Digit4'],
  heading5: ['editor', 'settings.shortcuts.heading5', 'Mod+Digit5'],
  heading6: ['editor', 'settings.shortcuts.heading6', 'Mod+Digit6'],
  undo: ['editor', 'settings.shortcuts.undo', 'Mod+KeyZ'],
  redo: ['editor', 'settings.shortcuts.redo', 'Mod+Shift+KeyZ'],
  redoAlternate: ['editor', 'settings.shortcuts.redoAlternate', 'Mod+KeyY'],
  note: ['editor', 'editor.menu.createNote', 'Mod+KeyQ'],
} as const satisfies Record<string, readonly ['files' | 'view' | 'editor' | 'insertMenu', TranslationKey, string]>

export type ShortcutId = keyof typeof shortcuts
export type ShortcutOverrides = Partial<Record<ShortcutId, string | null>>
export const shortcutIds = Object.keys(shortcuts) as ShortcutId[]
export const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

const aliases: Record<string, string> = { NumpadAdd: 'Equal', NumpadSubtract: 'Minus', Numpad0: 'Digit0' }
const symbols: Record<string, string> = {
  Equal: '=', Minus: '−', Period: '.', Comma: ',', Slash: '/', Backslash: '\\',
  Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
}
const supportedCode = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2])|Tab|Space|Enter|Escape|Numpad[1-9])$/
const reserved = new Set([
  'F12', 'Alt+F4', 'Alt+Tab', 'Alt+Shift+Tab',
  'Mod+KeyA', 'Mod+KeyC', 'Mod+KeyV', 'Mod+KeyX', 'Mod+Shift+KeyV',
])

export function eventShortcut(event: KeyboardEvent): string {
  if (event.isComposing || event.getModifierState('AltGraph')) return ''
  // Windows can send a virtual key without a physical scan code.
  const missingCode = !event.code || event.code === 'Unidentified'
  const code = missingCode && event.keyCode >= 65 && event.keyCode <= 90
    ? 'Key' + String.fromCharCode(event.keyCode)
    : aliases[event.code] ?? event.code
  if (!supportedCode.test(code) && !Object.prototype.hasOwnProperty.call(symbols, code)) return ''
  const mod = isMac ? event.metaKey : event.ctrlKey
  const other = isMac ? event.ctrlKey : event.metaKey
  const modifiers = [mod && 'Mod', other && (isMac ? 'Ctrl' : 'Meta'), event.altKey && 'Alt', event.shiftKey && 'Shift']
  return [...modifiers.filter(Boolean), code].join('+')
}

export function isAssignable(binding: string): boolean {
  const match = /^(Mod\+)?(Ctrl\+|Meta\+)?(Alt\+)?(Shift\+)?([A-Za-z0-9]+)$/.exec(binding)
  if (!match || reserved.has(binding)) return false
  const [, mod, other, alt, , code] = match
  if (code === 'F12' || (code === 'KeyI' && binding.includes('Shift+') && (mod || other))) return false
  if (!supportedCode.test(code) && !Object.prototype.hasOwnProperty.call(symbols, code)) return false
  if (other === 'Meta+') return false
  return Boolean(mod || other || alt || /^F\d+$/.test(code))
}

// Unmodified navigation keys must never become global application shortcuts.
export function isCommandBinding(id: ShortcutId, binding: string): boolean {
  if (shortcuts[id][0] === 'insertMenu') {
    if (id === 'noteBack') return binding === 'Shift+Enter' || isAssignable(binding)
    if (/^(Shift\+)?(Enter|Tab|ArrowUp|ArrowDown|Escape)$/.test(binding)) return true
    if (binding === 'Space') return id === 'slashSpace'
  }
  return isAssignable(binding)
}

export function getBinding(overrides: ShortcutOverrides, id: ShortcutId): string | null {
  return overrides[id] === undefined ? shortcuts[id][2] : overrides[id]
}

export function findConflict(overrides: ShortcutOverrides, id: ShortcutId, binding: string): ShortcutId | undefined {
  return shortcutIds.find(other => other !== id && getBinding(overrides, other) === binding)
}

export function formatBinding(binding: string | null): string {
  if (!binding) return ''
  return binding.split('+').map(part => {
    if (part === 'Mod') return isMac ? '⌘' : 'Ctrl'
    return symbols[part] ?? part.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ')
  }).join(' + ')
}
