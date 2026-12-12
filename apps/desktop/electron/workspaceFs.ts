import { readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import * as original from './workspaceRules.ts'

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  children?: FileEntry[]
}

interface ScanEntry {
  name: string
  directory: boolean
  parent: number
}

type NativeWorkspace = typeof original & {
  scanWorkspace(root: string): Promise<ScanEntry[]>
}

function compare(a: FileEntry, b: FileEntry) {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
  return a.name.localeCompare(b.name)
}

async function readOriginal(dir: string): Promise<FileEntry[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    const result: FileEntry[] = []
    for (const entry of entries) {
      const isDirectory = entry.isDirectory()
      if (!original.includeEntry(entry.name, isDirectory)) continue
      const fullPath = path.join(dir, entry.name)
      const item: FileEntry = { name: entry.name, path: fullPath, isDirectory }
      if (isDirectory) item.children = await readOriginal(fullPath)
      result.push(item)
    }
    return result.sort(compare)
  } catch {
    return []
  }
}

function buildTree(root: string, entries: ScanEntry[]): FileEntry[] {
  // Native IDs refer to the unsorted flat array. Rebuild before locale sorting.
  const tree: FileEntry[] = []
  const folders = new Map<number, { path: string, children: FileEntry[] }>()
  folders.set(0, { path: root, children: tree })
  for (const [index, entry] of entries.entries()) {
    const parent = folders.get(entry.parent)
    if (!parent) throw new Error('Invalid parent in workspace scan')
    const fullPath = path.join(parent.path, entry.name)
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

export function loadWorkspaceFs() {
  const fallback = { ...original, readDir: readOriginal }
  if (process.env.TYPE_CLUB_RUST_FS !== '1') return fallback
  try {
    const native: NativeWorkspace = createRequire(import.meta.url)('../rust/workspace-scan/workspace_scan.node')
    return {
      async readDir(dir: string) {
        try {
          return buildTree(dir, await native.scanWorkspace(dir))
        } catch {
          // A disappearing or unreadable child must not hide its accessible siblings.
          return readOriginal(dir)
        }
      },
      refreshTree(event: string, filename: string) {
        try {
          return native.refreshTree(event, filename)
        } catch {
          return original.refreshTree(event, filename)
        }
      },
      matchesFile(name: string, filename: string, windows: boolean) {
        try {
          return native.matchesFile(name, filename, windows)
        } catch {
          return original.matchesFile(name, filename, windows)
        }
      },
    }
  } catch (error) {
    console.warn('Rust workspace module unavailable, using TypeScript', error)
    return fallback
  }
}
