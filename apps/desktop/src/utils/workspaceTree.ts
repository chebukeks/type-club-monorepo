export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  children?: FileEntry[]
}

export interface ScanEntry {
  name: string
  directory: boolean
  parent: number
}

export function compare(a: FileEntry, b: FileEntry) {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
  return a.name.localeCompare(b.name)
}

export function buildTree(root: string, entries: ScanEntry[], join: (dir: string, name: string) => string): FileEntry[] {
  // Native IDs refer to the unsorted flat array. Rebuild before locale sorting.
  const tree: FileEntry[] = []
  const folders = new Map<number, { path: string, children: FileEntry[] }>()
  folders.set(0, { path: root, children: tree })
  for (const [index, entry] of entries.entries()) {
    const parent = folders.get(entry.parent)
    if (!parent) throw new Error('Invalid parent in workspace scan')
    const fullPath = join(parent.path, entry.name)
    const item: FileEntry = { name: entry.name, path: fullPath, isDirectory: entry.directory }
    if (entry.directory) {
      item.children = []
      folders.set(index + 1, { path: fullPath, children: item.children })
    }
    parent.children.push(item)
  }
  for (const folder of folders.values()) folder.children.sort(compare)
  return tree
}

export type ReadBranch = (root: string, relative: string, recursive: boolean) => Promise<FileEntry[]>

// Re-read only the parents mentioned by the watcher. Keep the existing
// children of sibling folders; a renamed/replaced directory needs a new scan.
export async function refreshBranches(root: string, tree: FileEntry[], paths: string[], read: ReadBranch) {
  const groups = new Map<string, Set<string>>()
  for (const path of paths) {
    const parts = path.split(/[/\\]/)
    if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('Invalid branch')
    const name = parts.pop()!
    const parent = parts.join('/')
    if (!groups.has(parent)) groups.set(parent, new Set())
    groups.get(parent)!.add(name)
  }
  async function visit(entries: FileEntry[], parent: string, parts: string[], names: Set<string>): Promise<FileEntry[]> {
    if (parts.length) {
      const [name, ...tail] = parts
      const folder = entries.find(item => item.name === name && item.isDirectory)
      if (!folder?.children) throw new Error('Missing ancestor')
      const children = await visit(folder.children, parent, tail, names)
      return children === folder.children ? entries : entries.map(item => item === folder ? { ...item, children } : item)
    }
    const previous = new Map(entries.map(entry => [entry.name, entry]))
    const next = await read(root, parent, false)
    for (let i = 0; i < next.length; i++) {
      const item = next[i]
      const old = previous.get(item.name)
      if (old && old.isDirectory === item.isDirectory && !(item.isDirectory && names.has(item.name))) {
        next[i] = old
      } else if (item.isDirectory) {
        const relative = parent ? parent + '/' + item.name : item.name
        item.children = await read(root, relative, true)
      }
    }
    return next.length === entries.length && next.every((item, i) => item === entries[i]) ? entries : next
  }
  for (const [parent, names] of groups) {
    tree = await visit(tree, parent, parent ? parent.split('/') : [], names)
  }
  return tree
}

export function changedPaths(root: string, ...paths: string[]) {
  const prefix = root.replace(/[/\\]+$/, '') + '/'
  return paths.map(path => path.replace(/\\/g, '/'))
    .filter(path => path.startsWith(prefix.replace(/\\/g, '/')))
    .map(path => path.slice(prefix.length))
}
