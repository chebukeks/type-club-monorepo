import { readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import * as original from './workspaceRules.ts'

import { buildTree, compare, type FileEntry, type ScanEntry } from '../src/utils/workspaceTree.ts'
export type { FileEntry } from '../src/utils/workspaceTree.ts'

type NativeWorkspace = typeof original & {
  scanWorkspace(root: string): Promise<ScanEntry[]>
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

export function loadWorkspaceFs() {
  const fallback = { ...original, readDir: readOriginal }
  if (process.env.TYPE_CLUB_RUST_FS !== '1') return fallback
  try {
    const native: NativeWorkspace = createRequire(import.meta.url)('../rust/workspace-scan/workspace_scan.node')
    return {
      async readDir(dir: string) {
        try {
          return buildTree(dir, await native.scanWorkspace(dir), path.join)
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
