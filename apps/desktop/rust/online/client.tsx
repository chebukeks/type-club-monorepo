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
  step = 'create'
  const localNote = '<span class="suggestion-note" data-note-id="n" data-sug-author-id="0" data-sug-author-name="Советчик" data-note-text="draft-note"></span>'
  const { id } = await articlesApi.create({ title: 'Проверка', slug: 'sample', content: 'Начало' + localNote })
  step = 'list'
  check((await articlesApi.myListPaged({ q: 'Проверка' })).some(a => a.id === id))
  step = 'update'
  await articlesApi.update(id, { title: 'Новый заголовок', access_state: 'public' })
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
  step = 'project-create'
  setToken(author.access_token, false)
  const project = await api.post<{id: number}>('/projects', { name: 'Мир' })
  const path = '/projects/' + project.id
  const draft = await api.post<{id: number}>(path + '/articles', {
    title: 'Порт', folder: 'Мир/Города', content: 'Берег',
  })
  await api.post(path + '/members', { nickname: second.nickname, role: 'co_author' })
  step = 'project-invitation'
  setToken(partner.access_token)
  const invitations = await api.get<{id: number; accepted: boolean}[]>('/projects')
  check(invitations.some(p => p.id === project.id && !p.accepted))
  await api.get(path).then(() => check(false), e => check(e instanceof ApiError && e.status === 404))
  await api.post(path + '/accept')
  const detail = await api.get<{ articles: {id: number; folder: string}[] }>(path)
  check(detail.articles.some(a => a.id === draft.id && a.folder === 'Мир/Города'))
  step = 'project-permissions'
  await articlesApi.update(draft.id, { access_state: 'public' })
    .then(() => check(false), e => check(e instanceof ApiError && e.status === 403))
  await api.post(path + '/messages', { body: 'Где порт?' })
  type Message = { id: number; body: string; reply_to?: { text: string } }
  step = 'project-reply'
  setToken(author.access_token, false)
  const [first] = await api.get<Message[]>(path + '/messages')
  await api.post(path + '/messages', { body: 'На берегу.\nСеверном.', reply_to_id: first.id })
  setToken(partner.access_token)
  const [response] = await api.get<Message[]>(path + '/messages')
  check(response.reply_to?.text === first.body && response.body.includes('\n'))
  const { items } = await api.get<{ items: { type: string; link: string }[] }>('/notifications')
  check(items.some(n => n.type === 'project_reply' && n.link === '/my-articles?chat=' + project.id + '&message=' + response.id))
  step = 'project-leave'
  await api.delete(path + '/members/' + second.id)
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
  await api.post(path + '/articles/' + own.id + '/settings', {title:'Lake 2', access_state:'link'})
  await api.post(path + '/folders/change', {path:'Мир', name:'Atlas'})
  await api.post(path + '/visibility?listed=true')
  type Page = {articles:{id:number;folder:string;title:string;access_state:string}[]}
  check(!(await api.get<Page>(path + '/public')).articles.length)
  await api.post(path + '/visibility?listed=true&include_links=true')
  setToken(null)
  const page = await api.get<Page>(path + '/public')
  check(page.articles.length === 1 && page.articles[0].folder === 'Atlas' &&
    page.articles[0].title === 'Lake 2' && page.articles[0].access_state === 'link')
  setToken(partner.access_token)
  step = 'logout'
  await authApi.logout()
  await authApi.me().then(() => check(false), e => check(e instanceof ApiError && e.status === 401))
  setToken(null)
  root.render(<Session id={id} user={null} />)
  await until(() => !room.config && !role && !room.connected && sockets.size === 0)
  root.unmount()
  step = 'delete'
  setToken(author.access_token)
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
