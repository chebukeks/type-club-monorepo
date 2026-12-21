import type { ProjectConnection } from './projectConnection'
import type { Link, Review } from './fileExchange'

// The WebView profile has an IndexedDB database of its own. No working text
// or pending operation belongs in the settings store or the user's project.
let opening: Promise<IDBDatabase> | undefined
function database() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('typeclub-file-sync', 2)
    request.onupgradeneeded = () => {
      const projects = request.result.createObjectStore('projects', { keyPath: 'id' })
      projects.createIndex('account', 'account')
      projects.createIndex('root', ['account', 'root'], { unique: true })
      if (request.result.objectStoreNames.contains('links')) return
      const links = request.result.createObjectStore('links', { keyPath: 'id' })
      links.createIndex('account', 'account')
      links.createIndex('path', ['account', 'pathKey'], { unique: true })
      links.createIndex('article', ['account', 'article'], { unique: true })
      request.result.createObjectStore('buffers')
    }
    request.onerror = () => { opening = undefined; reject(request.error) }
    request.onsuccess = () => resolve(request.result)
  })
}

async function transaction<T>(name: string, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode, { durability: 'strict' })
    const request = action(tx.objectStore(name))
    tx.onabort = () => reject(tx.error ?? Error('Storage aborted'))
    tx.oncomplete = () => resolve(request.result)
  })
}

export function notifySyncChange() {
  window.dispatchEvent(new Event('file-sync-changed'))
}

export type BufferCopy = { disk: string; content: string }
export type SavedReview = { review: Review; text?: string; choices?: Record<number, string>; previous?: { text: string; choices: Record<number, string> } }
export const syncStore = {
  byArticle: (account: number, article: number): Promise<Link | undefined> =>
    transaction('links', 'readonly', store => store.index('article').get([account, article])),
  cachedImage: (account: number, url: string): Promise<string | undefined> =>
    transaction('buffers', 'readonly', store => store.get(['image', account, url])),
  cacheImage: (account: number, url: string, value: string) =>
    transaction('buffers', 'readwrite', store => store.put(value, ['image', account, url])),
  byPath: (account: number, path: string): Promise<Link | undefined> =>
    transaction('links', 'readonly', store => store.index('path').get([account, window.api.platform === 'win32' ? path.toLowerCase() : path])),
  projects: (account: number): Promise<ProjectConnection[]> =>
    transaction('projects', 'readonly', store => store.index('account').getAll(account)),
  project: (id: string): Promise<ProjectConnection | undefined> =>
    transaction('projects', 'readonly', store => store.get(id)),
  putProject: (row: ProjectConnection) => transaction('projects', 'readwrite', store => store.put(row)),
  removeProject: (id: string) => transaction('projects', 'readwrite', store => store.delete(id)),
  review: (id: string): Promise<SavedReview | undefined> =>
    transaction('buffers', 'readonly', store => store.get('review:' + id)),
  remember: (id: string, value?: SavedReview) => value
    ? transaction('buffers', 'readwrite', store => store.put(value, 'review:' + id))
    : transaction('buffers', 'readwrite', store => store.delete('review:' + id)),
  list: (account: number): Promise<Link[]> =>
    transaction('links', 'readonly', store => store.index('account').getAll(account)),
  put: async (link: Link) => {
    const pathKey = window.api?.platform === 'win32' ? link.path.toLowerCase() : link.path
    await transaction('links', 'readwrite', store => store.put({ ...link, pathKey }))
    notifySyncChange()
  },
  remove: async (id: string) => {
    await transaction('links', 'readwrite', store => store.delete(id))
    await window.api?.syncGrant?.(id, null, false)
    notifySyncChange()
  },
  buffer: (id: string): Promise<BufferCopy | undefined> =>
    transaction('buffers', 'readonly', store => store.get(id)),
  checkpoint: (id: string, copy?: BufferCopy) => copy
    ? transaction('buffers', 'readwrite', store => store.put(copy, id))
    : transaction('buffers', 'readwrite', store => store.delete(id)),
}
