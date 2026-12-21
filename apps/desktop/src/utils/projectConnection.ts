import type { FileEntry } from '../types'
import type { Link, Mode } from './fileExchange'
import { compileExclusions, branchAllowed, reviewBatch } from './syncPlan'
import { isProjectDocument } from '@type-club/editor/src/documentPaths'

export type ProjectConnection = {
  modes?: Record<string, Mode>
  id: string
  account: number
  root: string
  project: number
  name: string
  branch: string | null
  remoteBase?: string
  rules: string
  mode: Mode
  includeNew: boolean
  paused?: boolean
  ignored?: string[]
}
export type RemoteEntry = { id: number; folder: string; author_id: number; title: string; slug: string; document_name?: string | null; sync_role?: Link['role']; updated_at?: string }
export type ProjectDetail = { folders: string[]; permissions: string[]; articles: RemoteEntry[];
  members?: { nickname: string; accepted: boolean }[]; owner_nickname?: string }
export type ProjectRow = {
  bytes?: number
  relative: string
  direction: 'upload' | 'download' | 'match' | 'folder' | 'mkdir' | 'missing' | 'ambiguous' | 'linked' | 'denied'
  article?: number
  title?: string
}

export function safeRelative(path: string) {
  return path.length <= 1024 && path.split('/').every(part =>
    !!part && !part.startsWith('.') && part.toLowerCase() !== 'node_modules' &&
    !/[\\:*?"<>|\x00-\x1f]|[. ]$/.test(part) &&
    !/^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(part))
}

export function fileTitle(name: string) {
  const cleaned = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^\.+|[. ]+$/g, '').slice(0, 120)
  return safeRelative(cleaned) ? cleaned : 'Article'
}

export function folderOf(path: string) {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

export function inheritedMode(project: ProjectConnection, relative: string) {
  let folder = folderOf(relative)
  while (folder) {
    const mode = project.modes?.[folder]
    if (mode === 'auto' || mode === 'manual') return mode
    folder = folderOf(folder)
  }
  return project.mode
}

export function cloudFolder(project: ProjectConnection, folder: string) {
  return [project.remoteBase, folder].filter(Boolean).join('/')
}

export function selectedPath(project: ProjectConnection, path: string, directory = false) {
  if (!safeRelative(path) || (!directory && !isProjectDocument(path))) return false
  const excluded = compileExclusions(project.rules)
  return !excluded(directory ? path + '/child.md' : path) && !project.ignored?.some(item =>
    item === path || path.startsWith(item + '/'))
}

export function compatibleRoot(current: ProjectConnection, next: ProjectConnection) {
  const path = (root: string) => root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const left = path(current.root), right = path(next.root)
  if (left === right) return false
  if (right.startsWith(left + '/')) return !selectedPath(current, next.root.slice(left.length + 1).replace(/\\/g, '/'), true)
  if (left.startsWith(right + '/')) return !selectedPath(next, current.root.slice(right.length + 1).replace(/\\/g, '/'), true)
  return true
}

export function projectPlan(project: ProjectConnection, tree: FileEntry[], remote: ProjectDetail,
  links: Link[], currentBranch: string | null) {
  if (!branchAllowed(project.branch, currentBranch)) throw Error('branch')
  const folders = new Set<string>()
  const files = new Set<string>()
  const rows: ProjectRow[] = []
  function walk(items: FileEntry[], prefix: string) {
    for (const entry of items) {
      const relative = prefix + entry.name
      if (!selectedPath(project, relative, entry.isDirectory)) continue
      if (entry.isDirectory) {
        folders.add(relative)
        walk(entry.children ?? [], relative + '/')
      } else files.add(relative)
    }
  }
  walk(tree, '')
  const assigned = links.filter(link => link.rootId === project.id)
  const named = new Map(assigned.map(item => [item.relative!, item]))
  const byId = new Map(assigned.filter(link => link.article).map(link => [link.article!, link]))
  const inside = (value: string) => !project.remoteBase || value === project.remoteBase || value.startsWith(project.remoteBase + '/')
  const strip = (value: string) => project.remoteBase ? value.slice(project.remoteBase.length + 1) : value
  const remoteDirs = new Set(remote.folders.filter(inside).map(strip).filter(Boolean))
  const candidates = new Map<string, RemoteEntry[]>()
  const documentPath = (item: RemoteEntry) => {
    const name = item.document_name
    const filename = name && !name.includes('/') && safeRelative(name) && isProjectDocument(name)
      ? name : fileTitle(item.title) + '.md'
    return (item.folder ? item.folder + '/' : '') + filename
  }
  const key = (path: string) => path.replace(/\.(md|markdown)$/i, '').normalize('NFC').toLowerCase()
  for (const original of remote.articles) {
    if (!inside(original.folder)) continue
    const item = { ...original, folder: strip(original.folder) }
    const relative = documentPath(item)
    if (!selectedPath(project, relative)) continue
    if (original.author_id !== project.account && !original.sync_role) {
      if (files.has(relative) && !named.has(relative)) {
        rows.push({ direction: 'ambiguous', relative })
        files.delete(relative)
      }
      continue
    }
    if (item.folder) remoteDirs.add(item.folder)
    const existing = byId.get(item.id)
    if (existing) continue
    const entries = candidates.get(key(relative)) ?? []
    entries.push(item)
    candidates.set(key(relative), entries)
  }
  for (const relative of folders) {
    if (!remoteDirs.has(relative) && remote.permissions.includes('create_folders')) rows.push({ direction: 'folder', relative })
  }
  for (const relative of remoteDirs) {
    if (!folders.has(relative) && selectedPath(project, relative, true)) rows.push({ direction: 'mkdir', relative })
  }
  const counts = new Map<string, number>()
  for (const file of files) counts.set(key(file), (counts.get(key(file)) ?? 0) + 1)
  for (const relative of files) {
    if (named.has(relative)) continue
    const matches = candidates.get(key(relative)) ?? []
    if (matches.length > 1 || counts.get(key(relative))! > 1) rows.push({ direction: 'ambiguous', relative })
    else if (matches.length) rows.push({ direction: 'match', relative, article: matches[0].id, title: matches[0].title })
    else if (remote.permissions.includes('create_articles') && (!folderOf(relative) ||
      remoteDirs.has(folderOf(relative)) || remote.permissions.includes('create_folders'))) rows.push({ direction: 'upload', relative })
    else rows.push({ direction: 'denied', relative })
    candidates.delete(key(relative))
  }
  for (const matches of candidates.values()) {
    for (const item of matches) {
      const relative = documentPath(item)
      rows.push({ direction: matches.length > 1 || named.has(relative) ? 'ambiguous' : 'download',
        relative, article: item.id, title: item.title })
    }
  }
  for (const link of assigned) {
    if (link.relative && selectedPath(project, link.relative) && !files.has(link.relative))
      rows.push({ direction: 'missing', relative: link.relative, article: link.article })
  }
  const removed = rows.filter(row => row.direction === 'missing').length
  const mass = reviewBatch({ previous: assigned.length, added: rows.filter(row => row.direction !== 'denied').length - removed, removed, changed: 0 })
  const members = (remote.members ?? []).filter(m => m.accepted).map(m => m.nickname)
  if (remote.owner_nickname) members.unshift(remote.owner_nickname)
  return { rows, mass, documents: files.size, files: [...files], members,
    folders: Array.from(new Set([...folders, ...remoteDirs])).filter(path => selectedPath(project, path, true)).sort() }
}
