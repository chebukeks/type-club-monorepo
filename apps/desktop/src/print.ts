import { paginateNotes } from './utils/printNotes'
import DOMPurify from 'dompurify'
import 'katex/dist/katex.min.css'
import { resolveDocumentImageSrc } from './utils/fileUtils'
import type { PdfExportParams } from './types'

const { invoke, convertFileSrc } = window.__TAURI__.core

async function renderDiagrams() {
  const blocks = Array.from(document.querySelectorAll<HTMLElement>('div.mermaid'))
  if (!blocks.length) return
  const mermaid = await import('mermaid').then(module => module.default).catch(() => null)
  mermaid?.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default',
    htmlLabels: false,
    suppressErrorRendering: true,
  })
  for (const [index, block] of blocks.entries()) {
    const source = block.textContent ?? ''
    try {
      if (!mermaid || source.length > 50000) throw new Error('Unavailable diagram')
      const { svg } = await mermaid.render('print-diagram-' + index, source)
      const graphic = DOMPurify.sanitize(svg, {
        RETURN_DOM_FRAGMENT: true,
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['foreignObject', 'image', 'script', 'animate', 'set'],
      })
      if (!graphic?.querySelector('svg')) throw new Error('Missing diagram')
      block.replaceChildren(graphic)
    } catch {
      const code = document.createElement('pre')
      code.textContent = source
      block.replaceWith(code)
    }
  }
}

async function prepare() {
  const { html, options } = await invoke<{ html: string; options: PdfExportParams }>('print_source')
  const source = new DOMParser().parseFromString(html, 'text/html')
  document.documentElement.dataset.theme = source.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  const css = document.createElement('style')
  const size = options.pageSize === 'Letter' ? 'Letter' : 'A4'
  css.textContent = (source.head.querySelector('style')?.textContent ?? '') +
    '\n@page {size: ' + size + (options.landscape ? ' landscape' : ' portrait') +
    (options.pageNumbers ? '; margin-bottom: 16mm' : '') +
    (options.pageNumbers && navigator.userAgent.includes('Windows')
      ? '; @bottom-center { content: counter(page); font: 10pt sans-serif; color: #555 }' : '') +
    '} body { print-color-adjust: exact } .mermaid, tr, figure { break-inside: avoid }' +
    ' .mermaid svg { max-width: 100%; height: auto } thead { display: table-header-group }'
  document.head.append(css)
  const fragment = DOMPurify.sanitize(source.body.innerHTML, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'base', 'link', 'meta', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['srcset', 'autofocus'],
  })
  if (!fragment) throw new Error('Unable to sanitize print document')
  for (const img of Array.from(fragment.querySelectorAll('img'))) {
    const src = img.getAttribute('src')
    if (!src || src.startsWith('data:')) continue
    const path = options.documentPath
    const url = path && /^(?:[a-z]:[\\/]|\/)/i.test(path) ? resolveDocumentImageSrc(src, path) : src
    if (url.startsWith('file:')) {
      img.src = convertFileSrc('image', 'typeclub-image') + '?file=' + encodeURIComponent(url)
    } else {
      img.removeAttribute('src')
    }
  }
  // The print WebView strips scripts and never runs the HTML beforeprint handler.
  for (const callout of fragment.querySelectorAll<HTMLDetailsElement>('details.md-callout')) callout.open = true
  document.body.replaceChildren(fragment)
  await renderDiagrams()
  await Promise.all(Array.from(document.images, img => img.decode().catch(() => undefined)))
  await document.fonts.ready
  if (source.body.dataset.notes === 'page') paginateNotes(options, source.body.dataset.preset === 'gost')
}

void prepare().then(() => invoke('print_ready', { ready: true }), () => invoke('print_ready', { ready: false }))
