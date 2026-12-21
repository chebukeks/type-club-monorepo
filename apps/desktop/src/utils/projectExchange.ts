import { api, getToken } from '../api'
import { markdownText, type CloudFile, type Link } from './fileExchange'
import { branchAllowed, compileExclusions, reviewBatch } from './syncPlan'
import { cloudFolder, folderOf, inheritedMode, projectPlan, selectedPath, type ProjectConnection, type ProjectDetail, type ProjectRow } from './projectConnection'
import { syncStore } from './syncStore'
import { isOffline } from './offlineMode'
import { policyBlocked } from './syncPolicy'

export function articlePath(id: number, placement?: Link['placement']) {
  const suffix = placement ? '?project=' + placement.project + '&folder=' + encodeURIComponent(placement.folder) : ''
  return '/file-sync/articles/' + id + suffix
}

export async function inspectProject(project: ProjectConnection, override = false) {
  const info = await window.api.syncRoot(project.root)
  if (!branchAllowed(project.branch, info.branch)) throw Error('branch')
  if (project.paused || isOffline() || (!override && policyBlocked()) || localStorage.getItem('sync-pause-' + project.account) === '1') throw Error('paused')
  return info
}

export async function guardFile(link: Link, override = false, src?: string) {
  if (!link.rootId) return
  if (import.meta.env.VITE_PROJECT_SYNC !== 'true') throw Error('paused')
  const root = await syncStore.project(link.rootId)
  if (!root || root.account !== link.account || root.project !== link.placement?.project ||
    !link.relative || !selectedPath(root, link.relative) ||
    window.api.joinPath(root.root, ...link.relative.split('/')) !== link.path) throw Error('excluded')
  if (src) {
    const path = [folderOf(link.relative), decodeURIComponent(src.split(/[?#]/)[0]).replace(/\\/g, '/')]
      .join('/').split('/').filter(part => part && part !== '.').join('/')
    if (compileExclusions(root.rules)(path) || root.ignored?.some(item => path === item || path.startsWith(item + '/')))
      throw Error('excluded')
  }
  await inspectProject(root, override)
}

export async function previewProject(project: ProjectConnection, showLinked = false, existing?: Link[]) {
  const info = await inspectProject(project)
  const tree = await window.api.readDir(project.root)
  const links = existing ?? await syncStore.list(project.account)
  const remote: ProjectDetail = project.project ? await api.get('/projects/' + project.project)
    : { folders: [], articles: [], permissions: ['create_articles', 'create_folders'] }
  const plan = projectPlan(project, tree, remote, links, info.branch)
  const sizes = await window.api.syncSizes(project.root, plan.files)
  const byPath = new Map(plan.files.map((file, i) => [file, sizes[i][0]]))
  const versions = new Map(plan.files.map((file, i) => [file, sizes[i].join(':')]))
  const revisions = new Map(remote.articles.map(item => [item.id, item]))
  const stamps = new Map<string, string>()
  let changed = 0
  for (const link of links) {
    if (link.rootId !== project.id || !link.relative || !link.article || !versions.has(link.relative)) continue
    const item = revisions.get(link.article)
    if (!item?.updated_at || (item.author_id !== project.account && !item.sync_role)) continue
    const stamp = [versions.get(link.relative), item.updated_at, item.sync_role, item.folder, item.document_name].join(':')
    stamps.set(link.id, stamp)
    if (link.scanStamp && link.scanStamp !== stamp) changed++
  }
  if (reviewBatch({ previous: stamps.size, changed, added: 0, removed: 0 })) plan.mass = true
  if (showLinked) for (const link of links) {
    if (link.rootId === project.id && link.relative && byPath.has(link.relative))
      plan.rows.push({ direction: 'linked', relative: link.relative, article: link.article })
  }
  for (const row of plan.rows) row.bytes = byPath.get(row.relative)
  return { ...plan, info, stamps, bytes: sizes.reduce((n, [size]) => n + size, 0) }
}

type Actions = {
  put: (link: Link) => Promise<void>
  run: (id: string, explicit: boolean) => Promise<unknown>
}

export async function applyProject(project: ProjectConnection, rows: ProjectRow[], sync: Actions, explicit: boolean) {
  const token = getToken()
  const check = async () => {
    const stored = await syncStore.project(project.id)
    if (!token || getToken() !== token || !stored || stored.paused ||
        stored.rules !== project.rules || stored.branch !== project.branch ||
        stored.root !== project.root || stored.project !== project.project || stored.remoteBase !== project.remoteBase ||
        stored.mode !== project.mode || stored.includeNew !== project.includeNew ||
        JSON.stringify(stored.modes) !== JSON.stringify(project.modes) ||
        JSON.stringify(stored.ignored) !== JSON.stringify(project.ignored)) throw Error('paused')
    return inspectProject(stored)
  }
  const links = await syncStore.list(project.account)
  const paths = new Set(links.map(link => link.path))
  const ids = new Set(links.map(link => link.article))
  const path = '/projects/' + project.project
  for (const row of rows.sort((a, b) => a.relative.localeCompare(b.relative))) {
    const { direction, article, relative } = row
    if (direction === 'missing' || direction === 'ambiguous' || direction === 'denied' || direction === 'linked') continue
    const dir = direction === 'mkdir' || direction === 'folder'
    const mode = inheritedMode(project, dir ? relative + '/child.md' : relative)
    if (!explicit && mode === 'manual') continue
    if (!selectedPath(project, relative, dir)) continue
    const info = await check()
    if (direction === 'mkdir') {
      await window.api.syncCreate(project.root, relative)
      continue
    }
    if (direction === 'folder') {
      try { await api.post(path + '/folders', { folder: cloudFolder(project, relative) }) }
      catch (error) {
        if ((error as { status?: number }).status !== 409) throw error
      }
      continue
    }
    const file = window.api.joinPath(project.root, ...relative.split('/'))
    if (paths.has(file) || (article && ids.has(article))) continue
    const folder = cloudFolder(project, folderOf(relative))
    let base: string | undefined
    if (direction === 'download' && article) {
      const remote = await api.get<CloudFile>(articlePath(article, { project: project.project, folder }))
      if (info.available !== null && new TextEncoder().encode(remote.content).length > info.available) throw Error('space')
      await check()
      await window.api.syncCreate(project.root, relative, remote.content)
      base = markdownText(remote.content)
    }
    const link: Link = {
      id: crypto.randomUUID(), account: project.account, rootId: project.id, relative,
      path: file, title: row.title || relative.split('/').pop()!.replace(/\.(md|markdown)$/i, ''),
      placement: { project: project.project, folder, document_name: relative.split('/').pop() }, mode, base, article,
    }
    await sync.put(link)
    paths.add(file)
    if (article) ids.add(article)
    if (explicit || link.mode === 'auto') await sync.run(link.id, explicit)
  }
}
