import type { Receipt } from './fileExchange'

interface Transport {
  get<T>(path: string): Promise<T>
  post<T>(path: string, value: unknown): Promise<T>
}

export function splitTransfer(text: string) {
  const parts: string[] = []
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 128 * 1024, text.length)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
    parts.push(text.slice(start, end))
    start = end
  }
  return parts
}

export async function sendMarkdown(api: Transport, allowed: () => boolean | Promise<boolean>, operation_id: string,
  content: string, destination: { article?: number; expected?: string; title?: string; role?: string;
    placement?: { project: number; folder: string } }): Promise<Receipt> {
  const guard = async () => { if (!await allowed()) throw Error('Paused') }
  await guard()
  const { article, ...options } = destination
  const encoded = new TextEncoder().encode(content)
  if (encoded.byteLength < 512 * 1024) {
    return api.post('/file-sync/articles' + (article ? '/' + article : ''), { operation_id, content, ...options })
  }
  const path = '/file-sync/transfers/' + operation_id
  const received = new Set(await api.get<number[]>(path))
  const parts = splitTransfer(content)
  for (let position = 0; position < parts.length; position++) {
    if (received.has(position)) continue
    await guard()
    await api.post(path, { position, content: parts[position], ...(article ? { article, role: destination.role } : {}),
      ...(destination.placement ? { placement: destination.placement } : {}) })
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded))
  const checksum = [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('')
  await guard()
  return api.post(path + '/finish', { ...destination, count: parts.length, checksum })
}
