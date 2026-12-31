import { parseNotes, type NoteOptions } from './exportNotes'
import MarkdownIt from 'markdown-it'
import { strToU8, zipSync } from 'fflate'
import { splitContents } from '../../../../packages/editor/src/editor/documentTools'

export interface BookOptions extends NoteOptions {
  title: string
  author: string
  language: string
  depth: number
}

const xml = '<?xml version="1.0" encoding="UTF-8"?>'
function escape(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function exportBook(source: string, format: 'fb2' | 'epub', options: BookOptions) {
  const { body, title: toc } = splitContents(source)
  const title = escape(options.title.trim())
  const author = escape(options.author.trim())
  const lang = escape(options.language)
  const id = crypto.randomUUID()
  const date = new Date().toISOString().slice(0, 19) + 'Z'
  const md = new MarkdownIt({ html: false, xhtmlOut: true })
  const { tokens, notes } = parseNotes(md, body)
  const page = options.notes === 'page'
  const heading = escape(options.referencesTitle || 'References')
  function reference(label: string) {
    const note = notes.get(label)
    const mark = '[' + escape(label) + ']'
    if (!note) return mark
    if (format === 'fb2') return '<a' + (page ? ' type="note"' : '') + ' l:href="#fn' + note.id + '">' + mark + '</a>'
    return '<sup><a' + (page ? ' epub:type="noteref"' : '') + ' href="#fn' + note.id + '">' + mark + '</a></sup>'
  }
  const images = new Map<string, { name: string, mime: string, data: string }>()
  function image(src: string, alt: string) {
    const match = /^data:image\/(png|jpeg|gif);base64,([a-z0-9+/]+=*)$/i.exec(src)
    if (!match) return escape(alt || (src.startsWith('data:') ? '' : src))
    let entry = images.get(src)
    if (!entry) {
      const ext = match[1].toLowerCase()
      try { atob(match[2]) } catch { return escape(alt) }
      entry = { name: 'image' + images.size + '.' + ext, mime: 'image/' + ext, data: match[2] }
      images.set(src, entry)
    }
    return format === 'fb2'
      ? `<image l:href="#${entry.name}"/>`
      : `<img src="${entry.name}" alt="${escape(alt)}" style="max-width:100%"/>`
  }
  const headings: { id: string, level: number, label: string }[] = []
  for (const [i, token] of tokens.entries()) {
    if (token.type !== 'heading_open') continue
    const label = tokens[i + 1].children?.map(t => t.content).join('') || tokens[i + 1].content
    const anchor = 'h' + (headings.length + 1)
    token.attrSet('id', anchor)
    headings.push({ id: anchor, level: Number(token.tag.slice(1)), label: escape(label) })
  }
  const entries = headings.filter(h => h.level <= options.depth && h.label.trim())
  const caption = toc || (lang === 'ru' ? 'Оглавление' : 'Contents')
  if (format === 'fb2') {
    const sections: string[] = []
    if (toc && entries.length) {
      sections.push('<section><title><p>' + caption + '</p></title>' +
        entries.map(h => `<p><a l:href="#${h.id}">${h.label}</a></p>`).join('') + '</section>')
    }
    function inline(token: typeof tokens[number]) {
      return (token.children ?? []).map(t => {
        if (t.type === 'footnote_ref') return reference(t.meta.label)
        if (t.type === 'code_inline') return '<code>' + escape(t.content) + '</code>'
        if (t.type === 'image') return image(t.attrGet('src') || '', t.content)
        return tags[t.type] ?? escape(t.content)
      }).join('')
    }
    let section = ''
    let index = 0
    let row: string[] | null = null
    let listDepth = 0
    const tags: Record<string, string> = {
      strong_open: '<strong>', strong_close: '</strong>', em_open: '<emphasis>', em_close: '</emphasis>',
      s_open: '<strikethrough>', s_close: '</strikethrough>', softbreak: ' ', hardbreak: ' ',
    }
    for (const [i, token] of tokens.entries()) {
      if (token.type === 'heading_open') {
        if (section) sections.push(section + '</section>')
        const h = headings[index++]
        section = `<section id="${h.id}"><title><p>${inline(tokens[i + 1]) || h.label}</p></title><empty-line/>`
        continue
      }
      if (token.type === 'list_item_open') listDepth++
      if (token.type === 'list_item_close') listDepth--
      if (token.type === 'tr_open') row = []
      let paragraph = ''
      if (token.type === 'inline' && tokens[i - 1]?.type !== 'heading_open') {
        paragraph = inline(token)
        if (row) { row.push(paragraph); continue }
        if (listDepth) paragraph = '• ' + paragraph
      }
      if (token.type === 'tr_close' && row) { paragraph = row.join(' | '); row = null }
      if (token.type === 'code_block' || token.type === 'fence') {
        paragraph = token.content.trimEnd().split('\n').map(line => '<code>' + escape(line) + '</code>').join('</p><p>')
      }
      if (paragraph) section = (section || '<section>') + '<p>' + paragraph + '</p>'
    }
    if (section) sections.push(section + '</section>')
    let extra = ''
    let end = ''
    for (const [label, note] of notes) {
      const paragraphs = note.blocks.map(t => t.type === 'inline' ? inline(t) : escape(t.content))
        .filter(Boolean).map(text => '<p>' + text + '</p>').join('')
      const entry = '<section id="fn' + note.id + '"><title><p>[' + escape(label) + ']</p></title>' +
        (paragraphs || '<empty-line/>') + '</section>'
      if (page && note.used) extra += entry
      else end += entry
    }
    if (end) sections.push('<section><title><p>' + heading + '</p></title>' + end + '</section>')
    const creator = '<author><nickname>' + (author || (lang === 'ru' ? 'Неизвестен' : 'Unknown')) + '</nickname></author>'
    return xml + `<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>other</genre>${creator}<book-title>${title}</book-title><lang>${lang}</lang></title-info>
<document-info><author><nickname>Type Club</nickname></author><date>${date.slice(0, 10)}</date><id>${id}</id><version>1.0</version></document-info></description>
<body><title><p>${title}</p></title>${sections.join('') || '<section><empty-line/></section>'}</body>${extra ? '<body name="notes">' + extra + '</body>' : ''}${Array.from(images.values(), item =>
      `<binary id="${item.name}" content-type="${item.mime}">${item.data}</binary>`).join('')}</FictionBook>`
  }

  // No remote dependencies in the reading order. Keep image descriptions.
  md.renderer.rules.image = (items, i) => image(items[i].attrGet('src') || '', items[i].content)
  md.renderer.rules.footnote_ref = (items, i) => reference(items[i].meta.label)
  let content = md.renderer.render(tokens, md.options, {})
  let end = ''
  for (const [label, note] of notes) {
    const foot = page && note.used
    const entry = '<aside id="fn' + note.id + '" epub:type="' + (foot ? 'footnote' : 'endnote') +
      '"><b>[' + escape(label) + ']</b>' + md.renderer.render(note.blocks, md.options, {}) + '</aside>'
    if (foot) content += entry
    else end += entry
  }
  if (end) content += '<section epub:type="endnotes"><h2>' + heading + '</h2>' + end + '</section>'
  const xhtml = (name: string, text: string) => xml +
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}"><head><title>${name}</title></head><body>${text}</body></html>`
  const links = entries.map(h => `<li style="margin-left:${h.level - 1}em"><a href="book.xhtml#${h.id}">${h.label}</a></li>`).join('')
  const nav = xhtml(caption, `<nav epub:type="toc"><h1>${caption}</h1><ol>${links || '<li><a href="book.xhtml">' + title + '</a></li>'}</ol></nav>`)
  const resources: Record<string, Uint8Array> = {}
  let manifest = ''
  for (const { name, mime, data } of images.values()) {
    resources[name] = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    manifest += `<item id="${name}" href="${name}" media-type="${mime}"/>`
  }
  const opf = xml + `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:${id}</dc:identifier>
<dc:title>${title}</dc:title><dc:language>${lang}</dc:language>${author ? '<dc:creator>' + author + '</dc:creator>' : ''}
<meta property="dcterms:modified">${date}</meta></metadata>
<manifest>${manifest}<item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>
<item id="book" href="book.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine>${toc && links ? '<itemref idref="nav"/>' : ''}<itemref idref="book"/></spine></package>`
  const bytes = zipSync({
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(xml + '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'package.opf': strToU8(opf),
    'nav.xhtml': strToU8(nav),
    'book.xhtml': strToU8(xhtml(title, content)),
    ...resources,
  })
  let binary = ''
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(binary)
}
