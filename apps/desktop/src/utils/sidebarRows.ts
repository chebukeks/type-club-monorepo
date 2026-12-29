import type { AppState, FileEntry } from '../types'

// A file can appear in the tree, as a pin and inside several pinned folders.
export function isRenameTarget(renaming: AppState['renaming'], path: string, pinnedRoot?: string) {
  return renaming?.path === path && renaming.pinnedRoot === pinnedRoot
}

export interface SidebarRow {
  entry: FileEntry
  depth: number
}

export function folderOpen(path: string, depth: number, expanded: Record<string, boolean>) {
  return expanded[path] ?? (depth === 0)
}

// Keep the order supplied by the workspace. A collapsed folder with files
// still counts as non-empty, even when none of its children are rendered.
export function sidebarRows(
  tree: FileEntry[], expanded: Record<string, boolean>, showEmpty: boolean, query: string,
): SidebarRow[] {
  const rows: SidebarRow[] = []
  const search = query.trim().toLowerCase()
  function visit(entries: FileEntry[], depth: number, visible: boolean): boolean {
    let nonEmpty = false
    for (const entry of entries) {
      if (!entry.isDirectory) {
        nonEmpty = true
        if (search ? entry.name.toLowerCase().includes(search) : visible) {
          rows.push({ entry, depth: search ? 0 : depth })
        }
        continue
      }
      const render = visible && !search
      if (render) rows.push({ entry, depth })
      const open = render && folderOpen(entry.path, depth, expanded)
      if (!search && !open && showEmpty) continue
      const hasFiles = visit(entry.children || [], depth + 1, open)
      if (render && !showEmpty && !hasFiles) rows.pop()
      nonEmpty ||= hasFiles
    }
    return nonEmpty
  }
  visit(tree, 0, true)
  return rows
}
