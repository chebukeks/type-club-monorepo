import { isProjectDocument } from '@type-club/editor/src/documentPaths'

// Re-evaluate the Git gate before sending,
// including jobs that were queued while another branch was checked out.
export function branchAllowed(required: string | null, current: string | null) {
  return required === null || (current !== null && current === required)
}

export function documentPlan(paths: Iterable<string>, rules: string, branch: string | null, current: string | null) {
  if (!branchAllowed(branch, current)) return { paused: true, files: [] }
  const excluded = compileExclusions(rules)
  return { paused: false, files: Array.from(paths).filter(path => isProjectDocument(path) && !excluded(path)) }
}

// A deliberately small syntax: root-relative paths, directory prefixes,
// single-component '*' and full-directory '**/'. Avoid interpolating regex
// from user files. Reject unsupported rules instead of silently including data.
export function compileExclusions(source: string) {
  const rules = source.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
    .map(line => {
      const path = line.replace(/^\//, '').replace(/\/$/, '')
      const parts = path.split('/')
      if (line.startsWith('!') || /[?[\]\\]/.test(line) ||
        parts.some(p => !p || p === '.' || p === '..' || (p.includes('**') && p !== '**'))) {
        throw new Error('Unsupported .typeclubignore pattern')
      }
      return { parts, directory: line.endsWith('/') }
    })
  return (path: string) => {
    const segments = path.split(/[\\/]/)
    return rules.some(({ parts, directory }) => {
      let positions = new Set([0])
      for (const part of parts) {
        const next = new Set<number>()
        if (part === '**') {
          for (let i = Math.min(...positions); i <= segments.length; i++) next.add(i)
        } else {
          for (const i of positions) {
            if (i < segments.length && matches(part, segments[i])) next.add(i + 1)
          }
        }
        positions = next
        if (!positions.size) return false
      }
      return Array.from(positions).some(end => end < segments.length || !directory)
    })
  }
}

function matches(pattern: string, name: string) {
  const parts = pattern.split('*')
  if (parts.length === 1) return pattern === name
  const first = parts[0], last = parts[parts.length - 1]
  if (!name.startsWith(first) || !name.endsWith(last)) return false
  let pos = first.length
  for (const part of parts.slice(1, -1)) {
    const index = name.indexOf(part, pos)
    if (index < 0) return false
    pos = index + part.length
  }
  return pos <= name.length - last.length
}

export interface BatchCounts { previous: number; added: number; changed: number; removed: number }

// Initial thresholds to exercise in beta. Individual deletions still need
// explicit confirmation even below the project-wide pause threshold.
export function reviewBatch({ previous, added, changed, removed }: BatchCounts) {
  return removed >= 10 || (removed >= 2 && removed * 5 >= previous)
    || changed + removed + added >= 100
}
