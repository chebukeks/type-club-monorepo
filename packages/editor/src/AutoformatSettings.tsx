import { useEffect, useReducer } from 'react'
import { enabled, observeOptions, options, setOption } from './editor/autoformat'
import type { TranslationKey } from './i18n'

export function AutoformatSettings({ t }: { t: (key: TranslationKey) => string }) {
  const [, refresh] = useReducer(value => value + 1, 0)
  useEffect(() => observeOptions(refresh), [])
  return <section className="space-y-2 text-sm" aria-label={t('md.settings')}>
    {options.map(option => <label key={option} className="flex items-center justify-between gap-4 py-2 cursor-pointer">
      {t(`md.${option}`)}
      <input type="checkbox" className="w-4 h-4 accent-blue-500" checked={enabled(option)}
        onChange={event => setOption(option, event.currentTarget.checked)} />
    </label>)}
  </section>
}
