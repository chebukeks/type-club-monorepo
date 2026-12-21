import { Check } from 'lucide-react'
import type { MergePart } from '../../../../packages/editor/src/editor/reconcileMarkdown'
import type { TranslationKey } from '../../../../packages/editor/src/i18n'

export function MergeBlocks({ parts, choices, pickPart, showBase, disk, t }: {
  parts: MergePart[]
  choices: Record<number, string>
  pickPart: (index: number, value: string) => void
  showBase: boolean
  disk?: boolean
  t: (key: TranslationKey) => string
}) {
  let number = 0
  return (
      <div className="tc-merge-body">
        {parts.map((part, i) => {
          if ('text' in part) return part.text && <pre key={i} className="tc-merge-context">{part.text}</pre>
          const both = part.local + (part.local && part.remote && !part.local.endsWith('\n') ? '\n' : '') + part.remote
          return <section className="tc-hunk" key={i}>
            <div className="tc-hunk-tools">
              <strong>{t('desktop.conflict')} {++number}</strong>
              {i in choices && <Check size={16}/>}
              <button aria-pressed={choices[i] === part.local} onClick={() => pickPart(i, part.local)}>{t(disk ? 'fileSync.editor' : 'desktop.takeLocal')}</button>
              <button aria-pressed={choices[i] === part.remote} onClick={() => pickPart(i, part.remote)}>{t(disk ? 'fileSync.disk' : 'desktop.takeRemote')}</button>
              <button aria-pressed={choices[i] === both} onClick={() => pickPart(i, both)}>{t('desktop.both')}</button>
            </div>
            <div className="tc-hunk-local"><strong>{t(disk ? 'fileSync.editor' : 'fileSync.local')}</strong><pre>{part.local || t('fileSync.deleted')}</pre></div>
            <div className="tc-hunk-online"><strong>{t(disk ? 'fileSync.disk' : 'fileSync.online')}</strong><pre>{part.remote || t('fileSync.deleted')}</pre></div>
            {showBase && <details><summary>{t('fileSync.base')}</summary><pre>{part.base}</pre></details>}
          </section>
        })}
      </div>
  )
}
