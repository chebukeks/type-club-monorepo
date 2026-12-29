import { useState } from 'react'
import { Download } from 'lucide-react'
import './publication.css'
import type { TranslationKey } from './i18n'

const downloadRoles = [
  ['co_author', 'role.co_author'],
  ['editor', 'role.editor'],
  ['reader', 'publish.downloadReaders'],
] as const

const checkboxModes = [
  ['disabled', 'publish.checkboxesDisabled'],
  ['temporary', 'publish.checkboxesTemporary'],
  ['persistent', 'publish.checkboxesPersistent'],
  ['document', 'publish.checkboxesDocument'],
] as const

export type PublicationOptions = {
  auto_update?: boolean
  download_roles: (typeof downloadRoles)[number][0][]
  checkbox_mode: (typeof checkboxModes)[number][0]
}

export const defaultPublication: PublicationOptions = {
  auto_update: true,
  download_roles: ['co_author', 'editor'],
  checkbox_mode: 'disabled',
}

interface PublicationFieldsProps {
  downloads?: boolean
  value: PublicationOptions
  onChange: (value: PublicationOptions) => void
  disabled?: boolean
  t: (key: TranslationKey) => string
}

export function PublicationFields({ downloads = true, value, onChange, disabled, t }: PublicationFieldsProps) {
  return (
    <fieldset disabled={disabled} style={{ display: 'grid', gap: 12, marginBottom: 16, fontSize: 13 }}>
      {downloads && <fieldset>
        <legend style={{ fontWeight: 600, marginBottom: 5 }}>{t('publish.downloadPermissions')}</legend>
        <div className="tc-download-roles">
          {downloadRoles.map(([role, label]) => {
            const selected = value.download_roles.includes(role)
            return (
              <button
                key={role}
                type="button"
                className="tc-role-filter"
                aria-pressed={selected}
                onClick={() => onChange({
                  ...value,
                  download_roles: selected
                    ? value.download_roles.filter(current => current !== role)
                    : [...value.download_roles, role],
                })}
              >
                {t(label)}
              </button>
            )
          })}
        </div>
      </fieldset>}
      <label style={{ display: 'grid', gap: 5 }}>
        <span style={{ fontWeight: 600 }}>{t('publish.checkboxes')}</span>
        <select
          value={value.checkbox_mode}
          onChange={(event) => onChange({ ...value, checkbox_mode: event.target.value as PublicationOptions['checkbox_mode'] })}
          style={{
            padding: '6px 8px', border: '1px solid var(--border-default)', borderRadius: 6,
            background: 'var(--bg-input)', color: 'var(--text-primary)',
          }}
        >
          {checkboxModes.map(([mode, label]) => <option key={mode} value={mode}>{t(label)}</option>)}
        </select>
        {value.checkbox_mode === 'document' && (
          <span style={{ color: 'var(--text-muted)' }}>{t('publish.checkboxesDocumentHint')}</span>
        )}
      </label>
    </fieldset>
  )
}

export function ArticleDownload({ t, disabled, onDownload }: Pick<PublicationFieldsProps, 't' | 'disabled'> & {
  onDownload: (includeNotes: boolean) => Promise<void>
}) {
  const [includeNotes, setIncludeNotes] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function download() {
    setFailed(false)
    setBusy(true)
    try {
      await onDownload(includeNotes)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tc-download-row">
      <button type="button" disabled={disabled || busy} onClick={download}>
        <Download size={15}/>{t(busy ? 'common.loading' : 'publish.downloadArticle')}
      </button>
      <button type="button" role="switch" aria-checked={includeNotes} disabled={disabled || busy}
        onClick={() => setIncludeNotes(!includeNotes)}>
        <span aria-hidden="true"/>{t('publish.withNotes')}
      </button>
      {failed && <p role="alert">{t('publish.downloadFailed')}</p>}
    </div>
  )
}
