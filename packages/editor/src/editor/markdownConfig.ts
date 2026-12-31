import hljs from './codeLanguages'
import { htmlBlocks } from './htmlBlocks'
import { markdownStyles } from './markdownStyles'
import { extendedMarkdown } from './extendedMarkdown'
/**
 * markdownConfig.ts — Markdown ↔ ProseMirror конвертация
 *
 * - parse(markdown: string) → ProseMirror Node (документ)
 * - serialize(doc: ProseMirrorNode) → markdown string
 *
 * Использует prosemirror-markdown (который внутри использует markdown-it).
 * Добавлена поддержка таблиц через markdown-it плагин.
 */
import { Node as PMNode } from 'prosemirror-model'
import {
  MarkdownParser,
  MarkdownSerializer,
} from 'prosemirror-markdown'
import MarkdownIt from 'markdown-it'
// @ts-expect-error: no types available for markdown-it-mark
import markPlugin from 'markdown-it-mark'
// @ts-ignore
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import { schema } from './schema'
// Use the same heading anchors with or without a generated contents list.
import GithubSlugger from 'github-slugger'
import { contentsTitle, markdownContents, splitContents } from './documentTools'
// @ts-ignore
import taskListsPlugin from 'markdown-it-task-lists'

// Самописный плагин для task-lists (избегаем багов markdown-it-task-lists)
function taskListPlugin(md: MarkdownIt) {
  md.core.ruler.after('inline', 'task_lists', (state: any) => {
    const tokens = state.tokens
    for (let i = 2; i < tokens.length; i++) {
      const item = tokens[i - 2]
      const inline = tokens[i]
      if (item.type !== 'list_item_open' || inline.type !== 'inline') continue
      const match = /^\[([ xX])\][ \t]+/.exec(inline.content)
      const first = inline.children?.[0]
      if (!match || first?.type !== 'text') continue
      item.attrSet('checked', String(match[1] !== ' '))
      inline.content = inline.content.slice(match[0].length)
      first.content = first.content.slice(match[0].length)
    }
  })
}

// Фикс для texmath: превращаем одинарный токен math_inline / math_inline_double в тройку (open, text, close)
// чтобы ProseMirror мог распарсить content: 'text*'
function texmathFixPlugin(md: MarkdownIt) {
  md.core.ruler.after('inline', 'texmath_fix', (state: any) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length; i++) {
      if ((tokens[i].type === 'math_block' || tokens[i].type === 'math_display') && !tokens[i].content.trim()) {
        tokens[i].content = ''
      }
      if (tokens[i].type === 'inline' && tokens[i].children) {
        const children = tokens[i].children
        for (let j = children.length - 1; j >= 0; j--) {
          if (children[j].type === 'math_inline' || children[j].type === 'math_inline_double') {
            const content = children[j].content
            
            // Используем обычные объекты, совместимые с prosemirror-markdown,
            const base = { level: 0, map: null, children: null, markup: '', info: '', meta: null, block: false, hidden: false }
            const open = { ...base, type: 'math_inline_open', tag: 'math', nesting: 1, attrs: null, content: '' } as any
            const text = { ...base, type: 'text', content: content, nesting: 0, attrs: null } as any
            const close = { ...base, type: 'math_inline_close', tag: 'math', nesting: -1, attrs: null, content: '' } as any
            
            children.splice(j, 1, open, text, close)
          }
        }
      }
    }
  })
}

// Переопределяем правило text, чтобы оно останавливалось на символе '|' (0x7c)
function patchedTextRule(state: any, silent: boolean) {
  let pos = state.pos
  while (pos < state.posMax) {
    const ch = state.src.charCodeAt(pos)
    if (ch === 0x7c /* | */) break
    switch (ch) {
      case 0x0a: case 0x21: case 0x23: case 0x24: case 0x25: case 0x26: case 0x2a: case 0x2b: 
      case 0x2d: case 0x3a: case 0x3c: case 0x3d: case 0x3e: case 0x40: case 0x5b: case 0x5c: 
      case 0x5d: case 0x5e: case 0x5f: case 0x60: case 0x7b: case 0x7d: case 0x7e:
        break
      default:
        pos++
        continue
    }
    break
  }
  if (pos === state.pos) return false
  if (!silent) state.pending += state.src.slice(state.pos, pos)
  state.pos = pos
  return true
}

// Кастомный плагин для парсинга спойлеров ||text||
function spoilerInlinePlugin(md: MarkdownIt) {
  // Меняем стандартное правило text, чтобы парсер проверял наши спойлеры
  md.inline.ruler.at('text', patchedTextRule)

  md.inline.ruler.before('emphasis', 'spoiler', (state: any, silent: boolean) => {
    const max = state.posMax
    const start = state.pos
    const marker = state.src.charCodeAt(start)

    // Ищем ||
    if (marker !== 0x7c /* | */) return false
    if (start + 1 >= max || state.src.charCodeAt(start + 1) !== 0x7c) return false

    let end = start + 2
    // Ищем закрывающие ||
    while (end < max - 1) {
      if (state.src.charCodeAt(end) === 0x7c && state.src.charCodeAt(end + 1) === 0x7c) {
        break
      }
      end++
    }

    if (end >= max - 1) return false // не нашли закрывающие, это не спойлер
    if (silent) return false // если silent мод, нам достаточно просто вернуть true (ниже) и не добавлять токены

    const tokenOpen = state.push('spoiler_open', 'span', 1)
    tokenOpen.markup = '||'
    tokenOpen.attrs = [['class', 'pm-spoiler']]
    
    // Рекурсивно парсим внутренний контент, чтобы поддерживать вложенные марки
    // Parsing into the parent token array invalidates pending delimiter offsets.
    const children: typeof state.tokens = []
    state.md.inline.parse(state.src.slice(start + 2, end), state.md, state.env, children)
    for (const child of children) {
      Object.assign(state.push(child.type, child.tag, child.nesting), child)
    }

    const tokenClose = state.push('spoiler_close', 'span', -1)
    tokenClose.markup = '||'

    state.pos = end + 2
    return true
  })
}

// ============================================================
// Парсер: Markdown → ProseMirror doc
// ============================================================

// Кастомный плагин для парсинга suggestion HTML spans.
// Превращает html_inline токены вида <span class="suggestion-insert|delete|note" ...>
// в пары suggestion_insert_open/close (и т.д.), чтобы MarkdownParser мог их обработать.
function suggestionHtmlPlugin(md: MarkdownIt) {
  md.core.ruler.after('inline', 'suggestion_html', (state: any) => {
    for (let i = 0; i < state.tokens.length; i++) {
      if (state.tokens[i].type !== 'inline' || !state.tokens[i].children) continue

      const children = state.tokens[i].children as any[]
      const newChildren: any[] = []
      const openSuggestionStack: string[] = []

      for (let j = 0; j < children.length; j++) {
        const tok = children[j]

        if (tok.type !== 'html_inline') {
          newChildren.push(tok)
          continue
        }

        const content = tok.content as string

        // --- suggestion_note (self-closing atom node) ---
        const noteMatch = content.match(/^<span\s+class="suggestion-note"([^>]*)>(.*)$/)
        if (noteMatch) {
          const attrStr = noteMatch[1]
          const rest = noteMatch[2]
          const noteTok = new state.Token('suggestion_note', 'span', 0)
          noteTok.attrs = [
            ['noteId', extractAttr(attrStr, 'data-note-id') || extractAttr(attrStr, 'data-od-id')],
            ['sugAuthorId', extractAttr(attrStr, 'data-sug-author-id')],
            ['sugAuthorName', extractAttr(attrStr, 'data-sug-author-name')],
            ['sugColor', extractAttr(attrStr, 'data-sug-color')],
            ['replies', extractAttr(attrStr, 'data-replies')],
            ['noteText', extractAttr(attrStr, 'data-note-text') || extractAttr(attrStr, 'data-sug-note-text')],
            ['sugCreatedAt', extractAttr(attrStr, 'data-sug-created-at')],
          ]
          newChildren.push(noteTok)

          // If the rest of this token didn't contain </span>, advance j until closing </span> is consumed
          if (!rest.includes('</span>')) {
            while (j + 1 < children.length) {
              j++
              const nextTok = children[j]
              if (nextTok.type === 'html_inline' && nextTok.content.includes('</span>')) {
                break
              }
            }
          }
          continue
        }

        // --- suggestion_insert open ---
        const insertOpenMatch = content.match(/^<span\s+class="suggestion-insert"([^>]*)>$/)
        if (insertOpenMatch) {
          const attrStr = insertOpenMatch[1]
          const insTok = new state.Token('suggestion_insert_open', 'span', 1)
          insTok.attrs = [
            ['odId', extractAttr(attrStr, 'data-od-id')],
            ['sugAuthorId', extractAttr(attrStr, 'data-sug-author-id')],
            ['sugAuthorName', extractAttr(attrStr, 'data-sug-author-name')],
            ['sugCreatedAt', extractAttr(attrStr, 'data-sug-created-at')],
            ['sugColor', extractStyleVar(attrStr, '--sug-color') || extractAttr(attrStr, 'data-sug-color')],
          ]
          newChildren.push(insTok)
          openSuggestionStack.push('suggestion_insert')
          continue
        }

        // --- suggestion_delete open ---
        const deleteOpenMatch = content.match(/^<span\s+class="suggestion-delete"([^>]*)>$/)
        if (deleteOpenMatch) {
          const attrStr = deleteOpenMatch[1]
          const delTok = new state.Token('suggestion_delete_open', 'span', 1)
          delTok.attrs = [
            ['odId', extractAttr(attrStr, 'data-od-id')],
            ['sugAuthorId', extractAttr(attrStr, 'data-sug-author-id')],
            ['sugAuthorName', extractAttr(attrStr, 'data-sug-author-name')],
            ['sugCreatedAt', extractAttr(attrStr, 'data-sug-created-at')],
            ['sugColor', extractStyleVar(attrStr, '--sug-color') || extractAttr(attrStr, 'data-sug-color')],
          ]
          newChildren.push(delTok)
          openSuggestionStack.push('suggestion_delete')
          continue
        }

        // --- closing </span> for suggestion_insert or suggestion_delete ---
        if (content.trim() === '</span>' && openSuggestionStack.length > 0) {
          const top = openSuggestionStack.pop()
          const matchType = top === 'suggestion_insert' ? 'suggestion_insert_close' : 'suggestion_delete_close'
          const closeTok = new state.Token(matchType, 'span', -1)
          newChildren.push(closeTok)
          continue
        }

        // Not a suggestion span — keep as is
        newChildren.push(tok)
      }

      state.tokens[i].children = newChildren
    }
  })
}

function noteAttributes(a: PMNode['attrs']): string {
  const escape = (value: string) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/\n/g, '&#10;').replace(/"/g, '&quot;')
  const attrs = {
    'data-note-id': a.noteId, 'data-sug-author-id': a.sugAuthorId || 0,
    'data-sug-author-name': a.sugAuthorName, 'data-sug-color': a.sugColor || '#f59e0b',
    'data-replies': a.replies, 'data-note-text': a.noteText, 'data-sug-created-at': a.sugCreatedAt,
  }
  return Object.entries(attrs).map(([name, value]) => name + '="' + escape(value ?? '') + '"').join(' ')
}

function extractAttr(str: string, name: string): string {
  const re = new RegExp(`${name}="([^"]*)"`, 'i')
  const m = str.match(re)
  return m ? m[1].replace(/&quot;/g, '"') : ''
}

function extractStyleVar(str: string, varName: string): string {
  const re = new RegExp(`${varName.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}:\s*([^;"]+)`, 'i')
  const m = str.match(re)
  return m ? m[1].trim() : ''
}

// Создаём markdown-it экземпляр с поддержкой таблиц, strikethrough, mark и нашего taskListPlugin
// Отключаем 'code' (4-space indented code blocks), чтобы отступы в обычном тексте не превращались в блоки кода
const md = new MarkdownIt('default', { html: true })
  .disable('code')
  .enable('table')
  .enable('strikethrough')
  .use(markPlugin)
  .use(taskListPlugin)
  .use(texmath, { engine: katex, delimiters: 'dollars' })
  .use(texmathFixPlugin)
  .use(spoilerInlinePlugin).use(extendedMarkdown)
  .use(htmlBlocks)
  .use(suggestionHtmlPlugin)

/**
 * Парсер.
 * Маппинг markdown-it токенов → ProseMirror nodes/marks.
 */
function getTokenAttr(tok: any, name: string): string {
  if (!tok) return ''
  if (typeof tok.attrGet === 'function') {
    return tok.attrGet(name) || ''
  }
  if (Array.isArray(tok.attrs)) {
    const found = tok.attrs.find((pair: any) => pair[0] === name)
    return found ? String(found[1] ?? '') : ''
  }
  if (tok.attrs && typeof tok.attrs === 'object') {
    return String(tok.attrs[name] ?? '')
  }
  return ''
}

export const markdownParser = new MarkdownParser(schema, md, {
  // Блочные ноды
  callout: { block: 'callout', getAttrs: token => token.meta },
  dl: { block: 'definition_list' },
  dt: { block: 'term' },
  dd: { block: 'definition' },
  footnote: { block: 'footnote', getAttrs: token => token.meta },
  footnote_ref: { node: 'footnote_ref', getAttrs: token => token.meta },
  shortcode: { node: 'shortcode', getAttrs: token => token.meta },
  sup: { mark: 'sup' },
  sub: { mark: 'sub' },
  blockquote: { block: 'blockquote' },
  paragraph: { block: 'paragraph' },
  heading: {
    block: 'heading',
    getAttrs: (tok) => ({ level: Number(tok.tag.slice(1)) }),
  },
  hr: { node: 'horizontal_rule' },
  hard_break: { node: 'hard_break' },

  // Списки
  bullet_list: { block: 'bullet_list' },
  ordered_list: { block: 'ordered_list', getAttrs: tok => ({ order: Number(getTokenAttr(tok, 'start')) || 1 }) },
  list_item: { 
    block: 'list_item',
    getAttrs: (tok) => {
      const checked = getTokenAttr(tok, 'checked')
      return { checked: checked === 'true' ? true : checked === 'false' ? false : null }
    }
  },

  // Таблицы
  table: { block: 'table' },
  thead: { ignore: true }, // Контент обрабатывается через tr
  tbody: { ignore: true },
  tr: { block: 'table_row' },

  // Inline marks
  em: { mark: 'em' },
  strong: { mark: 'strong' },
  code_inline: { mark: 'code', noCloseToken: true },
  s: { mark: 's' },
  mark: { mark: 'highlight' },
  spoiler: { mark: 'spoiler' },

  // Игнорируемые токены (не в MVP)
  readme_html: { block: 'code_block', attrs: { params: 'html', rawHtml: true }, noCloseToken: true },
  code_block: { block: 'code_block', noCloseToken: true },
  fence: { block: 'code_block', getAttrs: tok => ({ params: tok.info || '' }), noCloseToken: true },
  
  // КРИТИЧЕСКИЙ ФИКС: Используем `block` вместо `node`, чтобы MarkdownParser
  // зарегистрировал обработчики _open и _close для инлайн-ноды, позволив ей содержать текст!
  math_inline: { block: 'math_inline' },
  math_inline_double: { block: 'math_inline' },
  
  math_block: { block: 'math_block', noCloseToken: true },
  math_display: { block: 'math_block', noCloseToken: true },
  image: { 
    node: 'image', 
    getAttrs: tok => ({ 
      src: getTokenAttr(tok, 'src'), 
      alt: tok.children?.[0]?.content || getTokenAttr(tok, 'alt') || null, 
      title: getTokenAttr(tok, 'title') || null 
    }) 
  },
  link: { 
    mark: 'link', 
    getAttrs: tok => ({ 
      href: getTokenAttr(tok, 'href'), 
      title: getTokenAttr(tok, 'title') || null 
    }) 
  },
  softbreak: { node: 'hard_break' },
  hardbreak: { node: 'hard_break' },

  // Suggestion marks & nodes (parsed from HTML by suggestionHtmlPlugin)
  suggestion_insert: { mark: 'suggestion_insert', getAttrs: (tok: any) => ({
    odId: getTokenAttr(tok, 'odId'),
    sugAuthorId: Number(getTokenAttr(tok, 'sugAuthorId')) || 0,
    sugAuthorName: getTokenAttr(tok, 'sugAuthorName'),
    sugColor: getTokenAttr(tok, 'sugColor') || '#3b82f6',
    sugCreatedAt: getTokenAttr(tok, 'sugCreatedAt'),
  })},
  suggestion_delete: { mark: 'suggestion_delete', getAttrs: (tok: any) => ({
    odId: getTokenAttr(tok, 'odId'),
    sugAuthorId: Number(getTokenAttr(tok, 'sugAuthorId')) || 0,
    sugAuthorName: getTokenAttr(tok, 'sugAuthorName'),
    sugColor: getTokenAttr(tok, 'sugColor') || '#ef4444',
    sugCreatedAt: getTokenAttr(tok, 'sugCreatedAt'),
  })},
})

// Кастомные обработчики для ячеек таблицы
// В markdown-it внутри td/th лежат inline-токены, но prosemirror-tables требует блок (paragraph)
// Поэтому мы вручную открываем paragraph при открытии ячейки и закрываем при закрытии.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handlers = (markdownParser as any).tokenHandlers || (markdownParser as any).handlers

if (handlers) {
  handlers.th_open = (state: any, token: any) => {
    state.openNode(schema.nodes.table_header, { alignment: getTokenAttr(token, 'style').split(':')[1] || null })
    state.openNode(schema.nodes.paragraph)
  }
  handlers.th_close = (state: any) => {
    state.closeNode() // close paragraph
    state.closeNode() // close table_header
  }
  handlers.td_open = (state: any, token: any) => {
    state.openNode(schema.nodes.table_cell, { alignment: getTokenAttr(token, 'style').split(':')[1] || null })
    state.openNode(schema.nodes.paragraph)
  }
  handlers.td_close = (state: any) => {
    state.closeNode() // close paragraph
    state.closeNode() // close table_cell
  }

  // Кастомный обработчик для image (теперь блочная нода).
  // Markdown-it помещает image как inline-токен внутри paragraph.
  // Мы закрываем текущий paragraph, вставляем image как блок, и открываем новый paragraph.
  handlers.image = (state: any, tok: any) => {
    const src = getTokenAttr(tok, 'src')
    const alt = tok.children?.[0]?.content || getTokenAttr(tok, 'alt') || null
    const title = getTokenAttr(tok, 'title') || null

    // Закрываем открытый paragraph
    state.closeNode()
    // Добавляем image как блок
    state.addNode(schema.nodes.image, { src, alt, title })
    // Открываем новый paragraph для оставшихся inline-токенов
    state.openNode(schema.nodes.paragraph)
  }

  // Suggestion note: inline atom node parsed from HTML by suggestionHtmlPlugin.
  // The token has type 'suggestion_note' with nesting=0 and attrs as key-value pairs.
  handlers.suggestion_note = (state: any, tok: any) => {
    state.addNode(schema.nodes.suggestion_note, {
      noteId: getTokenAttr(tok, 'noteId'),
      sugAuthorId: Number(getTokenAttr(tok, 'sugAuthorId')) || 0,
      sugAuthorName: getTokenAttr(tok, 'sugAuthorName'),
      sugColor: getTokenAttr(tok, 'sugColor') || '#f59e0b',
      replies: getTokenAttr(tok, 'replies') || '',
      noteText: (getTokenAttr(tok, 'noteText') || '').replace(/&#10;/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
      sugCreatedAt: getTokenAttr(tok, 'sugCreatedAt'),
    })
  }

  // Обработчики для inline и блочного HTML (не относящегося к suggestion-разметке):
  // Сохраняем их как обычный текст, чтобы такие теги как <term>, <topic>, <br> и т.д. не ломали парсер
  handlers.html_inline = (state: any, tok: any) => {
    if (/^<br\s*\/?>$/i.test(tok.content) && state.stack.some((entry: any) => entry.type?.name === 'table_row')) {
      state.addNode(schema.nodes.hard_break)
      return
    }
    state.addText(tok.content)
  }
  handlers.html_block = (state: any, tok: any) => {
    state.openNode(schema.nodes.paragraph)
    state.addText(tok.content)
    state.closeNode()
  }
}

// ============================================================
// Сериализатор: ProseMirror doc → Markdown
// ============================================================

// Кеш сериализации image нод: ProseMirror переиспользует неизменённые ноды
// (structural sharing), поэтому WeakMap по ссылке на ноду даёт ~100% cache hit
// при редактировании текста. Избегаем конкатенации мегабайтных base64 строк.
const imageSerializeCache = new WeakMap<PMNode, string>()

export const markdownSerializer = new MarkdownSerializer(
  {
    // --- Ноды ---
    doc(state, node) {
      state.renderContent(node)
    },

    table_of_contents(state, node, parent) {
      state.text(markdownContents(parent, contentsTitle(node)), false)
      state.closeBlock(node)
    },

    paragraph(state, node, parent, index) {
      const title = index === 0 && parent.type === schema.nodes.doc && contentsTitle(node)
      if (title) state.text(markdownContents(parent, title), false)
      else state.renderInline(node)
      state.closeBlock(node)
    },

    callout(state, node) {
      const { kind, title, fold } = node.attrs
      state.wrapBlock('> ', null, node, () => {
        state.write('[!' + kind + ']' + fold + (title ? ' ' + title : '') + '\n')
        state.renderContent(node)
      })
    },
    footnote_ref(state, node) { state.write('[^' + node.attrs.label + ']') },
    shortcode(state, node) { state.write(':' + node.attrs.label + ':') },
    footnote(state, node) {
      state.wrapBlock('    ', '[^' + node.attrs.label + ']: ', node, () => state.renderContent(node))
    },
    definition_list(state, node) {
      state.renderContent(node)
      state.closeBlock(node)
    },
    term(state, node, _parent, index) {
      if (index) state.write('\n')
      state.renderInline(node)
      state.ensureNewLine()
    },
    definition(state, node) {
      const body = markdownSerializer.serialize(node)
      state.write(': ' + body.replace(/\n/g, '\n  '))
      state.ensureNewLine()
    },
    blockquote(state, node) {
      state.wrapBlock('> ', null, node, () => state.renderContent(node))
    },

    heading(state, node) {
      state.write('#'.repeat(node.attrs.level) + ' ')
      state.renderInline(node)
      state.closeBlock(node)
    },

    code_block(state, node) {
      if (node.attrs.rawHtml) {
        state.text(node.textContent, false)
        state.closeBlock(node)
        return
      }
      let fenceLength = 3
      for (const match of node.textContent.matchAll(/`{3,}/g)) fenceLength = Math.max(fenceLength, match[0].length + 1)
      const fence = '`'.repeat(fenceLength)
      state.write(fence + (node.attrs.params || '') + '\n')
      state.text(node.textContent, false)
      if (node.textContent) state.write('\n')
      state.write(fence)
      state.closeBlock(node)
    },

    horizontal_rule(state, node) {
      state.write('---')
      state.closeBlock(node)
    },

    bullet_list(state, node) {
      state.renderList(node, '  ', () => '- ')
    },

    ordered_list(state, node) {
      const start = node.attrs.order || 1
      const maxW = String(start + node.childCount - 1).length
      const space = state.repeat(' ', maxW + 2)
      state.renderList(node, space, i => {
        const nStr = String(start + i)
        return state.repeat(' ', maxW - nStr.length) + nStr + '. '
      })
    },

    list_item(state, node) {
      if (node.attrs.checked !== null) {
        state.write(node.attrs.checked ? '[x] ' : '[ ] ')
      }
      state.renderContent(node)
    },

    hard_break(state) {
      state.write('\\\n')
    },

    text(state, node) {
      if (node.marks.some(mark => mark.type === schema.marks.sup || mark.type === schema.marks.sub)) {
        state.write((node.text || '').replace(/[\\ ^~]/g, '\\$&'))
      } else {
        state.text(node.text || '')
      }
    },

    // --- Таблицы ---
    table(state, node) {
      // Собираем все строки
      const rows: PMNode[] = []
      node.forEach(row => rows.push(row))

      if (rows.length === 0) {
        state.closeBlock(node)
        return
      }

      // Проходим по всем ячейкам для определения ширин
      const colWidths: number[] = []
      for (const row of rows) {
        let col = 0
        row.forEach(cell => {
          const text = cellText(cell)
          const currentMax = colWidths[col] || 3
          colWidths[col] = Math.max(currentMax, text.length)
          col++
        })
      }

      // Максимальное количество колонок по всем строкам
      const maxCols = colWidths.length

      // Функция вывода строки
      const renderRow = (row: PMNode, isHeader = false) => {
        let col = 0
        let rowStr = '|'
        row.forEach(cell => {
          const text = cellText(cell)
          const width = colWidths[col] || 3
          rowStr += ` ${text.padEnd(width, ' ')} |`
          col++
        })
        // Добиваем пустые ячейки, если строка короче самой длинной
        while (col < maxCols) {
          const width = colWidths[col] || 3
          rowStr += ` ${' '.padEnd(width, ' ')} |`
          col++
        }
        state.write(rowStr + '\n')

        if (isHeader) {
          let sepStr = '|'
          for (let i = 0; i < maxCols; i++) {
            const width = colWidths[i] || 3
            const align = rows[0].maybeChild(i)?.attrs.alignment
            const left = align === 'left' || align === 'center' ? ':' : '-'
            const right = align === 'right' || align === 'center' ? ':' : '-'
            sepStr += left + '-'.repeat(width) + right + '|'
          }
          state.write(sepStr + '\n')
        }
      }

      // Рендерим заголовки и тело
      renderRow(rows[0], true)
      for (let i = 1; i < rows.length; i++) {
        renderRow(rows[i], false)
      }

      state.closeBlock(node)
    },
    table_cell() { /* обрабатывается в table */ },
    table_header() { /* обрабатывается в table */ },
    math_inline(state, node) {
      state.write('$' + node.textContent + '$')
    },
    math_block(state, node) {
      state.write('$$\n' + node.textContent.trim() + '\n$$')
      state.closeBlock(node)
    },
    suggestion_note(state, node) {
      const a = node.attrs
      const attrStr = noteAttributes(a)
      state.write(`<span class="suggestion-note" ${attrStr}></span>`)
    },
    image(state, node) {
      let cached = imageSerializeCache.get(node)
      if (!cached) {
        const alt = node.attrs.alt || ''
        const src = node.attrs.src || ''
        const title = node.attrs.title ? ` "${node.attrs.title.replace(/"/g, '\\"')}"` : ''
        cached = `![${alt}](${src}${title})`
        imageSerializeCache.set(node, cached)
      }
      state.write(cached)
      state.closeBlock(node)
    },
  },
  {
    sup: { open: '^', close: '^', expelEnclosingWhitespace: true },
    sub: { open: '~', close: '~', expelEnclosingWhitespace: true },
    // --- Marks ---
    link: {
      open: '[',
      close(_state, mark) {
        const href = mark.attrs.href || ''
        const title = mark.attrs.title ? ` "${mark.attrs.title.replace(/"/g, '\\"')}"` : ''
        return `](${href}${title})`
      },
      escape: false
    },
    strong: {
      open: '**',
      close: '**',
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    em: {
      open: '*',
      close: '*',
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    code: {
      open(_state, _mark, _parent, _index) { return '`' },
      close(_state, _mark, _parent, _index) { return '`' },
      escape: false,
    },
    s: {
      open: '~~',
      close: '~~',
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    highlight: {
      open: '==',
      close: '==',
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    spoiler: {
      open: '||',
      close: '||',
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    suggestion_insert: {
      open(_state, mark) {
        const a = mark.attrs
        return `<span class="suggestion-insert" data-od-id="${a.odId || ''}" data-sug-author-id="${a.sugAuthorId || 0}" data-sug-author-name="${a.sugAuthorName || ''}" data-sug-created-at="${a.sugCreatedAt || ''}" style="--sug-color: ${a.sugColor || '#3b82f6'}">`
      },
      close: '</span>',
    },
    suggestion_delete: {
      open(_state, mark) {
        const a = mark.attrs
        return `<span class="suggestion-delete" data-od-id="${a.odId || ''}" data-sug-author-id="${a.sugAuthorId || 0}" data-sug-author-name="${a.sugAuthorName || ''}" data-sug-created-at="${a.sugCreatedAt || ''}" style="--sug-color: ${a.sugColor || '#ef4444'}">`
      },
      close: '</span>',
    },
  },
  { escapeExtraCharacters: /\^(?=[^\s^]+\^)|:(?=[\w+-]+:)|\$(?=[^\n$]+\$)|=(?==[^=\n]+==)|\|(?=\|[^|\n]+\|\|)/g }
)

// ============================================================
// Хелперы
// ============================================================

/** Получить текстовое содержимое ячейки (с марками) */
function cellText(cell: PMNode): string {
  return markdownSerializer.serialize(cell).replace(/\|/g, '\\|').replace(/\\?\n/g, '<br>')
}

// ============================================================
// Публичные функции
// ============================================================

/** Markdown string → ProseMirror document */
export function parseMarkdown(markdown: string): PMNode {
  try {
    // Оптимизация: если документ содержит data: URI (встроенные изображения),
    // заменяем их на короткие плейсхолдеры перед парсингом markdown-it.
    // Это сокращает строку с 32+ МБ до нескольких КБ и радикально ускоряет токенизацию.
    const dataUriMap: Map<string, string> = new Map()
    const { title, body } = splitContents(markdown)
    let processedMarkdown = body

    if (markdown.includes('data:image/')) {
      let prefix = 'tc-image-placeholder-'
      while (markdown.includes(prefix)) prefix += 'x'
      processedMarkdown = body.replace(
        /data:image\/[a-zA-Z+]+;base64,[A-Za-z0-9+/=]+/g,
        match => {
          const placeholder = prefix + dataUriMap.size + '-end'
          dataUriMap.set(placeholder, match)
          return placeholder
        }
      )
    }

    const parsed = markdownParser.parse(processedMarkdown)
    const doc = title ? parsed.copy(parsed.content.addToStart(
      schema.nodes.table_of_contents.create({ language: title === 'Оглавление' ? 'ru' : 'en' })
    )) : parsed
    if (!dataUriMap.size) return doc
    // Restore data URIs in code, links and literal examples as well as images.
    // Keep the large payload out of both the tokenizer and JSON serialization.
    const restore = (value: string) => value.replace(/tc-image-placeholder-x*\d+-end/g, key => dataUriMap.get(key) ?? key)
    const json = doc.toJSON()
    function restoreStrings(record: Record<string, unknown>) {
      for (const [key, value] of Object.entries(record)) {
        if (typeof value === 'string' && value.includes('tc-image-placeholder-')) record[key] = restore(value)
        else if (typeof value === 'object' && value) restoreStrings(value as Record<string, unknown>)
      }
    }
    restoreStrings(json)
    return schema.nodeFromJSON(json)
  } catch (error: any) {
    console.error('Markdown parse error:', error)
    return schema.node('doc', null, [
      schema.node('paragraph', null, [
         schema.text('CRITICAL PARSE ERROR: ' + (error.message || String(error)))
      ]),
      schema.node('code_block', { params: '' }, [
         schema.text(String(error.stack || ''))
      ])
    ])
  }
}

// prosemirror-markdown checks the end of its output on every block close.
// On long documents this repeatedly flattens the entire string. Keep the
// same state (including pending closes, list tightness and parent indexes)
// and buffer completed output. The renderer only looks back for a newline
// or an unescaped "!" before a link, so two trailing characters suffice.
function serializeLargeDocument(doc: PMNode): string {
  const chunks: string[] = []
  const { nodes, marks, options } = markdownSerializer
  const buffered = { ...nodes }
  for (const [name, render] of Object.entries(nodes)) {
    if (!schema.nodes[name]?.isBlock) continue
    buffered[name] = (state, node, parent, index) => {
      render(state, node, parent, index)
      // out is internal. If the library stops exposing it, keep the full
      // output of serialize() instead. Nested lists also flush per block.
      if ('out' in state && typeof state.out === 'string' && state.out.length >= 4096) {
        chunks.push(state.out.slice(0, -2))
        state.out = state.out.slice(-2)
      }
    }
  }
  const tail = new MarkdownSerializer(buffered, marks, options).serialize(doc)
  chunks.push(tail)
  return chunks.join('')
}

/** ProseMirror document → Markdown string */
export function serializeMarkdown(doc: PMNode): string {
  try {
    return doc.content.size >= 4096 ? serializeLargeDocument(doc) : markdownSerializer.serialize(doc)
  } catch (err) {
    console.error('Ошибка сериализации Markdown:', err)
    return ''
  }
}

// Raw mode and unedited imports must keep the original body byte-for-byte.
export function refreshMarkdownContents(source: string): string {
  const { title, body } = splitContents(source)
  if (!title) return source
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : ''
  const contents = markdownContents(parseMarkdown(body), title).replace(/\n/g, newline)
  return bom + contents + (body ? newline + newline + body : '')
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface ExportHtmlOptions {
  notes?: 'page' | 'end'
  referencesTitle?: string
  theme?: 'dark' | 'light';
  preset?: 'standard' | 'gost';
  title?: string;
}

/** Markdown string → HTML string (for Export) */
export function generateExportHtml(markdown: string, themeOrOptions: 'dark' | 'light' | ExportHtmlOptions = 'dark'): string {
  const opts: ExportHtmlOptions = typeof themeOrOptions === 'string'
    ? { theme: themeOrOptions }
    : (themeOrOptions || {})
  const theme = opts.preset === 'gost' ? 'light' : (opts.theme || 'dark')
  const preset = opts.preset || 'standard'
  const title = escapeHtml(opts.title || 'Export')

  // --- Инициализируем чистый парсер специально для экспорта ---
  // Нам не нужны костыли для ProseMirror (texmathFixPlugin, кастомные чекбоксы),
  // нам нужен родной, стандартный рендер HTML.
  
  const exportMd = new MarkdownIt('default', {
    html: true,
    breaks: true,
    linkify: true,
    highlight(text, lang) {
      if (!lang || !hljs.getLanguage(lang)) return ''
      return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
    },
  })
    .disable('code')
    .use(texmath, { engine: katex, delimiters: 'dollars' })
    .use(taskListsPlugin, { enabled: true, label: true })
    .use(markPlugin)
    .use(spoilerInlinePlugin).use(extendedMarkdown)

  const defaultFence = exportMd.renderer.rules.fence
  exportMd.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    if (token.info.trim() === 'mermaid') {
      return `<div class="mermaid" style="text-align: center; margin: 24px 0;">${escapeHtml(token.content)}</div>`
    }
    return defaultFence ? defaultFence(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
  }

  const defaultHeadingOpen = exportMd.renderer.rules.heading_open || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  const contents = splitContents(markdown)
  const links: string[] = []
  const slugger = new GithubSlugger()
  exportMd.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const nextToken = tokens[idx + 1]
    if (nextToken && nextToken.type === 'inline') {
      const label = nextToken.children?.map(child => child.content).join('') || nextToken.content
      const slug = slugger.slug(label.trim()) || slugger.slug('section')
      tokens[idx].attrSet('id', slug)
      const indent = Number(tokens[idx].tag.slice(1)) - 1
      if (contents.title && label.trim()) links.push(`<a style="display:block;padding-left:${indent}em" href="#${slug}">${escapeHtml(label)}</a>`)
    }
    return defaultHeadingOpen(tokens, idx, options, env, self)
  }

  // Нормализуем относительные ссылки на загруженные картинки Type Club для внешних программ и экспорта в HTML/PDF
  const normalizedMarkdown = contents.body
    .replace(/(\]\()\/uploads\//g, '$1https://type-club.ru/uploads/')
    .replace(/(src=["'])\/uploads\//g, '$1https://type-club.ru/uploads/')

  // Конвертируем Markdown в HTML тело
  const env = {}
  const blocks = exportMd.parse(normalizedMarkdown, env)
  const definitions: typeof blocks = []
  let inDefinition = false
  const main = opts.notes ? blocks.filter(token => {
    if (token.type === 'footnote_open' && token.level === 0) inDefinition = true
    if (!inDefinition) return true
    definitions.push(token)
    if (token.type === 'footnote_close' && token.level === 0) inDefinition = false
    return false
  }) : blocks
  let rendered = exportMd.renderer.render(main, exportMd.options, env)
  if (definitions.length) {
    if (opts.notes === 'end') rendered += '<h2>' + escapeHtml(opts.referencesTitle || 'References') + '</h2>'
    rendered += exportMd.renderer.render(definitions, exportMd.options, env)
  }
  const bodyHtml = contents.title && links.length
    ? `<nav style="page-break-after:always;break-after:page"><strong>${contents.title}</strong>${links.join('')}</nav>${rendered}`
    : rendered
  
  // Стили повторяют CSS-переменные из index.css и стили из editorTheme.ts,
  // чтобы экспорт выглядел идентично Preview режиму в редакторе.
  return `
<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  
  <!-- Шрифты, идентичные редактору -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;650;700&display=swap">
  
  <!-- KaTeX CSS для математики -->
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css">
  <script type="module">
    import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.esm.min.mjs';
    mermaid.initialize({ startOnLoad: true, theme: '${theme === "light" ? "default" : "dark"}' });
  </script>
  
  <style>
    pre .hljs-keyword, pre .hljs-selector-tag { color: #b574cf }
    pre .hljs-string, pre .hljs-regexp { color: #70af60 }
    pre .hljs-title, pre .hljs-name { color: #549cdc }
    pre .hljs-number, pre .hljs-literal { color: #d59948 }
    pre .hljs-comment { color: #89909d; font-style: italic }
    [data-theme="light"] pre .hljs-keyword { color: #92208c }
    [data-theme="light"] pre .hljs-string { color: #337431 }
    [data-theme="light"] pre .hljs-title { color: #2464a7 }
    [data-theme="light"] pre .hljs-number { color: #885707 }
    /* === Тёмная тема (по умолчанию) === */
    :root,
    [data-theme="dark"] {
      --bg-base: #1a1b1e;
      --bg-hover: #2a2d33;
      --bg-active: #313238;
      --text-primary: #e1e1e3;
      --text-muted: #a0a4ab;
      --editor-text: #e1e1e3;
      --editor-heading: #e8eaed;
      --editor-heading-h3: #d2d4d7;
      --editor-heading-h4: #c0c3c8;
      --editor-heading-h5: #b0b3b8;
      --editor-heading-h6: #9ca0a8;
      --editor-strong: #f0f0f2;
      --editor-em: #c8cad0;
      --editor-strike: #7b7d85;
      --editor-code-bg: rgba(108, 140, 255, 0.1);
      --editor-code-text: #8ca8ff;
      --editor-mark-bg: rgba(255, 215, 0, 0.2);
      --editor-mark-text: #ffd700;
      --editor-link: #5865f2;
      --editor-hr: #3a3d44;
      --editor-blockquote-border: #6c8cff;
      --editor-blockquote-text: #a0a4ab;
      --editor-blockquote-bg: rgba(108, 140, 255, 0.05);
      --codeblock-bg: #1e1e1e;
      --codeblock-border: #2d2e32;
      --codeblock-text: #e4e6eb;
      --table-border: #232428;
      --table-header-bg: #1e2025;
      --table-header-text: #e8eaed;
      --table-cell-bg: rgba(30, 32, 37, 0.3);
      --table-cell-text: #c8cad0;
      --table-even-bg: rgba(30, 32, 37, 0.5);
      --math-render: #abb2bf;
    }

    /* === Светлая тема === */
    [data-theme="light"] {
      --bg-base: #ffffff;
      --bg-hover: #e8e8e8;
      --bg-active: #d4d4d4;
      --text-primary: #1e1e1e;
      --text-muted: #6e6e6e;
      --editor-text: #1e1e1e;
      --editor-heading: #1e1e1e;
      --editor-heading-h3: #333333;
      --editor-heading-h4: #444444;
      --editor-heading-h5: #555555;
      --editor-heading-h6: #666666;
      --editor-strong: #1e1e1e;
      --editor-em: #333333;
      --editor-strike: #999999;
      --editor-code-bg: rgba(68, 114, 196, 0.08);
      --editor-code-text: #4472c4;
      --editor-mark-bg: rgba(255, 217, 0, 0.521);
      --editor-mark-text: #704e00;
      --editor-link: #4472c4;
      --editor-hr: #e0e0e0;
      --editor-blockquote-border: #4472c4;
      --editor-blockquote-text: #6e6e6e;
      --editor-blockquote-bg: rgba(68, 114, 196, 0.05);
      --codeblock-bg: #f5f5f5;
      --codeblock-border: #e0e0e0;
      --codeblock-text: #1e1e1e;
      --table-border: #e0e0e0;
      --table-header-bg: #f0f0f0;
      --table-header-text: #1e1e1e;
      --table-cell-bg: transparent;
      --table-cell-text: #333333;
      --table-even-bg: rgba(0, 0, 0, 0.02);
      --math-render: #333333;
    }

    /* === Базовые стили (идентичны ProseMirror в Preview) === */
    html {
      background-color: var(--bg-base);
    }
    body {
      font-family: 'Inter', 'SF Pro Text', -apple-system, sans-serif;
      font-size: 15px;
      line-height: 1.75;
      color: var(--editor-text);
      background-color: var(--bg-base);
      max-width: 860px;
      margin: 0 auto;
      padding: 24px 48px;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    /* Печать / PDF: убираем белые рамки, фон заливает всю страницу */
    @page {
      margin: 0;
      size: A4;
    }
    @media print {
      body {
        max-width: none;
        padding: 1.5cm 2cm;
      }
    }

    /* Заголовки */
    h1 { font-size: 2em; font-weight: 700; color: var(--editor-heading); line-height: 1.3; margin: 1em 0 0.4em 0; }
    h2 { font-size: 1.5em; font-weight: 650; color: var(--editor-heading); line-height: 1.35; margin: 0.8em 0 0.3em 0; }
    h3 { font-size: 1.25em; font-weight: 600; color: var(--editor-heading); line-height: 1.4; margin: 0.7em 0 0.3em 0; }
    h4 { font-size: 1.1em; font-weight: 600; color: var(--editor-heading); line-height: 1.45; margin: 0.6em 0 0.3em 0; }
    h5 { font-size: 1.05em; font-weight: 600; color: var(--editor-heading); line-height: 1.5; margin: 0.5em 0 0.2em 0; }
    h6 { font-size: 1em; font-weight: 600; color: var(--editor-heading); line-height: 1.5; margin: 0.5em 0 0.2em 0; }

    p { margin: 0 0 0.5em 0; }

    /* Ссылки */
    a { color: var(--editor-link); text-decoration: none; }
    a:hover { text-decoration: underline; }

    /* Inline стили */
    strong { font-weight: 700; color: var(--editor-strong); }
    em { color: var(--editor-em); }
    s { text-decoration: line-through; color: var(--editor-strike); }
    mark { background: var(--editor-mark-bg); color: var(--editor-mark-text); border-radius: 3px; padding: 0 2px; }

    /* Inline code */
    code {
      font-family: 'JetBrains Mono', 'Fira Code', monospace;
      background: var(--editor-code-bg);
      border-radius: 4px;
      padding: 1px 6px;
      font-size: 0.88em;
      color: var(--editor-code-text);
    }

    /* Блоки кода */
    pre {
      background: var(--codeblock-bg);
      border-radius: 8px;
      margin: 16px 0;
      padding: 16px;
      overflow: auto;
      border: 1px solid var(--codeblock-border);
    }
    pre code {
      background: transparent;
      padding: 0;
      border-radius: 0;
      font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
      font-size: 14px;
      line-height: 1.5;
      color: var(--codeblock-text);
    }

    /* Цитаты */
    blockquote {
      border-left: 4px solid var(--editor-blockquote-border);
      padding: 8px 16px;
      margin: 16px 0;
      color: var(--editor-blockquote-text);
      background: var(--editor-blockquote-bg);
      border-radius: 0 4px 4px 0;
    }
    blockquote p { margin-bottom: 0.5em; color: inherit; }
    blockquote p:last-child { margin-bottom: 0; }

    /* Списки */
    ul, ol { padding-left: 24px; margin: 8px 0; }
    ul { list-style-type: disc; }
    ol { list-style-type: decimal; }
    li { margin-bottom: 4px; line-height: 1.6; }

    /* Task list */
    .task-list-item { list-style-type: none; }
    .task-list-item input[type="checkbox"] {
      margin-right: 8px;
      vertical-align: middle;
    }

    /* Таблицы */
    table {
      border-collapse: separate;
      border-spacing: 0;
      width: 100%;
      margin: 12px 0;
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid var(--codeblock-border);
    }
    th, td {
      padding: 8px 16px;
      border-bottom: 1px solid var(--table-border);
      border-right: 1px solid var(--table-border);
      vertical-align: top;
    }
    th:last-child, td:last-child { border-right: none; }
    tbody tr:last-child td { border-bottom: none; }
    th {
      background: var(--table-header-bg);
      font-weight: 600;
      color: var(--table-header-text);
      border-bottom: 2px solid var(--codeblock-border);
    }
    td { background: var(--table-cell-bg); color: var(--table-cell-text); }
    tbody tr:nth-child(even) td { background: var(--table-even-bg); }

    /* Горизонтальная линия */
    hr { border: none; border-top: 1px solid var(--editor-hr); margin: 16px 0; }

    /* Изображения */
    img {
      max-width: 100%;
      border-radius: 6px;
      display: block;
      margin: 12px auto;
    }

    :is([align], picture, td, th) img {
      display: inline-block;
      vertical-align: middle;
      margin: 0;
      height: auto;
      border-radius: 0;
    }

    /* Спойлеры (отображаются открытыми в экспорте) */
    .pm-spoiler {
      background: var(--bg-hover);
      border-radius: 4px;
      padding: 0 4px;
    }

    /* KaTeX: скрыть дубликат MathML */
    .katex-mathml {
      position: absolute;
      clip: rect(1px, 1px, 1px, 1px);
      padding: 0; border: 0;
      height: 1px; width: 1px;
      overflow: hidden;
    }
    .katex-display {
      overflow-x: auto;
      overflow-y: hidden;
      padding: 1rem 0;
    }
    .katex { color: var(--math-render); }

    /* Режим предложений (в экспорте скрываем непринятые изменения) */
    .suggestion-insert { display: none !important; }
    .suggestion-delete { color: inherit !important; text-decoration: none !important; background: transparent !important; opacity: 1 !important; padding: 0 !important; }
    .suggestion-note { display: none !important; }
    figure[data-sug-delete] { display: none !important; }

    ${preset === 'gost' ? `
    /* === Профиль ГОСТ 7.32 / 2.105 (НИР) === */
    @page {
      size: A4 portrait;
      margin: 20mm 10mm 20mm 30mm;
    }
    html, body {
      background: #ffffff !important;
      color: #000000 !important;
    }
    body {
      font-family: "Times New Roman", "Liberation Serif", serif !important;
      font-size: 14pt !important;
      line-height: 1.5 !important;
      color: #000000 !important;
      text-align: justify !important;
      padding: 0 !important;
      max-width: none !important;
    }
    p {
      text-indent: 1.25cm !important;
      margin-top: 0 !important;
      margin-bottom: 0 !important;
      line-height: 1.5 !important;
    }
    h1, h2, h3, h4, h5, h6 {
      font-family: "Times New Roman", "Liberation Serif", serif !important;
      color: #000000 !important;
      font-weight: bold !important;
      page-break-after: avoid !important;
    }
    h1 {
      font-size: 16pt !important;
      text-align: center !important;
      margin-top: 24pt !important;
      margin-bottom: 12pt !important;
      text-indent: 0 !important;
    }
    h2, h3, h4, h5, h6 {
      font-size: 14pt !important;
      text-align: left !important;
      text-indent: 1.25cm !important;
      margin-top: 14pt !important;
      margin-bottom: 6pt !important;
    }
    /* Списки по ГОСТ 7.32 (п. 6.7 — маркер тире/дефис) */
    ul, ol {
      padding-left: 1.25cm !important;
      margin: 6pt 0 !important;
    }
    ul {
      list-style-type: "–  " !important;
    }
    ol {
      list-style-type: decimal !important;
    }
    li {
      line-height: 1.5 !important;
      margin-bottom: 0 !important;
      text-indent: 0 !important;
      text-align: justify !important;
    }

    /* Таблицы по ГОСТ 7.32 (п. 6.8 — кегль 10-12pt, одинарный интервал) */
    table {
      margin: 12pt auto !important;
      border-collapse: collapse !important;
      width: 100% !important;
      border: 1px solid #000000 !important;
      font-size: 12pt !important;
      line-height: 1.15 !important;
    }
    th, td {
      border: 1px solid #000000 !important;
      padding: 5pt 8pt !important;
      font-size: 12pt !important;
      line-height: 1.15 !important;
      color: #000000 !important;
      background: transparent !important;
    }
    th {
      font-weight: bold !important;
      text-align: center !important;
      background: #f8f8f8 !important;
    }
    td {
      text-align: left !important;
    }

    /* Цитаты по ГОСТ */
    blockquote {
      border-left: 2px solid #000000 !important;
      padding-left: 1.25cm !important;
      margin: 10pt 0 !important;
      background: transparent !important;
      font-style: italic !important;
    }

    /* Формулы KaTeX по центру */
    .katex-display {
      margin: 12pt 0 !important;
      text-align: center !important;
    }

    code, pre {
      font-family: "Consolas", "Courier New", monospace !important;
      font-size: 11pt !important;
      background: #f5f5f5 !important;
      color: #000000 !important;
      border: 1px solid #cccccc !important;
    }
    ` : ''}
  ${markdownStyles}
  </style>
</head>
<body${opts.notes === 'page' ? ' data-notes="page" data-preset="' + (preset === 'gost' ? 'gost' : 'standard') + '"' : ''}>
  ${bodyHtml}
  <script>
    window.addEventListener('beforeprint', () => {
      document.querySelectorAll('details.md-callout:not([open])').forEach(element => {
        element.dataset.printOpened = 'true'
        element.open = true
      })
    })
    window.addEventListener('afterprint', () => {
      document.querySelectorAll('[data-print-opened]').forEach(element => {
        element.open = false
        delete element.dataset.printOpened
      })
    })
  </script>
</body>
</html>
  `.trim()
}
