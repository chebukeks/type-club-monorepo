import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { AuthProvider } from '../src/context/AuthContext'
import { EditorProvider, useEditor, useEditorPanels, useEditorTranslation } from '../src/context/EditorContext'

let editor: ReturnType<typeof useEditor>
let panels: ReturnType<typeof useEditorPanels>
let renders = 0
let translations = 0

function Body() {
  editor = useEditor()
  return null
}
function Navigation() {
  panels = useEditorPanels()
  renders++
  return null
}
function Labels() {
  useEditorTranslation()
  translations++
  return null
}

createRoot(document.body.appendChild(document.createElement('main'))).render(
  <AuthProvider><EditorProvider><Body/><Navigation/><Labels/></EditorProvider></AuthProvider>
)

function run() {
  const dispatch = (action: Parameters<typeof editor.dispatch>[0]) => flushSync(() => editor.dispatch(action))
  const open = (fileName: string) => dispatch({ type: 'OPEN_FILE', payload: { fileName, filePath: '/' + fileName, content: '' } })
  open('a.md')
  const tabId = editor.state.activeTabId!
  const edit = (content: string) => dispatch({ type: 'UPDATE_CONTENT', payload: { tabId, content } })
  edit('a')
  if (!panels.state.tabs.find(t => t.id === tabId)?.isModified) throw Error('missing dirty flag')
  const before = renders
  const labels = translations
  for (let n = 0; n < 100; n++) edit('a' + n)
  dispatch({ type: 'SAVE_SCROLL_POSITION', payload: { tabId, scrollTop: 200 } })
  if (editor.state.tabs.find(t => t.id === tabId)?.content !== 'a99') throw Error('stale body')
  if (before !== renders || labels !== translations) throw Error('extra panel renders ' + (renders - before))
  open('b.md')
  if (panels.state.activeTabId === tabId) throw Error('missing tab change')
  dispatch({ type: 'SET_ACTIVE_TAB', payload: { tabId } })
  if (panels.state.activeTabId !== tabId) throw Error('stale navigation')
  dispatch({ type: 'MARK_SAVED', payload: { tabId } })
  if (panels.state.tabs.find(t => t.id === tabId)?.isModified) throw Error('stale dirty flag')
  dispatch({ type: 'SET_LANGUAGE', payload: { language: editor.state.language === 'en' ? 'ru' : 'en' } })
  if (translations === labels) throw Error('stale translation')
  document.body.dataset.result = 'passed'
}
requestAnimationFrame(() => requestAnimationFrame(run))
