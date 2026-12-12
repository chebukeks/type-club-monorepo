import DOMPurify from 'dompurify'
import 'katex/dist/katex.min.css'
import { resolveDocumentImageSrc } from './utils/fileUtils'
import type { PdfExportParams } from './types'

const { invoke, convertFileSrc } = window.__TAURI__.core

async function prepare() {
  const { html, options } = await invoke<{ html: string; options: PdfExportParams }>('print_source')
  const source = new DOMParser().parseFromString(html, 'text/html')
  document.documentElement.dataset.theme = source.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  const css = document.createElement('style')
  const size = options.pageSize === 'Letter' ? 'Letter' : 'A4'
  css.textContent = (source.head.querySelector('style')?.textContent ?? '') +
    '\n@page {size: ' + size + (options.landscape ? ' landscape' : ' portrait') +
    (options.pageNumbers ? '; margin-bottom: 16mm; @bottom-center { content: counter(page); font: 10pt sans-serif; color: #555 }' : '') +
    '} body { print-color-adjust: exact }'
  document.head.append(css)
  const fragment = DOMPurify.sanitize(source.body.innerHTML, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'base', 'link', 'meta', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['srcset', 'autofocus'],
  })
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
  document.body.replaceChildren(fragment)
  await Promise.all(Array.from(document.images, img => img.decode().catch(() => undefined)))
  await document.fonts.ready
}

void prepare().then(() => invoke('print_ready', { ready: true }), () => invoke('print_ready', { ready: false }))
