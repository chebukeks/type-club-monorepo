import { useEffect, useRef, useState } from 'react'
import { useEditorTranslation } from '../context/EditorContext'
import { useShortcuts } from '../context/ShortcutContext'
import { eventShortcut, findConflict, formatBinding, getBinding, isCommandBinding, shortcutIds, shortcuts, type ShortcutId, type ShortcutOverrides } from '../utils/shortcuts'

const groups = ['files', 'view', 'editor', 'insertMenu'] as const

export function ShortcutSettings() {
  const t = useEditorTranslation()
  const { overrides, save } = useShortcuts()
  const [recording, setRecording] = useState<ShortcutId | null>(null)
  const [conflict, setConflict] = useState<{ id: ShortcutId; other: ShortcutId; binding: string; reset?: boolean } | null>(null)
  const [error, setError] = useState<'invalid' | 'saveFailed' | null>(null)
  const [busy, setBusy] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const conflictPrompt = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (conflict) conflictPrompt.current?.scrollIntoView({ block: 'nearest' })
  }, [conflict])

  const apply = async (next: ShortcutOverrides) => {
    setBusy(true)
    setError(null)
    try {
      await save(next)
    } catch {
      setError('saveFailed')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!recording) return
    const owner = panel.current?.ownerDocument.defaultView
    if (!owner) return
    const root = owner.document.documentElement
    root.dataset.shortcutRecording = 'true'
    const capture = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') {
        setRecording(null)
        setError(null)
        return
      }
      if (event.repeat || ['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return
      const binding = eventShortcut(event)
      if (!isCommandBinding(recording, binding)) {
        setError('invalid')
        return
      }
      setRecording(null)
      setError(null)
      const other = findConflict(overrides, recording, binding)
      if (other) setConflict({ id: recording, other, binding })
      else void apply({ ...overrides, [recording]: binding })
    }
    owner.addEventListener('keydown', capture, true)
    return () => {
      owner.removeEventListener('keydown', capture, true)
      delete root.dataset.shortcutRecording
    }
  }, [recording, overrides])

  const reset = (id: ShortcutId) => {
    const binding = shortcuts[id][2]
    const other = findConflict(overrides, id, binding)
    if (other) {
      setConflict({ id, other, binding, reset: true })
      return
    }
    const next = { ...overrides }
    delete next[id]
    void apply(next)
  }

  const transfer = () => {
    if (!conflict) return
    const next = { ...overrides, [conflict.other]: null, [conflict.id]: conflict.binding }
    if (conflict.reset) delete next[conflict.id]
    setConflict(null)
    void apply(next)
  }

  const locked = busy || Boolean(conflict)
  return (
    <div ref={panel} className="flex flex-col gap-4 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--text-secondary)]">{t('settings.shortcuts.hint')}</p>
        <button className="btn-secondary" type="button" style={{ padding: '5px 10px', fontSize: '12px' }}
          disabled={locked || Boolean(recording) || !Object.keys(overrides).length} onClick={() => void apply({})}>
          {t('settings.shortcuts.resetAll')}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-[var(--text-danger)]">{t(`settings.shortcuts.${error}`)}</p>}
      {conflict && (
        <div ref={conflictPrompt} role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs" style={{ padding: '10px 12px' }}>
          <p>{t('settings.shortcuts.conflict', { binding: formatBinding(conflict.binding), command: t(shortcuts[conflict.other][1]) })}</p>
          <div className="flex gap-2">
            <button className="btn-secondary" type="button" style={{ padding: '5px 10px' }} onClick={() => setConflict(null)}>{t('common.cancel')}</button>
            <button className="btn-primary" type="button" style={{ padding: '5px 10px' }} onClick={transfer}>{t('settings.shortcuts.transfer')}</button>
          </div>
        </div>
      )}
      {groups.map(group => (
        <section key={group} className="flex flex-col gap-1">
          <h4 className="text-xs font-semibold text-[var(--text-muted)]">{t(`settings.shortcuts.${group}`)}</h4>
          {shortcutIds.filter(id => shortcuts[id][0] === group).map(id => {
            const binding = getBinding(overrides, id)
            const command = t(shortcuts[id][1])
            const rebinding = recording === id
            return (
              <div key={id} className="grid grid-cols-[minmax(0,1fr)_minmax(6rem,auto)_auto] items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] text-xs" style={{ padding: '6px 8px' }}>
                <span>{command}</span>
                <button type="button" className="btn-secondary font-mono" style={{ padding: '4px 8px', minWidth: '88px' }}
                  aria-label={`${command}: ${rebinding ? t('settings.shortcuts.recording') : formatBinding(binding) || t('settings.shortcuts.unassigned')}`}
                  disabled={locked || Boolean(recording && !rebinding)}
                  onClick={() => { setError(null); setRecording(rebinding ? null : id) }}>
                  {rebinding ? t('settings.shortcuts.recording') : formatBinding(binding) || t('settings.shortcuts.unassigned')}
                </button>
                <div className="flex gap-1">
                  <button type="button" className="btn-secondary" style={{ padding: '4px 8px' }}
                    aria-label={`${t('settings.shortcuts.clear')} — ${command}`} disabled={locked || Boolean(recording) || !binding}
                    onClick={() => void apply({ ...overrides, [id]: null })}>×</button>
                  <button type="button" className="btn-secondary" style={{ padding: '4px 8px' }}
                    aria-label={`${t('settings.shortcuts.reset')} — ${command}`} disabled={locked || Boolean(recording) || overrides[id] === undefined}
                    onClick={() => reset(id)}>↺</button>
                </div>
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )
}
