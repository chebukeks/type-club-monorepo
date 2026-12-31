import { useLiveFile } from '../../src/hooks/useLiveFile'
import { syncStore } from '../../src/utils/syncStore'
import { cacheImages, resolveCached } from '../../src/utils/syncCache'
import { applyProject, previewProject } from '../../src/utils/projectExchange'
import { desktopPaths } from '../../src/utils/desktopPaths'
import { buildTree } from '../../src/utils/workspaceTree'
import { sendMarkdown } from '../../src/utils/syncTransfer'
import { selectionDrag } from '../../src/selectionDrag'
import { EditorState, TextSelection } from 'prosemirror-state'
import { schema } from 'prosemirror-schema-basic'
import { Schema } from 'prosemirror-model'
import { addListNodes } from 'prosemirror-schema-list'
import { history, undo } from 'prosemirror-history'
import { createRoot } from 'react-dom/client'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { api, ApiError, articlesApi, authApi, collaborationApi, setToken, type User } from '../../src/api'
import { config } from '../../src/config'
import { useArticleRole } from '../../src/hooks/useArticleRole'
import { useCollaboration } from '../../src/hooks/useCollaboration'

declare const TEST_PASSWORD: string
let step = 'startup'
function check(value: unknown): asserts value {
  if (!value) throw Error(step)
}
async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 50; i++) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error(step)
}

let localRoom: ReturnType<typeof useLiveFile>
function Linked({ user }: { user: User }) {
  localRoom = useLiveFile(localTab, user, true)
  return null
}
const localTab = { id: 'tab', filePath: 'docs/test.md', fileName: 'test.md',
  content: 'Из файла', diskContent: 'Из файла', isModified: false, scrollTop: 0 }

let room: ReturnType<typeof useCollaboration>
let role: ReturnType<typeof useArticleRole>
function Session({ id, user }: { id: number; user: User | null }) {
  role = useArticleRole(id, user)
  room = useCollaboration(id, user, role)
  return null
}

async function checkSelectionDrag() {
  const { EditorView } = await import('prosemirror-view')
  const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('abc def'))])
  const view = new EditorView(document.body, {
    state: EditorState.create({doc, selection: TextSelection.create(doc, 1, 4), plugins: [history(), selectionDrag]}),
  })
  view.dom.style.whiteSpace = 'pre-wrap'
  view.focus()
  const mouse = (name: string, pos: number) => {
    const rect = view.coordsAtPos(pos)
    view.dom.dispatchEvent(new MouseEvent(name, {bubbles: true, cancelable: true,
      buttons: name === 'mouseup' ? 0 : 1, clientX: rect.left, clientY: (rect.top + rect.bottom) / 2}))
  }
  mouse('mousedown', 2)
  mouse('mousemove', 8)
  mouse('mouseup', 8)
  check(view.state.doc.textContent === ' defabc')
  check(undo(view.state, view.dispatch) && view.state.doc.eq(doc))
  step = 'selection-list-drag'
  const list = new Schema({nodes: addListNodes(schema.spec.nodes, 'paragraph block*', 'block'), marks: schema.spec.marks})
  const item = (text: string) => list.node('list_item', null, list.node('paragraph', null, list.text(text)))
  const items = list.node('doc', null, list.node('bullet_list', null, [item('abc def'), item('xyz')]))
  view.updateState(EditorState.create({doc: items, selection: TextSelection.create(items, 3, 6), plugins: [history(), selectionDrag]}))
  view.focus()
  mouse('mousedown', 4)
  mouse('mousemove', 17)
  mouse('mouseup', 17)
  check(view.state.doc.eq(list.node('doc', null, list.node('bullet_list', null, [item(' def'), item('xyzabc')]))))
  check(undo(view.state, view.dispatch) && view.state.doc.eq(items))
  view.destroy()
}

async function run() {
  step = 'selection-drag'
  await checkSelectionDrag()
  const sockets = new Set<WebSocket>()
  window.WebSocket = class extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      sockets.add(this)
      this.addEventListener('close', () => sockets.delete(this))
    }
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  step = 'login'
  const author = await authApi.login({ email: ' user@example.com ', password: TEST_PASSWORD, remember_me: false })
  setToken(author.access_token, false)
  const user = await authApi.me()
  check(user.nickname === 'author' && !localStorage.getItem('access_token'))
  step = 'qr'
  const qr = await authApi.initQr()
  check((await authApi.getQrStatus(qr.session_id)).status === 'pending')
  await authApi.approveQr(qr.session_id)
  const approved = await authApi.getQrStatus(qr.session_id)
  check(approved.access_token)
  setToken(approved.access_token, false)
  check((await authApi.me()).id === user.id)
  await authApi.logout()
  setToken(author.access_token, false)
  step = 'idempotent-file-create'
  type Receipt = { article_id: number; revision: string }
  const syncPath = '/file-sync/articles'
  {
  const createFile = { operation_id: crypto.randomUUID(), title: 'Документ', content: 'Исходник' }
  const [first, repeated] = await Promise.all([0, 1].map(() => api.post<Receipt>(syncPath, createFile)))
  check(first.article_id === repeated.article_id && first.revision === repeated.revision)
  check((await articlesApi.get(first.article_id)).access_state === 'private')
  await api.post(syncPath, { ...createFile, content: 'Другой' })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 409))
  step = 'idle-file-commit'
  const filePath = syncPath + '/' + first.article_id
  const edit = { operation_id: crypto.randomUUID(), expected: first.revision, content: 'Изменено' }
  const saved = await api.post<Receipt>(filePath, edit)
  check(saved.revision !== first.revision && (await api.post<Receipt>(filePath, edit)).revision === saved.revision)
  await api.post(filePath, { ...edit, operation_id: crypto.randomUUID() })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 409))
  check((await articlesApi.get(first.article_id)).content === edit.content)
  step = 'transfer-interrupted'
  const transfer = crypto.randomUUID()
  const large = 'я'.repeat(131071) + '🐈' + 'x'.repeat(1024 * 1024)
  const destination = { article: first.article_id, expected: saved.revision }
  let allowed = true
  const interrupted = { ...api, post: async <T,>(url: string, data: unknown) => {
    const result = await api.post<T>(url, data)
    allowed = false
    return result
  } }
  await sendMarkdown(interrupted, () => allowed, transfer, large, destination)
    .then(() => check(false), () => check(!allowed))
  check((await articlesApi.get(first.article_id)).content === edit.content)
  check((await api.get<number[]>('/file-sync/transfers/' + transfer)).length === 1)
  step = 'transfer-restarted'
  await sendMarkdown(api, () => true, transfer, large, destination)
  check((await articlesApi.get(first.article_id)).content === large)
  step = 'cloud-trash'
  await articlesApi.delete(first.article_id)
  await articlesApi.get(first.article_id).then(() => check(false), e => check(e instanceof ApiError && e.status === 404))
  await api.get(filePath).then(() => check(false), e => check(e instanceof ApiError && e.status === 404))
  check((await api.get<{id:number}[]>('/trash/articles')).some(row => row.id === first.article_id))
  await api.post('/trash/articles/' + first.article_id + '/restore')
  check((await articlesApi.get(first.article_id)).content === large)
  }
  step = 'create'
  const localNote = '<span class="suggestion-note" data-note-id="n" data-sug-author-id="0" data-sug-author-name="Советчик" data-note-text="draft-note"></span>'
  const { id } = await articlesApi.create({ title: 'Проверка', slug: 'sample', content: 'Начало' + localNote })
  step = 'list'
  check((await articlesApi.myListPaged({ q: 'Проверка' })).some(a => a.id === id))
  step = 'update'
  await articlesApi.update(id, {
    title: 'Новый заголовок', access_state: 'public',
    publication: { download_roles: ['co_author', 'editor'], checkbox_mode: 'disabled', auto_update: false },
  })
  check((await articlesApi.get(id)).access_state === 'public')
  step = 'local-note-publication'
  const original = (await articlesApi.download(id)).content
  check(original.includes('draft-note') && original.includes('data-sug-author-id="' + user.id + '"'))
  check(original.includes('data-sug-author-name="' + user.nickname + '"'))
  setToken(null)
  check((await articlesApi.get(id)).content === 'Начало')
  setToken(author.access_token, false)
  step = 'image'
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 8
  const blob = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!)))
  check((await articlesApi.uploadImage(id, new File([blob], 'pixel.png', { type: 'image/png' }))).url)
  step = 'share'
  const link = await collaborationApi.generateLink(id, 'co_author', true)
  const review = await articlesApi.create({ title: 'Рецензия', slug: 'review', content: 'Текст' })
  const reviewLink = await collaborationApi.generateLink(review.id, 'editor', true)
  root.render(<Session id={id} user={user} />)
  step = 'author-role'
  await until(() => role === 'author' && room?.synced)
  const previous = room.config
  step = 'second-user'
  const partner = await authApi.login({ email: 'test@example.com', password: TEST_PASSWORD })
  setToken(partner.access_token)
  check((await articlesApi.get(id)).content === 'Начало')
  await api.post('/articles/shared/' + link.token + '/join')
  check((await articlesApi.get(id)).content === original)
  const second = await authApi.me()
  root.render(<Session id={id} user={second} />)
  step = 'coauthor-role'
  await until(() => role === 'co_author' && room.synced && room.config !== previous)
  await until(() => sockets.size === 1)
  step = 'author-only-publication'
  await articlesApi.update(id, { access_state: 'private' })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  check((await articlesApi.get(id)).access_state === 'public')
  step = 'peer-sync'
  const doc = new Y.Doc()
  const peer = new WebsocketProvider(config.collabWsUrl, 'article-' + id, doc, {
    disableBc: true, params: { articleId: String(id), token: author.access_token },
  })
  peer.awareness.setLocalStateField('user', { name: 'author' })
  const fragment = doc.getXmlFragment('content')
  await until(() => peer.synced && room.peers === 2 && fragment.length > 0)
  step = 'edit'
  const paragraph = new Y.XmlElement('paragraph')
  paragraph.insert(0, [new Y.XmlText('Вместе')])
  fragment.push([paragraph])
  await until(() => !!room.config?.yXmlFragment.toString().includes('Вместе'))
  step = 'reconnect'
  const clientSocket = [...sockets].find(socket => socket !== peer.ws)
  check(clientSocket)
  clientSocket.close()
  await until(() => !sockets.has(clientSocket) && sockets.size === 2 && room.connected && room.synced && room.peers === 2)
  await until(() => [...peer.awareness.getStates().values()].some(state => state.user?.name === second.nickname))
  step = 'reply'
  const reply = new Y.XmlElement('paragraph')
  reply.insert(0, [new Y.XmlText('Ответ')])
  room.config!.yXmlFragment.push([reply])
  await until(() => fragment.toString().includes('Ответ'))
  step = 'persist'
  await until(async () => (await articlesApi.get(id)).content.includes('Ответ'))
  check((await articlesApi.get(id)).content.includes('draft-note'))
  step = 'frozen-reader-edition'
  setToken(null)
  check((await articlesApi.get(id)).content === 'Начало')
  setToken(partner.access_token)
  const publish_snapshot = { title: 'Проверенная версия', content: 'Проверено' }
  await articlesApi.update(id, { publish_snapshot })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  setToken(author.access_token, false)
  const working = await articlesApi.update(id, { publish_snapshot })
  check(working.content.includes('Ответ') && working.publication_status === 'changed')
  setToken(null)
  const published = await articlesApi.get(id)
  check(published.content === publish_snapshot.content && published.title === publish_snapshot.title)
  step = 'restore-withdrawn-edition'
  const restorePath = '/articles/' + id + '/restore-publication'
  const restoreData = { working_content: working.content, published_content: published.content }
  setToken(partner.access_token)
  await api.post(restorePath, restoreData)
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  setToken(author.access_token, false)
  await articlesApi.update(id, { access_state: 'private' })
  await api.post(restorePath, { ...restoreData, working_content: 'Устаревший текст' })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 409))
  await api.post(restorePath, restoreData)
  await until(() => fragment.toString().includes('Проверено') && !fragment.toString().includes('Ответ'))
  const restored = await articlesApi.get(id)
  check(restored.content === published.content && restored.publication_status === 'withdrawn')
  step = 'active-file-commit'
  const activeFile = syncPath + '/' + id
  const base = await api.get<Receipt>(activeFile)
  const liveEdit = { operation_id: crypto.randomUUID(), expected: base.revision, content: 'Из файла' }
  const committed = await api.post<Receipt>(activeFile, liveEdit)
  await until(() => fragment.toString().includes('Из файла'))
  check((await api.get<Receipt>(activeFile)).revision === committed.revision)
  setToken(partner.access_token)
  check((await api.get<{ role: string }>(activeFile)).role === 'co_author')
  await api.post(activeFile, liveEdit).then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  setToken(null)
  await articlesApi.get(id).then(() => check(false), e => check(e instanceof ApiError && [403, 404].includes(e.status)))
  setToken(partner.access_token)
  peer.destroy()
  doc.destroy()
  step = 'peer-left'
  await until(() => room.peers === 1)
  step = 'editor-role'
  await api.post('/articles/shared/' + reviewLink.token + '/join')
  root.render(<Session id={review.id} user={second} />)
  await until(() => role === 'editor' && room.synced && sockets.size === 1)
  await articlesApi.update(review.id, { access_state: 'public' })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  check((await articlesApi.get(review.id)).access_state === 'private')
  step = 'advisor-offline-proposal'
  const reviewPath = syncPath + '/' + review.id
  const advisorCopy = await api.get<Receipt & {role: string}>(reviewPath)
  check(advisorCopy.role === 'editor')
  const proposed = { operation_id: crypto.randomUUID(), role: 'editor', expected: advisorCopy.revision, content: 'Предложение' }
  const forbiddenSync = (p: Promise<unknown>) => p.then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  await forbiddenSync(api.post(reviewPath, { ...proposed, role: 'co_author' }))
  await api.post(reviewPath, proposed)
  await api.post(reviewPath, proposed)
  check((await articlesApi.get(review.id)).content === 'Текст')
  setToken(author.access_token, false)
  const inbox = reviewPath + '/proposals'
  check((await api.get<unknown[]>(inbox)).length === 1)
  await api.post(inbox + '/' + proposed.operation_id + '/reject')
  setToken(partner.access_token)
  check((await api.get<{status: string}>(inbox + '/' + proposed.operation_id)).status === 'rejected')
  const retry = { ...proposed, operation_id: crypto.randomUUID() }
  await api.post(reviewPath, retry)
  setToken(author.access_token, false)
  await api.post(inbox + '/' + retry.operation_id + '/accept')
  check((await articlesApi.get(review.id)).content === retry.content)
  step = 'advisor-download-revocation'
  await articlesApi.update(review.id, { publication: { download_roles: [], checkbox_mode: 'disabled' } })
  setToken(partner.access_token)
  await forbiddenSync(api.get(reviewPath))
  await forbiddenSync(api.post(reviewPath, retry))
  check((await articlesApi.get(review.id)).content === retry.content)
  step = 'project-create'
  setToken(author.access_token, false)
  const project = await api.post<{id: number}>('/projects', { name: 'Мир' })
  const path = '/projects/' + project.id
  step = 'project-sync-placement'
  await api.post(path + '/folders', { folder: 'Пустая' })
  const placement = { project: project.id, folder: 'Пустая' }
  const connected = await api.post<Receipt>(syncPath, { operation_id: crypto.randomUUID(),
    title: 'Markdown', content: 'Исходник', placement })
  check((await articlesApi.get(connected.article_id)).access_state === 'private')
  await api.post(syncPath + '/' + connected.article_id, { operation_id: crypto.randomUUID(),
    expected: connected.revision, content: 'Изменено', placement: { ...placement, folder: 'Другая' } })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 409))
  await api.post(syncPath + '/' + connected.article_id, { operation_id: crypto.randomUUID(),
    expected: connected.revision, content: 'Изменено', placement })
  check((await articlesApi.get(connected.article_id)).content === 'Изменено')
  type TreeRow = { id: number; folders?: string[]; articles?: {id: number; folder: string; my_roles: string[]; can_download: boolean}[] }
  const sidebar = async () => (await api.get<TreeRow[]>('/projects?tree=true')).find(p => p.id === project.id)
  const ownedProject = await sidebar()
  check(ownedProject?.folders?.includes(placement.folder) === true)
  check(ownedProject?.articles?.some(a => a.id === connected.article_id && a.folder === placement.folder && a.my_roles.includes('author') && a.can_download) === true)
  step = 'native-project-tree'
  const folder = (window as unknown as { probeFolder: string }).probeFolder
  const invoke = window.__TAURI__.core.invoke
  const conditions = await invoke<Record<string, boolean | null>>('sync_conditions')
  check(['mobile','metered','roaming','battery'].every(key => conditions[key] === null || typeof conditions[key] === 'boolean'))
  const paths = desktopPaths(folder.includes('\\'))
  window.api = {
    ...paths,
    syncRoot: (path: string) => invoke('sync_root', { path }),
    syncSizes: (root: string, paths: string[]) => invoke('sync_sizes', { root, paths }),
    syncCreate: (root: string, relative: string, content?: string) => invoke('sync_create', { root, relative, content }),
    readDir: async (dirPath: string) => buildTree(dirPath, await invoke('read_dir', { dirPath }), paths.joinPath),
  } as unknown as typeof window.api
  const testRoot = { id: crypto.randomUUID(), project: project.id, account: user.id, name: 'Docs',
    root: folder, includeNew: false, branch: 'main', mode: 'manual' as const, rules: 'personal/' }
  await syncStore.putProject(testRoot)
  const preview = await previewProject(testRoot)
  check(preview.documents === 2 && preview.bytes === 10)
  check(preview.rows.some(row => row.direction === 'folder' && row.relative === 'empty'))
  check(preview.rows.some(row => row.direction === 'download' && row.relative === 'Пустая/Markdown.md'))
  step = 'native-project-download'
  await applyProject(testRoot, preview.rows.filter(row => row.direction !== 'upload'),
    { put: syncStore.put, run: async () => {} }, true)
  const nativePath = paths.joinPath(folder, 'Пустая', 'Markdown.md')
  check(await invoke('read_file', {filePath: nativePath}) === 'Изменено')
  await window.api.syncCreate(folder, 'Пустая/Markdown.md', 'other').then(() => check(false), () => {})
  check(await invoke('read_file', {filePath: nativePath}) === 'Изменено')
  check((await api.get<{folders: string[]}>(path)).folders.includes('empty'))
  step = 'image-cache'
  const png = new File([new Uint8Array([137,80,78,71,13,10,26,10])], 'test.png', {type:'image/png'})
  const { url } = await articlesApi.uploadImage(connected.article_id, png, { role: 'author', placement })
  const imageText = '![image](' + url + ')'
  await articlesApi.update(connected.article_id, { content: imageText })
  const imageLink = (await syncStore.list(user.id)).find(item => item.article === connected.article_id)!
  localStorage.setItem('sync-cache', 'request')
  check(await resolveCached(user.id, nativePath, url) === '')
  await cacheImages({ ...imageLink, base: imageText }, true)
  check((await resolveCached(user.id, nativePath, url)).startsWith('data:image/png;base64,'))
  check(!await syncStore.cachedImage(second.id, url))
  localStorage.removeItem('sync-cache')
  const draft = await api.post<{id: number}>(path + '/articles', {
    title: 'Порт', folder: 'Мир/Города', content: 'Берег',
  })
  await api.post(path + '/members', { nickname: second.nickname, role: 'co_author' })
  step = 'project-invitation'
  setToken(partner.access_token)
  const invitations = await api.get<{id: number; accepted: boolean}[]>('/projects')
  check(invitations.some(p => p.id === project.id && !p.accepted))
  const invitation = await sidebar()
  check(!!invitation && !invitation.folders && !invitation.articles)
  await api.get(path).then(() => check(false), e => check(e instanceof ApiError && e.status === 404))
  await api.post(path + '/accept')
  const detail = await api.get<{ articles: {id: number; folder: string}[] }>(path)
  check(detail.articles.some(a => a.id === draft.id && a.folder === 'Мир/Города'))
  check((await sidebar())?.articles?.some(a => a.id === draft.id && a.folder === 'Мир/Города' && a.my_roles.includes('co_author')) === true)
  step = 'project-permissions'
  const coPath = syncPath + '/' + draft.id
  const coCopy = await api.get<Receipt & {role: string}>(coPath)
  check(coCopy.role === 'co_author')
  const change = { operation_id: crypto.randomUUID(), role: 'co_author', expected: coCopy.revision,
    placement: { project: project.id, folder: 'Мир/Города' }, content: 'Берег моря' }
  await api.post(coPath, change)
  check((await articlesApi.get(draft.id)).content === change.content)
  await articlesApi.update(draft.id, { access_state: 'public' })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  await api.post(path + '/messages', { body: 'Где порт?' })
  type Message = { id: number; body: string; reply_to?: { text: string } }
  step = 'project-reply'
  setToken(author.access_token, false)
  const [first] = await api.get<Message[]>(path + '/messages')
  const unread = async () => (await api.get<Record<number, number>>('/projects/chat/unread'))[project.id]
  check(await unread() === first.id)
  await api.post(path + '/messages', { body: 'На берегу.\nСеверном.', reply_to_id: first.id })
  check(await unread() === first.id)
  setToken(partner.access_token)
  const [response] = await api.get<Message[]>(path + '/messages')
  check(response.reply_to?.text === first.body && response.body.includes('\n'))
  check(await unread() === response.id)
  await api.post(path + '/messages/' + response.id + '/read')
  await api.post(path + '/messages/' + first.id + '/read')
  check(await unread() === undefined)
  const { items } = await api.get<{ items: { type: string; link: string }[] }>('/notifications')
  check(items.some(n => n.type === 'project_reply' && n.link === '/my-articles?chat=' + project.id + '&message=' + response.id))
  step = 'project-leave'
  await api.delete(path + '/members/' + second.id)
  check(await unread() === undefined)
  await forbiddenSync(api.get(coPath))
  await api.get(path).then(() => check(false), e => check(e instanceof ApiError && e.status === 404))
  step = 'project-links'
  setToken(author.access_token)
  const links = path + '/links/editor'
  const { token } = await api.post<{token: string}>(links)
  const shared = '/projects/shared/' + token
  setToken(null)
  check((await api.get<{ role: string }>(shared)).role === 'editor')
  setToken(partner.access_token)
  await api.post(shared + '/join')
  await forbiddenSync(api.post(coPath, change))
  const participant = path + '/members/' + second.id
  const deny = (p: Promise<unknown>) => p.then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  await deny(api.post(path + '/articles', {title: 'Denied'}))
  await deny(api.post(participant, {role: 'co_author', permissions: ['manage_members']}))
  setToken(author.access_token)
  await api.delete(links)
  await api.get(shared).then(() => check(false), e => check(e instanceof ApiError && e.status === 404))
  await api.post(participant, {role: 'co_author', permissions: ['create_articles', 'manage_members']})
  setToken(partner.access_token)
  await deny(api.post(participant, {role: 'co_author', permissions: ['manage_articles']}))
  await deny(api.post(path + '/articles', {title: 'Denied', folder: 'Secret'}))
  await deny(articlesApi.update(draft.id, {title: 'Denied'}))
  await deny(api.post(path + '/articles/' + draft.id + '/settings', {title: 'Denied', access_state: 'public'}))
  const own = await api.post<{id:number}>(path + '/articles', {title:'Lake',folder:'Мир'})
  step = 'project-reader-access'
  setToken(author.access_token)
  check((await articlesApi.get(own.id)).author_id === second.id)
  await api.post(path + '/folders', {folder: 'Empty'})
  await api.post(path + '/folders/change', {path: 'Empty'})
  await deny(api.post(path + '/articles/' + own.id + '/settings', {title:'Denied', access_state:'link'}))
  await api.post(path + '/articles/' + own.id + '/settings', {title:'Lake 2', access_state:'private'})
  setToken(partner.access_token)
  await articlesApi.update(own.id, { access_state: 'link' })
  setToken(author.access_token)
  await api.post(path + '/folders/change', {path:'Мир', name:'Atlas'})
  await api.post(path + '/visibility?listed=true')
  type Page = {articles:{id:number;folder:string;title:string;access_state:string}[]}
  const { reader_token } = await api.get<{reader_token: string}>(path)
  check(!!reader_token)
  const readerPath = '/projects/' + reader_token + '/public'
  check(!(await api.get<Page>(readerPath)).articles.length)
  await api.post(path + '/visibility?listed=true&include_links=true')
  setToken(null)
  const page = await api.get<Page>(readerPath)
  check(page.articles.length === 1 && page.articles[0].folder === 'Atlas' &&
    page.articles[0].title === 'Lake 2' && page.articles[0].access_state === 'link')
  setToken(partner.access_token)
  step = 'coauthor-automatic-room'
  const secondFile = { id: 'second-file', account: second.id, title: 'test', path: localTab.filePath,
    article: id, mode: 'auto' as const, role: 'co_author' as const, base: localTab.content }
  await syncStore.put(secondFile)
  root.render(<Linked user={second}/>)
  await until(() => localRoom?.synced === true && localRoom.role === 'co_author' && sockets.size === 1)
  await syncStore.put({ ...secondFile, paused: true })
  await until(() => !localRoom && sockets.size === 0)
  step = 'logout'
  await authApi.logout()
  await authApi.me().then(() => check(false), e => check(e instanceof ApiError && e.status === 401))
  setToken(null)
  root.render(<Session id={id} user={null} />)
  await until(() => !room.config && !role && !room.connected && sockets.size === 0)
  step = 'automatic-room'
  setToken(author.access_token)
  const binding = { id: 'binding', account: user.id, title: 'test', path: localTab.filePath,
    article: id, mode: 'auto' as const, base: localTab.content }
  await syncStore.put(binding)
  root.render(<Linked user={user}/>)
  await until(() => !!localRoom?.synced && sockets.size === 1)
  step = 'manual-leaves-room'
  await syncStore.put({ ...binding, mode: 'manual' })
  await until(() => !localRoom && sockets.size === 0)
  step = 'revoke-one-device'
  await syncStore.put(binding)
  await until(() => !!localRoom?.synced && sockets.size === 1)
  await api.post('/file-sync/activity?connections=3')
  const activeSession = (await api.get<{id: string; current: boolean; last_sync?: string; connections?: number}[]>('/auth/sessions')).find(s => s.current)!
  check(activeSession.connections === 3 && !!activeSession.last_sync)
  const otherDevice = await authApi.login({ email: 'user@example.com', password: TEST_PASSWORD })
  setToken(otherDevice.access_token, false)
  await api.delete('/auth/sessions/' + activeSession.id)
  setToken(author.access_token, false)
  const forbidden = new Y.XmlElement('paragraph')
  forbidden.insert(0, [new Y.XmlText('Revoked edit')])
  localRoom!.config!.yXmlFragment.push([forbidden])
  await until(() => !localRoom && sockets.size === 0)
  await api.get(activeFile).then(() => check(false), e => check(e instanceof ApiError && e.status === 401))
  setToken(otherDevice.access_token, false)
  check((await articlesApi.get(id)).content === localTab.content)
  root.unmount()
  step = 'delete'
  await articlesApi.delete(review.id)
  await articlesApi.delete(id)
  check(!(await articlesApi.listMy()).some(a => a.id === id))
  await authApi.logout()
  setToken(null)
}

window.addEventListener('DOMContentLoaded', () => {
  run().then(() => { document.title = 'probe-ok' }, error => {
    document.title = ['probe', step, error instanceof ApiError ? error.status : error.name,
      role, room?.status, room?.synced, room?.peers].join('-')
  })
})
