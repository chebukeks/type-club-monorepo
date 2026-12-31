import { emojis } from './extendedMarkdown'
/**
 * schema.ts — ProseMirror Schema для Type Club
 *
 * Определяет модель документа: какие ноды (блоки) и марки (инлайн-стили)
 * доступны в редакторе.
 *
 * MVP: doc, paragraph, heading, horizontal_rule, table*, text,
 *      strong, em, code
 */
import { Schema } from 'prosemirror-model'
import { bulletList, orderedList, listItem } from 'prosemirror-schema-list'
import { tableNodes } from 'prosemirror-tables'
import { suggestionInsertMark, suggestionDeleteMark, suggestionNoteNode } from './suggestionSchema'

// ============================================================
// Таблицы из prosemirror-tables
// ============================================================
const tableNodeSpecs = tableNodes({
  tableGroup: 'block',
  cellContent: 'block+',
  cellAttributes: {
    alignment: {
      default: null,
      getFromDOM(dom: HTMLElement) {
        return dom.style.textAlign || null
      },
      setDOMAttr(value, attrs) {
        if (value) (attrs as Record<string, string>).style = ((attrs as Record<string, string>).style || '') + `text-align: ${value};`
      },
    },
  },
})

// ============================================================
// Схема
// ============================================================
export const schema = new Schema({
  nodes: {
    doc: {
      content: 'block+',
    },

    paragraph: {
      group: 'block',
      content: 'inline*',
      parseDOM: [{ tag: 'p' }],
      toDOM() { return ['p', 0] },
    },
    table_of_contents: {
      group: 'block',
      atom: true,
      selectable: false,
      attrs: { language: { default: 'en' } },
      toDOM: node => ['nav', node.attrs.language === 'ru' ? 'Оглавление' : 'Contents'],
    },
    callout: {
      group: 'block', content: 'block+', defining: true,
      attrs: { kind: { default: 'NOTE' }, title: { default: '' }, fold: { default: '' } },
      parseDOM: [{ tag: 'aside.md-callout', getAttrs: el => ({
        kind: el.dataset.kind, title: el.dataset.title, fold: el.dataset.fold,
      }) }],
      toDOM: node => ['aside', {
        class: 'md-callout', 'data-kind': node.attrs.kind,
        'data-title': node.attrs.title, 'data-fold': node.attrs.fold,
      }, 0],
    },
    definition_list: {
      group: 'block', content: '(term definition+)+',
      parseDOM: [{ tag: 'dl' }], toDOM: () => ['dl', 0],
    },
    term: {
      content: 'inline*', defining: true,
      parseDOM: [{ tag: 'dt' }], toDOM: () => ['dt', 0],
    },
    definition: {
      content: 'block+', defining: true,
      parseDOM: [{ tag: 'dd' }], toDOM: () => ['dd', 0],
    },
    footnote: {
      group: 'block', content: 'block+', defining: true,
      attrs: { label: {} },
      parseDOM: [{ tag: 'aside.md-note', getAttrs: el => ({ label: el.dataset.label }) }],
      toDOM: node => ['aside', { class: 'md-note', 'data-label': node.attrs.label }, 0],
    },
    footnote_ref: {
      group: 'inline', inline: true, atom: true, attrs: { label: {} },
      parseDOM: [{ tag: 'sup.md-ref', priority: 60, getAttrs: el => ({ label: el.dataset.label }) }],
      toDOM: node => ['sup', { class: 'md-ref', 'data-label': node.attrs.label, role: 'link', tabindex: '0' }, '[' + node.attrs.label + ']'],
      leafText: node => '[^' + node.attrs.label + ']',
    },
    shortcode: {
      group: 'inline', inline: true, atom: true, attrs: { label: {} },
      parseDOM: [{ tag: 'span[data-shortcode]', getAttrs: el => ({ label: el.dataset.shortcode }) }],
      toDOM: node => ['span', { 'data-shortcode': node.attrs.label, title: ':' + node.attrs.label + ':' }, emojis[node.attrs.label] || ':' + node.attrs.label + ':'],
      leafText: node => emojis[node.attrs.label] || ':' + node.attrs.label + ':',
    },
    blockquote: {
      content: 'block+',
      group: 'block',
      parseDOM: [{ tag: 'blockquote' }],
      toDOM() { return ['blockquote', 0] },
    },
    heading: {
      attrs: { level: { default: 1, validate: 'number' } },
      content: 'inline*',
      group: 'block',
      defining: true,
      parseDOM: [
        { tag: 'h1', attrs: { level: 1 } },
        { tag: 'h2', attrs: { level: 2 } },
        { tag: 'h3', attrs: { level: 3 } },
        { tag: 'h4', attrs: { level: 4 } },
        { tag: 'h5', attrs: { level: 5 } },
        { tag: 'h6', attrs: { level: 6 } },
      ],
      toDOM(node) { return [`h${node.attrs.level}`, 0] },
    },

    code_block: {
      content: 'text*',
      marks: '',
      group: 'block',
      code: true,
      defining: true,
      attrs: { params: { default: '' }, rawHtml: { default: false } },
      parseDOM: [
        {
          tag: 'pre',
          preserveWhitespace: 'full',
          getAttrs: (node: HTMLElement) => ({
            params: node.getAttribute('data-params') || '',
          }),
        },
      ],
      toDOM(node) {
        return ['pre', node.attrs.params ? { 'data-params': node.attrs.params } : {}, ['code', 0]]
      },
    },

    horizontal_rule: {
      group: 'block',
      parseDOM: [{ tag: 'hr' }],
      toDOM() { return ['hr'] },
    },

    // Подключаем таблицы
    ...tableNodeSpecs,

    bullet_list: {
      ...bulletList,
      content: 'list_item+',
      group: 'block',
    },

    ordered_list: {
      ...orderedList,
      content: 'list_item+',
      group: 'block',
    },

    list_item: {
      ...listItem,
      content: 'paragraph block*',
      attrs: {
        checked: { default: null }, // Для task-lists
      },
      parseDOM: [
        {
          tag: 'li',
          getAttrs(dom) {
            const hasCheckbox = (dom as HTMLElement).hasAttribute('data-checked')
            if (!hasCheckbox) return { checked: null }
            return { checked: (dom as HTMLElement).getAttribute('data-checked') === 'true' }
          },
        },
      ],
      toDOM(node) {
        if (node.attrs.checked !== null) {
          return [
            'li',
            {
              class: 'task-list-item',
              'data-checked': node.attrs.checked ? 'true' : 'false',
            },
            0,
          ]
        }
        return ['li', {}, 0]
      },
    },
    image: {
      attrs: {
        src: {},
        alt: { default: null },
        title: { default: null }
      },
      group: 'block',
      draggable: true,
      parseDOM: [{
        tag: 'figure.image-block',
        getAttrs(dom) {
          const img = (dom as HTMLElement).querySelector('img')
          return {
            src: img?.getAttribute('src') || '',
            alt: img?.getAttribute('alt') || null,
            title: img?.getAttribute('title') || null,
          }
        }
      }, {
        tag: 'img[src]',
        getAttrs(dom) {
          return {
            src: (dom as HTMLElement).getAttribute('src'),
            title: (dom as HTMLElement).getAttribute('title'),
            alt: (dom as HTMLElement).getAttribute('alt')
          }
        }
      }],
      toDOM(node) {
        const figure = document.createElement('figure')
        figure.className = 'image-block'
        const img = document.createElement('img')
        img.src = node.attrs.src
        if (node.attrs.alt) img.alt = node.attrs.alt
        if (node.attrs.title) img.title = node.attrs.title
        figure.appendChild(img)
        if (node.attrs.alt) {
          const caption = document.createElement('figcaption')
          caption.textContent = node.attrs.alt
          figure.appendChild(caption)
        }
        return figure
      }
    },

    math_inline: {
      inline: true,
      content: 'text*',
      group: 'inline',
      parseDOM: [{ tag: 'span.math-inline' }],
      toDOM: () => ['span', { class: 'math-inline' }, 0]
    },
    math_block: {
      content: 'text*',
      group: 'block',
      code: true,
      defining: true,
      parseDOM: [{ tag: 'div.math-block' }],
      toDOM() { return ['div', { class: 'math-block' }, 0] }
    },

    suggestion_note: suggestionNoteNode,

    text: {
      group: 'inline',
    },

    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      parseDOM: [{ tag: 'br' }],
      toDOM() { return ['br'] },
    },
  },

  marks: {
    link: {
      attrs: {
        href: {},
        title: { default: null }
      },
      inclusive: false,
      parseDOM: [{
        tag: 'a[href]',
        getAttrs(dom) {
          return {
            href: (dom as HTMLElement).getAttribute('href'),
            title: (dom as HTMLElement).getAttribute('title')
          }
        }
      }],
      toDOM(node) { 
        return ['a', { ...node.attrs }, 0] 
      }
    },
    strong: {
      parseDOM: [{ tag: 'b' }, { tag: 'strong' }, { style: 'font-weight', getAttrs: value => /^(bold(er)?|[5-9]\d{2,})$/.test(value as string) && null }],
      toDOM() { return ['strong', 0] },
    },
    em: {
      parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }],
      toDOM() { return ['em', 0] },
    },
    code: {
      code: true,
      parseDOM: [{ tag: 'code' }],
      toDOM() { return ['code', 0] },
    },
    s: {
      parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }, { style: 'text-decoration=line-through' }],
      toDOM() { return ['s', 0] },
    },
    sup: {
      excludes: 'sub sup', inclusive: false,
      parseDOM: [{ tag: 'sup' }], toDOM: () => ['sup', 0],
    },
    sub: {
      excludes: 'sup sub', inclusive: false,
      parseDOM: [{ tag: 'sub' }], toDOM: () => ['sub', 0],
    },
    highlight: {
      parseDOM: [{ tag: 'mark' }],
      toDOM() { return ['mark', 0] },
    },
    spoiler: {
      parseDOM: [{ tag: 'span.pm-spoiler' }],
      toDOM() { return ['span', { class: 'pm-spoiler' }, 0] },
    },
    suggestion_insert: suggestionInsertMark,
    suggestion_delete: suggestionDeleteMark,
  },
})
