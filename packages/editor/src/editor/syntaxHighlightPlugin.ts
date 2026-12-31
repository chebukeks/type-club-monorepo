import { Plugin, PluginKey } from 'prosemirror-state'
import { changedRange } from './changedRange'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { Node as PMNode } from 'prosemirror-model'
import hljs from './codeLanguages'

export const syntaxHighlightKey = new PluginKey('syntaxHighlight')

type Token = { from: number; to: number; className: string }

// Nodes are immutable. Relative offsets also work when a block moves or is
// reused after undo, and the cache does not retain discarded documents.
const tokens = new WeakMap<PMNode, Token[]>()

/**
 * Проходит по DOM-дереву (полученному из highlight.js)
 * и маппит классы на ProseMirror Decorations.
 */
function parseDecorationsFromDOM(
  domNode: Node,
  startPos: number,
  decorations: Token[]
): number {
  let currentPos = startPos

  for (let child = domNode.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === child.TEXT_NODE) {
      currentPos += child.textContent?.length || 0
    } else if (child.nodeType === child.ELEMENT_NODE) {
      const element = child as HTMLElement
      const start = currentPos
      currentPos = parseDecorationsFromDOM(element, currentPos, decorations)
      const className = element.getAttribute('class')
      if (className) {
        decorations.push({ from: start, to: currentPos, className })
      }
    }
  }

  return currentPos
}

function highlight(node: PMNode): Token[] {
  const cached = tokens.get(node)
  if (cached) return cached
  const result: Token[] = []
  const language = (node.attrs.params || '').trim().toLowerCase()
  const text = node.textContent
  try {
    let html = ''
    if (text && language && hljs.getLanguage(language)) {
      html = hljs.highlight(text, { language, ignoreIllegals: true }).value
    } else if (text && language && !['text', 'plain', 'plaintext'].includes(language) && text.length < 400) {
      html = hljs.highlightAuto(text).value
    }
    if (html) {
      const div = document.createElement('div')
      div.innerHTML = html
      parseDecorationsFromDOM(div, 0, result)
    }
  } catch (err) {
    console.warn('Highlight js error:', err)
    return []
  }
  tokens.set(node, result)
  return result
}

function decorations(doc: PMNode, from = 0, to = doc.content.size): Decoration[] {
  const result: Decoration[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== 'code_block') return
    for (const token of highlight(node)) {
      result.push(Decoration.inline(pos + 1 + token.from, pos + 1 + token.to, { class: token.className }))
    }
    return false
  })
  return result
}

export const syntaxHighlightPlugin = new Plugin<DecorationSet>({
  key: syntaxHighlightKey,
  state: {
    init(_, { doc }) {
      return DecorationSet.create(doc, decorations(doc))
    },
    apply(tr, previous) {
      if (!tr.docChanged) return previous
      const { from, to } = changedRange(tr)
      const mapped = previous.map(tr.mapping, tr.doc)
      return mapped.remove(mapped.find(from, to)).add(tr.doc, decorations(tr.doc, from, to))
    },
  },
  props: {
    decorations(state) {
      return this.getState(state)
    },
  },
})
