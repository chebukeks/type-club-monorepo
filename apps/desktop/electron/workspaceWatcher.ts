import { watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

export interface WorkspaceChange {
  tree: boolean
  files: string[]
}

export function createWorkspaceWatcher(notify: (change: WorkspaceChange) => void) {
  const watchers = new Map<string, FSWatcher>()
  const pendingFiles = new Set<string>()
  let pendingTree = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let filesByDirectory = new Map<string, string[]>()

  function queue(tree: boolean, files: string[]) {
    pendingTree ||= tree
    files.forEach(file => pendingFiles.add(file))
    if (timer || (!pendingTree && !pendingFiles.size)) return
    timer = setTimeout(() => {
      timer = undefined
      const change = { tree: pendingTree, files: [...pendingFiles] }
      pendingTree = false
      pendingFiles.clear()
      notify(change)
    }, 125)
  }

  function setTargets(folder: string | null, files: string[]) {
    filesByDirectory = new Map()
    for (const file of files) {
      const directory = path.dirname(file)
      const group = filesByDirectory.get(directory) ?? []
      group.push(file)
      filesByDirectory.set(directory, group)
    }

    const targets = new Map<string, { directory: string; tree: boolean }>()
    if (folder) targets.set(`tree:${folder}`, { directory: folder, tree: true })
    for (const directory of filesByDirectory.keys()) {
      targets.set(`files:${directory}`, { directory, tree: false })
    }
    for (const [key, watcher] of watchers) {
      if (!targets.has(key)) {
        watcher.close()
        watchers.delete(key)
      }
    }
    for (const [key, { directory, tree }] of targets) {
      if (watchers.has(key)) continue
      try {
        const watcher = watch(directory, { recursive: tree, persistent: false }, (event, filename) => {
          if (tree) {
            if (filename?.split(/[/\\]/).some(part => part.startsWith('.') || part === 'node_modules')) return
            if (event === 'rename' || !filename) queue(true, [])
            return
          }
          const changedName = process.platform === 'win32' ? filename?.toLowerCase() : filename
          const changedFiles = (filesByDirectory.get(directory) ?? []).filter(file => {
            const name = path.basename(file)
            return !changedName || changedName === (process.platform === 'win32' ? name.toLowerCase() : name)
          })
          queue(false, changedFiles)
        })
        watcher.on('error', () => {
          watcher.close()
          if (watchers.get(key) === watcher) {
            watchers.delete(key)
            queue(tree, filesByDirectory.get(directory) ?? [])
          }
        })
        watchers.set(key, watcher)
      } catch {
        // Directories can disappear while a workspace is open.
      }
    }
  }

  return {
    setTargets,
    close() {
      setTargets(null, [])
      clearTimeout(timer)
      timer = undefined
      pendingTree = false
      pendingFiles.clear()
    },
  }
}
