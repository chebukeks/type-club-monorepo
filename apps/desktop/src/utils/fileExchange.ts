import { reconcileMarkdown, type MergePart } from '../../../../packages/editor/src/editor/reconcileMarkdown'

export type Mode = 'manual' | 'auto'
export type Receipt = { article_id: number; revision: string; proposal?: string }
export type CloudFile = Receipt & { title: string; content: string; role?: 'author' | 'co_author' | 'editor' }
type Pending = {
  id: string
  disk: string
  target: string
  expected?: string
  accepted?: Receipt
}
export type Link = {
  customMode?: boolean
  scanStamp?: string
  role?: CloudFile['role']
  proposal?: string
  id: string
  account: number
  path: string
  title: string
  mode: Mode
  article?: number
  rootId?: string
  relative?: string
  placement?: { project: number; folder: string; document_name?: string }
  moveFrom?: string
  base?: string
  pending?: Pending
  imageChanges?: boolean
  images?: import('./syncImages').ImageMap
  paused?: boolean
  synced?: number
}
export type Review = {
  disk: string
  remote: CloudFile
  parts: MergePart[]
  proposed?: string
}
export interface ExchangeIO {
  allowed: () => boolean
  read: () => Promise<string>
  save: (value: Link) => Promise<void>
  write: (text: string, expected: string) => Promise<boolean>
  fetch: (id: number) => Promise<CloudFile>
  send: (link: Link, pending: Pending) => Promise<Receipt>
}
export type ExchangeResult =
  | { state: 'paused' | 'retry' | 'synced'; link: Link }
  | { state: 'review'; link: Link; review: Review }

export const markdownText = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')

export function diskFormat(source: string, text: string) {
  if (markdownText(source) === text) return source
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : ''
  return bom + (source.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text)
}

export function compareFile(link: Link, disk: string, remote: CloudFile): Review {
  const local = markdownText(disk)
  const online = markdownText(remote.content)
  const parts = link.base === undefined && local !== online
    ? [{ base: '', local, remote: online }]
    : reconcileMarkdown(link.base ?? local, local, online)
  const proposed = parts.every(part => 'text' in part)
    ? parts.map(part => 'text' in part ? part.text : '').join('') : undefined
  return { disk, remote, parts, proposed }
}

// Each save is a separate durable transition. A crash may repeat the current
// transition, never allocate a second creation ID or silently lose a disk edit.
export async function exchange(initial: Link, io: ExchangeIO, explicit = false,
  decision?: { review: Review; text: string }): Promise<ExchangeResult> {
  let link = initial
  if (link.paused || (!explicit && link.mode === 'manual') || !io.allowed()) return { state: 'paused', link }
  if (!link.pending) {
    const disk = await io.read()
    if (!io.allowed()) return { state: 'paused', link }
    let target = markdownText(disk)
    let expected: string | undefined
    let accepted: Receipt | undefined
    if (link.article) {
      const remote = await io.fetch(link.article)
      const review = compareFile(link, disk, remote)
      if (decision) {
        if (decision.review.disk !== disk || decision.review.remote.revision !== remote.revision ||
            decision.review.remote.article_id !== remote.article_id) return { state: 'review', link, review }
        target = markdownText(decision.text)
      } else {
        const both = target !== markdownText(remote.content) && link.base !== target &&
          link.base !== markdownText(remote.content)
        if (review.proposed === undefined || (both && link.mode === 'manual') ||
            (remote.role === 'editor' && (review.proposed !== markdownText(remote.content) || link.imageChanges))) {
          return { state: 'review', link, review }
        }
        target = review.proposed
      }
      expected = remote.revision
      if (!link.imageChanges && target === markdownText(remote.content)) {
        accepted = { article_id: remote.article_id, revision: remote.revision }
        if (link.base === target && target === markdownText(disk)) return { state: 'synced', link }
      }
    }
    if (!io.allowed() || await io.read() !== disk) return { state: 'retry', link }
    link = { ...link, pending: { id: crypto.randomUUID(), disk, target, expected, accepted } }
    await io.save(link)
  }
  const pending = link.pending!
  if (!io.allowed()) return { state: 'paused', link }
  let receipt = pending.accepted
  if (!receipt) {
    try {
      receipt = await io.send(link, pending)
    } catch (error) {
      if ((error as { status?: number }).status !== 409 || !link.article) throw error
      link = { ...link, pending: undefined }
      await io.save(link)
      return { state: 'retry', link }
    }
    link = { ...link, article: receipt.article_id, pending: { ...pending, accepted: receipt } }
    await io.save(link)
  }
  if (!io.allowed()) return { state: 'paused', link }
  const actual = await io.read()
  const output = diskFormat(pending.disk, pending.target)
  if (actual !== output) {
    if (actual !== pending.disk) {
      // The old disk text is the ancestor of both the later disk edit and
      // the confirmed result. Reconcile again, including remote-only edits.
      link = { ...link, base: markdownText(pending.disk), pending: undefined }
      await io.save(link)
      return { state: 'retry', link }
    }
    if (!io.allowed() || !await io.write(output, actual)) return { state: 'retry', link }
  }
  link = { ...link, base: pending.target, proposal: receipt.proposal, pending: undefined, imageChanges: false, synced: Date.now() }
  await io.save(link)
  return { state: 'synced', link }
}
