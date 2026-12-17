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

async function run() {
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
  const { id } = await articlesApi.create({ title: 'Проверка', slug: 'sample', content: 'Начало' })
  step = 'list'
  check((await articlesApi.myListPaged({ q: 'Проверка' })).some(a => a.id === id))
  step = 'update'
  await articlesApi.update(id, { title: 'Новый заголовок', access_state: 'public' })
  check((await articlesApi.get(id)).access_state === 'public')
  check((await articlesApi.download(id)).content === 'Начало')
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
  await api.post('/articles/shared/' + link.token + '/join')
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
