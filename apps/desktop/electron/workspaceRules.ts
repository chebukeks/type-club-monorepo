function hidden(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules'
}

export function includeEntry(name: string, directory: boolean): boolean {
  return !hidden(name) && (directory || name.endsWith('.md'))
}

export function refreshTree(event: string, filename: string): boolean {
  if (filename.split(/[/\\]/).some(hidden)) return false
  return event === 'rename' || !filename
}

// The watcher uses path.basename on the host before comparing names.
export function matchesFile(name: string, filename: string, windows: boolean): boolean {
  if (!filename) return true
  return windows ? name.toLowerCase() === filename.toLowerCase() : name === filename
}
