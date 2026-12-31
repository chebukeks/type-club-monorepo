import { useEffect, useState } from 'react'
import { useEditorTranslation } from '../context/EditorContext'
import { inspectConditions, limits, restricted, selectedLimits, unknown } from '../utils/syncPolicy'
import { notifySyncChange } from '../utils/syncStore'
import { cacheMode } from '../utils/syncCache'

export function SyncPreferences({ account, paused, toggle }: { account: number; paused: boolean; toggle: () => void }) {
  const t = useEditorTranslation()
  const [state, update] = useState(unknown)
  const [rules, setRules] = useState(selectedLimits)
  const [startup, setStartup] = useState<boolean>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    void window.api.syncStartup?.().then(setStartup).catch(() => {})
    const refresh = () => { void inspectConditions().then(update) }
    refresh()
    const timer = setInterval(refresh, 15000)
    return () => clearInterval(timer)
  }, [])
  const blocked = restricted(state, rules)
  return <>
    {!!blocked.length && <p role="status">{t('fileSync.paused')} · {blocked.map(key =>
      t(`fileSync.${key}`) + (state[key] === null ? ' (' + t('fileSync.unknown') + ')' : '')).join(', ')}</p>}
    <details>
      <summary>{t('fileSync.conditions')}</summary>
      <label>{t('fileSync.cache')} <select defaultValue={cacheMode()}
        onChange={event => localStorage.setItem('sync-cache', event.target.value)}>
        <option value="full">{t('fileSync.full')}</option>
        <option value="open">{t('fileSync.onOpen')}</option>
        <option value="request">{t('fileSync.request')}</option>
      </select></label>
      <p>{t('fileSync.prevent')}</p>
      {limits.map(key => <div key={key}><label><input type="checkbox" checked={rules.includes(key)}
        onChange={event => {
          localStorage.setItem('sync-limit-' + key, event.target.checked ? '1' : '0')
          setRules(selectedLimits())
          notifySyncChange()
        }}/> {t(`fileSync.${key}`)} {state[key] === null && ' · ' + t('fileSync.unknown')}</label></div>)}
      <label><input type="checkbox" defaultChecked={localStorage.getItem('sync-tray') === '1'}
        onChange={event => localStorage.setItem('sync-tray', event.target.checked ? '1' : '0')}/> {t('fileSync.tray')}</label>
      {startup !== undefined && <div><label><input type="checkbox" checked={startup}
        onChange={event => {
          fail(false)
          void window.api.syncStartup?.(event.target.checked).then(setStartup).catch(() => fail(true))
        }}/> {t('fileSync.startup')}</label></div>}
      {failed && <p role="alert">{t('fileSync.failed')}</p>}
      {!paused && <div className="tc-sync-actions"><button onClick={() => {
        toggle()
        localStorage.setItem('sync-pause-' + account + '-until', String(Date.now() + 3600000))
      }}>{t('fileSync.hour')}</button>
      <button onClick={() => {
        toggle()
        const tomorrow = new Date()
        tomorrow.setHours(24, 0, 0, 0)
        localStorage.setItem('sync-pause-' + account + '-until', String(tomorrow.getTime()))
      }}>{t('fileSync.tomorrow')}</button></div>}
    </details>
  </>
}
