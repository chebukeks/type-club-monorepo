import { createRoot } from 'react-dom/client'
import { AuthProvider } from '../../apps/desktop/src/context/AuthContext'
import { EditorProvider, useEditor } from '../../apps/desktop/src/context/EditorContext'
import { ShortcutProvider } from '../../apps/desktop/src/context/ShortcutContext'
import { MarkdownEditor } from '../../apps/desktop/src/components/MarkdownEditor'
import { SyncCenter, useDesktopSync } from '../../apps/desktop/src/components/SyncCenter'
import { PublishModal } from '../../apps/desktop/src/components/PublishModal'
import { api, articlesApi, authApi, setToken } from '../../apps/desktop/src/api'
import { syncStore } from '../../apps/desktop/src/utils/syncStore'
import { useFileSync } from '../../apps/desktop/src/hooks/useFileSync'
import { beginTransfer, closeAfterSync, inspectConditions, policyBlocked } from '../../apps/desktop/src/utils/syncPolicy'
import { useState } from 'react'

// Mount the actual desktop editor in a disposable Tauri WebView. Only the
// filesystem bridge is simulated so changes can be replayed deterministically.
let editor: ReturnType<typeof useEditor>
let sync: ReturnType<typeof useFileSync>
function Queue() {
  sync = useFileSync(1, true)
  return null
}
let notify: (change: { files: string[], tree: boolean }) => void
let disk = 'first'
const file = 'docs/example.md'
let step = 'mount'
const writes: string[] = []
const noop = () => {}
window.api = {
  getFilesToOpen: async () => [file],
  storeGet: async () => undefined,
  storeSet: async () => {},
  storeGetAll: async () => ({ autosave: false }),
  onOpenFiles: () => noop,
  onBeforeClose: () => noop,
  watchWorkspace: async () => {},
  onWorkspaceChanged: (cb: typeof notify) => { notify = cb; return noop },
  readFile: async () => disk,
  writeFile: async (_: string, value: string, expected: string) => {
    if (expected !== disk) throw Error('stale base')
    writes.push(value)
    disk = value
    return true
  },
} as unknown as typeof window.api

function Center() {
  editor = useEditor()
  return <SyncCenter account={1}><Actions/></SyncCenter>
}
function Actions() {
  const controller = useDesktopSync()!
  const [publish, show] = useState(false)
  return <>
    <button id="publish" onClick={() => show(true)}/>
    {publish && <PublishModal onClose={() => show(false)}/>}
    <button id="article" onClick={() => controller.request({ path: file })}/>
    <button id="online" onClick={() => controller.request({ article: 90, title: 'Document' })}/>
    <button id="project" onClick={() => controller.request({ root: 'docs/manual' })}/>
    {controller.settings}
  </>
}
function Editor() {
  editor = useEditor()
  const [publish, show] = useState(false)
  const [generation, restart] = useState(0)
  return <><MarkdownEditor /><button id="review" onClick={() => show(true)} />
    <button id="restart" onClick={() => restart(old => old + 1)} />
    <Queue key={generation} />
    {publish && <PublishModal onClose={() => show(false)} />}</>
}

async function wait(name: string, check: () => boolean) {
  step = name
  for (let i = 0; i < 80; i++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw Error(name)
}

async function run() {
  const root = createRoot(document.body.appendChild(document.createElement('main')))
  root.render(<AuthProvider><ShortcutProvider><EditorProvider><Editor /></EditorProvider></ShortcutProvider></AuthProvider>)
  await wait('startup', () => editor?.state.tabs[0]?.content === 'first')
  await editor.setEditorMode('raw')
  const area = () => document.querySelector('textarea')
  await wait('raw', () => area()?.value === 'first')
  disk = 'external\r\ntext'
  notify({ files: [file], tree: false })
  await wait('external', () => area()?.value === 'external\ntext')
  await editor.setEditorMode('seamless')
  await wait('visual', () => !area() && !!document.querySelector('.ProseMirror'))
  await editor.saveActiveFile()
  if (writes[0] !== 'external\r\ntext') throw Error('stale write')
  await editor.setEditorMode('raw')
  await wait('second-raw', () => area()?.value === 'external\ntext')
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area(), 'local\nedit')
  area()!.dispatchEvent(new Event('input', { bubbles: true }))
  await wait('typing', () => editor.state.tabs[0].isModified)
  disk = 'second external edit'
  notify({ files: [file], tree: false })
  await editor.setEditorMode('seamless')
  await wait('finish', () => !area())
  if (editor.state.tabs[0].content !== 'local\r\nedit' || writes.length !== 1) throw Error('lost edit')
  let submissions = 0
  articlesApi.create = async () => { submissions++; throw Error('unexpected publish') }
  document.querySelector<HTMLButtonElement>('#review')!.click()
  const submit = () => document.querySelector<HTMLButtonElement>('.modal-panel .btn-primary')
  await wait('publication', () => !!submit())
  window.dispatchEvent(new Event('offline'))
  await wait('offline', () => !!submit()?.disabled)
  document.querySelectorAll<HTMLButtonElement>('.modal-option')[2].click()
  if (document.querySelector('.tc-edition button')) throw Error('desktop reader preview')
  window.dispatchEvent(new Event('online'))
  await wait('reconnected', () => submit()?.disabled === false)
  if (submissions || editor.state.tabs[0].articleId || writes.length !== 1) throw Error('unexpected side effect')
  step = 'queue-create'
  setToken('test-session', false)
  const path = 'docs/second.md'
  const link = { id: 'local', title: 'Document', account: 1, path, mode: 'manual' as const }
  await sync.put(link)
  await sync.runAll()
  const operations = new Set<string>()
  api.post = async <T,>(_url: string, value: any) => {
    if (_url.startsWith('/file-sync/activity')) return true as T
    operations.add(value.operation_id)
    if (operations.size !== 1) throw Error('duplicate')
    return { article_id: 17, revision: 'r' } as T
  }
  const success = api.post
  api.post = async (...args) => { await success(...args); throw Error('lost response') }
  await sync.run(link.id, true)
  if (!(await syncStore.list(1))[0]?.pending || (await syncStore.list(2)).length) throw Error('account isolation')
  api.post = success
  const prior = sync
  document.querySelector<HTMLButtonElement>('#restart')!.click()
  await wait('queue-resume', () => sync !== prior && !!sync.links[0]?.pending)
  const result = await sync.run(link.id, true)
  if (result?.state !== 'synced' || result.link.article !== 17 || operations.size !== 1) throw Error('queue')
  await syncStore.put({ ...link, id: 'duplicate' }).then(() => { throw Error('duplicate path') },
    err => { if (err.name !== 'ConstraintError') throw err })
  await syncStore.put({ ...link, id: 'duplicate', article: 17, path: file }).then(() => { throw Error('duplicate article') },
    err => { if (err.name !== 'ConstraintError') throw err })
  step = 'deferred-conflict'
  disk = 'first change'
  api.get = async <T,>() => ({ article_id: 17, revision: 'r2', content: 'other change', title: 'Document' } as T)
  const conflict = await sync.run(link.id, true)
  if (conflict?.state !== 'review') throw Error('review')
  await syncStore.remember(link.id, { review: conflict.review, text: 'work in progress' })
  authApi.me = async () => ({ id: 1 } as Awaited<ReturnType<typeof authApi.me>>)
  api.get = async <T,>() => [] as T
  for (let i = 1; i < 8; i++) {
    await syncStore.put({ ...link, id: 'manual-' + i, path: 'docs/section-' + i + '.md' })
  }
  window.api.openFolder = async () => 'docs/manual'
  window.api.syncRoot = async () => ({ repository:false, branch:null, available:100000 })
  window.api.syncSizes = async () => [[12, '1']]
  window.api.readDir = async () => [{ name:'hello.md', path:'docs/manual/hello.md', isDirectory:false }]
  root.render(<AuthProvider key="account"><ShortcutProvider><EditorProvider><Center/></EditorProvider></ShortcutProvider></AuthProvider>)
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)
  const review = '.tc-device-link .tc-subitems .tc-review'
  await wait('connections', () => !!button(review))
  button('#online')!.click()
  await wait('connect', () => !!button('.tc-sync-form .primary'))
  if (document.querySelectorAll('.tc-sync-form button').length !== 2) throw Error('duplicate choices')
  const colors = new Set<string>()
  for (const language of ['ru', 'en'] as const) {
    await editor.setLanguage(language)
    await wait('language-' + language, () => document.querySelector('dialog.tc-sync h2')?.textContent ===
      (language === 'ru' ? 'Подключить статью' : 'Connect an article'))
    for (const theme of ['light', 'dark'] as const) {
      await editor.setTheme(theme)
      const dialog = document.querySelector<HTMLDialogElement>('dialog.tc-sync')!
      colors.add(getComputedStyle(dialog).backgroundColor)
      step = ['layout', language, theme, dialog.clientWidth, dialog.scrollWidth].join('-')
      if (dialog.scrollWidth > dialog.clientWidth + 1 || !dialog.open) throw Error('layout')
      const control = dialog.querySelector<HTMLButtonElement>('button')!
      control.focus()
      if (document.activeElement !== control) throw Error('focus')
    }
  }
  step = 'theme-' + Array.from(colors).join('-')
  if (colors.size !== 2) throw Error('theme')
  button('.tc-sync header button')!.click()
  await wait('article-entry', () => !button('dialog.tc-sync'))
  button('#article')!.click()
  await wait('article-choice', () => !!button('.tc-sync-form .primary:enabled'))
  if (document.querySelector<HTMLSelectElement>('.tc-sync-form select')?.value !== 'manual') throw Error('default mode')
  button('.tc-sync header button')!.click()
  await wait('project-entry', () => !button('dialog.tc-sync'))
  button('#project')!.click()
  await wait('project-name', () => !!button('.tc-sync-form fieldset button.primary:enabled'))
  button('.tc-sync-form fieldset button.primary')!.click()
  await wait('project-preview', () => !!document.querySelector('.tc-sync-tree')?.textContent?.includes('hello.md'))
  button('.tc-sync-form fieldset > button:last-child')!.click()
  await wait('return-to-home', () => !button('dialog.tc-sync') && !!button(review))
  button(review)!.closest('details')!.open = true
  button(review)!.click()
  await wait('deferred-review', () => document.querySelector<HTMLTextAreaElement>('dialog.tc-sync > label textarea')?.value === 'work in progress')
  const resultField = () => document.querySelector<HTMLTextAreaElement>('dialog.tc-sync > label textarea')?.value
  const side = '.tc-hunk-tools button'
  let prompted = false
  window.confirm = () => { prompted = true; return false }
  button(side)!.click()
  if (!prompted || resultField() !== 'work in progress') throw Error('overwrite without consent')
  window.confirm = () => true
  button(side)!.click()
  await wait('accepted replacement', () => resultField() === conflict.review.disk)
  button('dialog.tc-sync footer button')!.click()
  await wait('reopen review', () => !button('dialog.tc-sync') && !!button(review))
  button(review)!.closest('details')!.open = true
  button(review)!.click()
  await wait('replacement persisted', () => resultField() === conflict.review.disk)
  button('dialog.tc-sync .tc-undo')!.click()
  await wait('restored manual draft', () => resultField() === 'work in progress')
  if (writes.length !== 1 || operations.size !== 1) throw Error('unexpected write')
  button('.tc-merge footer button')!.click()
  await wait('close-review', () => !button('dialog.tc-sync'))
  articlesApi.create = async data => {
    submissions++
    return { ...data, id: 51 } as Awaited<ReturnType<typeof articlesApi.create>>
  }
  button('#publish')!.click()
  const checkbox = () => document.querySelector<HTMLInputElement>('.tc-publish-sync input[type=checkbox]')
  await wait('publish-with-sync', () => !!checkbox())
  if (checkbox()!.checked) throw Error('sync requires opt-in')
  checkbox()!.click()
  await wait('opt-in', () => !!checkbox()?.checked && !!submit() && !submit()!.disabled)
  submit()!.click()
  await wait('link-on-create', () => document.querySelectorAll('.tc-device-link').length === 9)
  const published = await syncStore.byArticle(1, 51)
  if (submissions !== 1 || published?.path !== file || published.mode !== 'manual' ||
      published.base !== disk || writes.length !== 1) throw Error('published link')
  step = 'tray-and-power'
  const exits: string[] = []
  window.api.confirmClose = () => exits.push('closed')
  window.api.syncTray = async () => { exits.push('hidden') }
  window.confirm = () => true
  await closeAfterSync('', '', '')
  const done = beginTransfer()
  await closeAfterSync('', '', '')
  if (exits.join() !== 'closed,hidden') throw Error('premature exit')
  done()
  localStorage.setItem('sync-tray', '1')
  await closeAfterSync('', '', '')
  if (exits.join() !== 'closed,hidden,closed,hidden') throw Error('tray')
  localStorage.setItem('sync-limit-battery', '1')
  await inspectConditions()
  if (!policyBlocked()) throw Error('unknown state')
  window.api.syncConditions = async () => ({ battery: false, roaming: true, mobile: null, metered: null })
  await inspectConditions()
  if (policyBlocked()) throw Error('mains power')
  document.title = 'probe-ok'
}

window.addEventListener('error', event => { document.title = 'probe-' + step + '-' + event.message.slice(0, 100) })
run().catch(() => { document.title = 'probe-' + step })
