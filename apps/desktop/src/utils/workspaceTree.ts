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
