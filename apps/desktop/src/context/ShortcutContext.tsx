import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { eventShortcut, getBinding, isCommandBinding, shortcutIds, type ShortcutId, type ShortcutOverrides } from '../utils/shortcuts'

const ShortcutContext = createContext<{
  overrides: ShortcutOverrides
  save: (next: ShortcutOverrides) => Promise<void>
} | null>(null)

export function ShortcutProvider({ children }: { children: ReactNode }) {
  const [overrides, setOverrides] = useState<ShortcutOverrides>({})
  useEffect(() => {
    let active = true
    window.api.storeGet('keyboardShortcuts').then(value => {
      if (!active || !value || typeof value !== 'object') return
      const stored = value as Record<string, unknown>
      const next: ShortcutOverrides = {}
      for (const id of shortcutIds) {
        const binding = stored[id]
        if (binding === null || (typeof binding === 'string' && isCommandBinding(id, binding))) next[id] = binding
      }
      setOverrides(next)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  const save = async (next: ShortcutOverrides) => {
    await window.api.storeSet('keyboardShortcuts', next)
    setOverrides(next)
  }
  return <ShortcutContext.Provider value={{ overrides, save }}>{children}</ShortcutContext.Provider>
}

export function useShortcuts() {
  const context = useContext(ShortcutContext)
  if (!context) throw new Error('Missing ShortcutProvider')
  return context
}

export function runShortcut(event: KeyboardEvent, overrides: ShortcutOverrides, commands: Partial<Record<ShortcutId, () => void>>): boolean {
  if (event.defaultPrevented || document.documentElement.dataset.shortcutRecording) return false
  const binding = eventShortcut(event)
  if (!binding) return false
  const id = shortcutIds.find(id => commands[id] && getBinding(overrides, id) === binding)
  if (!id) return false
  event.preventDefault()
  event.stopPropagation()
  commands[id]?.()
  return true
}
