import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { TranslationKey } from './i18n'
import type { PublicationOptions } from './PublicationFields'

type Settings = { accessState: string; slug: string; publication: PublicationOptions }

// Keep only form choices. A reminder must never turn into a queued publication.
export function usePublicationForm(account: number | undefined, documentKey: string | undefined, initial: Settings) {
  const key = account && documentKey ? JSON.stringify(['publication-v1', account, documentKey]) : null
  const [pending] = useState<Settings | null>(() => {
    try {
      const saved = key && JSON.parse(localStorage.getItem(key) || 'null')
      return saved?.publication && typeof saved.slug === 'string' &&
        ['private', 'link', 'public'].includes(saved.accessState) ? saved : null
    } catch { return null }
  })
  const [values, setValues] = useState(pending ?? initial)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [remember, setRemember] = useState(!!pending || offline)
  const [temporary, setTemporary] = useState(!key)
  useEffect(() => {
    const lost = () => { setOffline(true); setRemember(true) }
    const back = () => setOffline(false)
    window.addEventListener('offline', lost)
    window.addEventListener('online', back)
    return () => {
      window.removeEventListener('offline', lost)
      window.removeEventListener('online', back)
    }
  }, [])
  useEffect(() => {
    if (key && remember) {
      try { localStorage.setItem(key, JSON.stringify(values)) }
      catch { setTemporary(true) }
    }
  }, [remember, key, values])
  return {
    ...values, offline, remember, temporary, account,
    change: (patch: Partial<Settings>) => setValues(old => ({ ...old, ...patch })),
    clear: () => {
      setRemember(false)
      try { if (key) localStorage.removeItem(key) } catch { /* storage unavailable */ }
    },
  }
}

export function PublicationNotice({ form, t }: {
  form: ReturnType<typeof usePublicationForm>
  t: (key: TranslationKey) => string
}) {
  const intro = 'publication-intro-v1-' + form.account
  const [visible, setVisible] = useState(() => {
    try { return !localStorage.getItem(intro) } catch { return true }
  })
  return <div role="status" style={{ fontSize: 13, marginBottom: 10 }}>
    {visible && <p className="tc-publish-intro">{t('publish.notice')} <button type="button" aria-label={t('common.close')}
      onClick={() => {
        setVisible(false)
        try { localStorage.setItem(intro, '1') } catch { /* session only */ }
      }}>×</button></p>}
    {form.remember && <strong>{t(form.offline
      ? form.temporary ? 'publish.offlineTemporary' : 'publish.offline'
      : 'publish.reminder')}</strong>}
  </div>
}

export function PublicationAccess({ form, states, t }: {
  t: (key: TranslationKey) => string
  form: ReturnType<typeof usePublicationForm>
  states: { value: string; label: string; desc: string }[]
}) {
  return <div className="tc-access">
    <div>
      {states.map(({ value, label }) => (
        <button key={value} type="button" className="modal-option"
          aria-pressed={form.accessState === value}
          onPointerDown={event => event.preventDefault()}
          onClick={() => form.change({ accessState: value })}>
          {label}
        </button>
      ))}
    </div>
    <p aria-live="polite">{states.find(state => state.value === form.accessState)?.desc}</p>
    {form.accessState !== 'private' && <>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14 }}>
        <input type="checkbox" checked={form.publication.auto_update ?? true}
          onChange={event => form.change({ publication: { ...form.publication, auto_update: event.target.checked } })} />
        {t('publish.autoUpdate')}
      </label>
      <p>{t(form.publication.auto_update === false ? 'publish.frozen' : 'publish.autoHint')}</p>
    </>}
  </div>
}

export function PublicationDialog({ children, label, onClose }: {
  children: ReactNode; label: string; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="tc-publication-shell" aria-label={label}
    onCancel={event => { event.preventDefault(); onClose() }}>
    {children}
  </dialog>
}
