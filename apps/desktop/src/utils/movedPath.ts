// Only rewrite the moved item and its descendants. Names may contain "$&".
export function movedPath(path: string, from: string, to: string): string {
  if (path === from) return to
  const sep = from.includes('/') ? '/' : '\\'
  return path.startsWith(from + sep) ? to + path.slice(from.length) : path
}
