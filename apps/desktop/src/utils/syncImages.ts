import { resolveDocumentImageSrc } from './fileUtils'

export type ImageMap = Record<string, { url: string; digest: string; previous?: string }>

// Edit only inline Markdown image destinations. Leave code examples, links,
// unknown syntax, titles and inline data untouched.
export function imageDestinations(source: string, resolve: (src: string) => string) {
  let fence = ''
  return source.replace(/[^\r\n]+/g, line => {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence)) fence = ''
      return line
    }
    if (fence || /^(?: {4}|\t)/.test(line)) return line
    return line.replace(/(\x60+).*?\1|(?<!\\)(!\[(?:\\.|[^\]\\])*\]\(\s*)(<[^>]+>|(?:[^()\s]|\([^()\s]*\))+)(?=\s*(?:["'][^"']*["']\s*)?\))/g,
      (whole, code, prefix, dest) => {
        if (code) return whole
        const angles = dest.startsWith('<')
        const src = angles ? dest.slice(1, -1) : dest
        if (/^data:/i.test(src)) return whole
        const result = resolve(src)
        return prefix + (angles ? '<' + result + '>' : result)
      })
  })
}

export function assetsFolder() {
  const name = localStorage.getItem('sync-assets-folder') || 'assets'
  return /^[\p{L}\d_-]{1,60}$/u.test(name) ? name : 'assets'
}

export function uploadPath(src: string, site: string) {
  if (!src.startsWith('/uploads/') && !/^https?:\/\//i.test(src)) return
  try {
    const url = new URL(src, site)
    if (url.origin !== new URL(site).origin || url.username || url.password) return
    const match = url.pathname.match(/^\/uploads\/articles\/(\d+)\/([a-z0-9_-]+\.(?:png|gif|webp|avif|jpe?g))$/i)
    if (match) return { article: Number(match[1]), name: match[2], path: url.pathname }
  } catch { return }
}

export function localImages(source: string) {
  const paths = new Set<string>()
  imageDestinations(source, src => {
    if (/^(?:https?:|\/uploads\/|#)/i.test(src)) return src
    const path = decodeURIComponent(src.split(/[?#]/)[0]).replace(/\\/g, '/')
    if (/^(?:\/|[a-z][\w+.-]*:)/i.test(path) ||
        path.split('/').some(part => part === 'node_modules' || (part.startsWith('.') && part !== '.'))) {
      throw Error('Image outside the document directory')
    }
    paths.add(src)
    return src
  })
  return [...paths]
}

export function projectImages(source: string, images: ImageMap = {}, incoming = false) {
  const map = new Map(Object.entries(images).map(([path, value]) => incoming ? [value.url, path] : [path, value.url]))
  if (incoming) for (const [path, value] of Object.entries(images)) {
    if (value.previous) map.set(value.previous, path)
  }
  return imageDestinations(source, src => map.get(src) ?? src)
}

export function inspectImage(path: string, src: string) {
  return window.api.inspectSyncImage(path, resolveDocumentImageSrc(src, path))
}

export async function imageData(path: string, src: string) {
  const url = resolveDocumentImageSrc(src, path)
  const data = await window.api.readSyncImage(path, url)
  const blob = await (await fetch(data)).blob()
  if (blob.size > 10 * 1024 * 1024) throw Error('Image too large')
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  const digest = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('')
  return { blob, digest }
}
