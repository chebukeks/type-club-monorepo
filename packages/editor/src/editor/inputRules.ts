import { enabled, observeOptions } from './autoformat'
import { callouts, emojis } from './extendedMarkdown'
/**
 * inputRules.ts — Правила автоматического форматирования при вводе
 *
 * Блочные правила:
 * - `# ` → heading 1 (## → h2, и т.д.)
 * - `---` → horizontal_rule
 *
 * Инлайн-правила (markdown-стиль):
 * - `**text**` → bold
 * - `*text*` → italic
 * - `` `text` `` → inline code
 */
import {
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
  InputRule,
} from 'prosemirror-inputrules'
import { schema } from './schema'
import type { Plugin } from 'prosemirror-state'
import { TextSelection } from 'prosemirror-state'
import { NodeType, MarkType } from 'prosemirror-model'

// ============================================================
// Блочные правила
// ============================================================

function headingRule(nodeType: NodeType, maxLevel: number) {
  return textblockTypeInputRule(
    new RegExp(`^(#{1,${maxLevel}})\\s$`),
    nodeType,
    match => ({ level: match[1].length })
  )
}

function hrRule(hrType: NodeType) {
  return new InputRule(
    /^---$/,
    (state, _match, start, _end) => {
      const $start = state.doc.resolve(start)
      const blockStart = $start.before($start.depth)
      const blockEnd = $start.after($start.depth)

      const tr = state.tr
      const paragraph = state.schema.nodes.paragraph.create()
      tr.replaceWith(blockStart, blockEnd, [hrType.create(), paragraph])
      tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + 2)))
      return tr
    }
  )
}

function codeBlockRule(nodeType: NodeType) {
  return textblockTypeInputRule(
    /^```([a-zA-Z0-9]*)\s$/,
    nodeType,
    match => ({ params: match[1] })
  )
}

function blockQuoteRule(nodeType: NodeType) {
  return wrappingInputRule(/^\s*>\s$/, nodeType)
}

function bulletListRule(nodeType: NodeType) {
  return wrappingInputRule(/^\s*([-+*])\s$/, nodeType)
}

function orderedListRule(nodeType: NodeType) {
  return wrappingInputRule(
    /^(\d+)\.\s$/,
    nodeType,
    match => ({ order: +match[1] }),
    (match, node) => node.childCount + node.attrs.order === +match[1]
  )
}

function taskListRule() {
  return new InputRule(
    /^\[([ xX])\]\s$/,
    (state, match, start, end) => {
      const $start = state.doc.resolve(start)
      if ($start.parent.type !== state.schema.nodes.paragraph || $start.depth < 2) return null
      
      const listItemPos = $start.before(-1)
      const node = state.doc.nodeAt(listItemPos)
      if (node?.type !== state.schema.nodes.list_item) return null

      const tr = state.tr
      tr.delete(start, end)
      tr.setNodeMarkup(listItemPos, null, { checked: match[1] !== ' ' })
      return tr
    }
  )
}

// ============================================================
// Инлайн-правила для markdown-синтаксиса
// ============================================================

/**
 * Правило: `**text**` → bold text
 * Срабатывает когда пользователь набирает закрывающий `**`
 */
function markInputRule(
  regexp: RegExp,
  markType: MarkType,
): InputRule {
  return new InputRule(regexp, (state, match, start, end) => {
    const textContent = match[1]

    if (!textContent || textContent.includes('\ufffc')) return null
    if (state.doc.resolve(start).parent.type === schema.nodes.math_inline) return null
    if (state.doc.rangeHasMark(start, end, schema.marks.code)) return null

    const tr = state.tr
    const mark = markType.create()
    const textNode = state.schema.text(textContent, mark.addToSet(state.doc.resolve(start).marks()))

    // Заменяем весь match (включая синтаксис) на текст с маркой
    tr.replaceWith(start, end, textNode)

    // Убираем марку из storedMarks, чтобы следующий ввод был нормальным текстом
    tr.removeStoredMark(markType)

    return tr
  })
}

// ============================================================
// Картинки и Ссылки
// ============================================================

function linkRule(): InputRule {
  return new InputRule(
    /(?:^|\s)\[([^\[]+)\]\(([^)]+)\)$/,
    (state, match, start, end) => {
      const [all, text, href] = match
      const tr = state.tr
      const trStart = start + (all.match(/^\s/) ? 1 : 0)
      
      const mark = schema.marks.link.create({ href })
      tr.replaceWith(trStart, end, schema.text(text, [mark]))
      tr.removeStoredMark(schema.marks.link)
      return tr
    }
  )
}

function imageRule(): InputRule {
  return new InputRule(
    /^!\[([^\[]*)\]\(([^)]+)\)\s?$/,
    (state, match, start, _end) => {
      const [, alt, src] = match
      const node = schema.nodes.image.create({ src, alt: alt || null })
      // Заменяем весь paragraph блочной нодой image
      const $start = state.doc.resolve(start)
      const parentStart = $start.before($start.depth)
      const parentEnd = $start.after($start.depth)
      return state.tr.replaceWith(parentStart, parentEnd, node)
    }
  )
}

// ============================================================
// Формулы
// ============================================================

function singleMathInlineRule(): InputRule {
  return new InputRule(
    /(?:[^\\]|^|\s)\$$/,
    (state, match, start, end) => {
      const trStart = start + match[0].indexOf('$')
      const tr = state.tr
      
      // Создаем math_inline с пробелом (пробел нужен, чтобы браузер мог поставить каретку)
      const node = schema.nodes.math_inline.create(null, schema.text(' '))
      tr.replaceWith(trStart, end, node)
      
      // Ставим TextSelection после пробела (позиция 2 внутри ноды)
      tr.setSelection(TextSelection.create(tr.doc, trStart + 2))
      return tr
    }
  )
}

function mathBlockRule(): InputRule {
  return textblockTypeInputRule(/^\$\$\s$/, schema.nodes.math_block)
}

// ============================================================
// Экспорт
// ============================================================

function activeRules() {
  const rules: InputRule[] = []
  if (enabled('lists')) rules.push(
    headingRule(schema.nodes.heading, 6), blockQuoteRule(schema.nodes.blockquote),
    bulletListRule(schema.nodes.bullet_list), orderedListRule(schema.nodes.ordered_list), taskListRule(),
    new InputRule(/^: $/, (state, _match, start) => {
      const cursor = state.doc.resolve(start)
      if (cursor.depth !== 1 || cursor.parent.type !== schema.nodes.paragraph || cursor.parent.content.size !== 1) return null
      const previous = state.doc.resolve(cursor.before()).nodeBefore
      if (!previous || previous.type !== schema.nodes.paragraph || !previous.content.size) return null
      const list = schema.nodes.definition_list.create(null, [
        schema.nodes.term.create(null, previous.content), schema.nodes.definition.createAndFill()!,
      ])
      const from = cursor.before() - previous.nodeSize
      const tr = state.tr.replaceWith(from, cursor.after(), list)
      return tr.setSelection(TextSelection.create(tr.doc, from + list.nodeSize - 3))
    }),
  )
  if (enabled('styles')) rules.push(
    hrRule(schema.nodes.horizontal_rule), codeBlockRule(schema.nodes.code_block),
    markInputRule(/(?<!\\)\*\*([^*]+)\*\*$/, schema.marks.strong),
    markInputRule(/(?<![\\*])\*([^*]+)\*$/, schema.marks.em),
    markInputRule(/(?<!\\)\x60([^\x60]+)\x60$/, schema.marks.code),
    markInputRule(/(?<!\\)~~([^~]+)~~$/, schema.marks.s),
    markInputRule(/(?<!\\)==([^=]+)==$/, schema.marks.highlight),
    markInputRule(/(?<!\\)\|\|([^|]+)\|\|$/, schema.marks.spoiler),
    imageRule(), linkRule(),
  )
  if (enabled('math')) rules.push(mathBlockRule(), singleMathInlineRule())
  if (enabled('scripts')) rules.push(
    markInputRule(/(?<![\\^\[])\^([^\s^\ufffc]+)\^$/, schema.marks.sup),
    markInputRule(/(?<![\\~])~([^\s~\ufffc]+)~$/, schema.marks.sub),
  )
  if (enabled('emoji')) rules.push(new InputRule(/(?<!\\):([\w+-]+):$/, (state, match, start, end) => {
    const value = emojis[match[1]]
    if (!value || state.selection.$from.parent.type === schema.nodes.math_inline) return null
    return state.tr.insertText(value, start, end)
  }))
  if (enabled('notes')) rules.push(
    // After typing a reference at the start of a line, ": " turns it into a definition.
    new InputRule(/^\ufffc: $/, (state, _match, start, end) => {
      const cursor = state.doc.resolve(start)
      const ref = cursor.parent.firstChild
      if (cursor.depth !== 1 || ref?.type !== schema.nodes.footnote_ref || cursor.parent.type !== schema.nodes.paragraph) return null
      const paragraph = schema.nodes.paragraph.create(null, cursor.parent.content.cut(end - start))
      const note = schema.nodes.footnote.create({ label: ref.attrs.label }, paragraph)
      const tr = state.tr.replaceWith(cursor.before(), cursor.after(), note)
      return tr.setSelection(TextSelection.create(tr.doc, cursor.before() + 2))
    }),
    new InputRule(/(?<!\\)\[\^([^\s\[\]]+)\]$/, (state, match, start, end) => {
      if (state.selection.$from.parent.type === schema.nodes.math_inline) return null
      return state.tr.replaceWith(start, end, schema.nodes.footnote_ref.create({ label: match[1] }))
    }),
  )
  if (enabled('callouts')) rules.push(new InputRule(/^(> )?\[!([a-z]+)\]([+-]?) $/i, (state, match, start, end) => {
    const cursor = state.doc.resolve(start)
    const kind = match[2].toUpperCase()
    if (!Object.prototype.hasOwnProperty.call(callouts, kind) || cursor.parent.type !== schema.nodes.paragraph) return null
    const attrs = { kind, fold: match[3] }
    if (!match[1]) {
      if (cursor.depth < 2 || cursor.node(-1).type !== schema.nodes.blockquote || cursor.index(-1)) return null
      return state.tr.delete(start, end).setNodeMarkup(cursor.before(-1), schema.nodes.callout, attrs)
    }
    const tr = state.tr.delete(start, end)
    const range = tr.doc.resolve(start).blockRange()
    return range ? tr.wrap(range, [{ type: schema.nodes.callout, attrs }]) : null
  }))
  return rules
}

export function getInputRulesPlugin(): Plugin {
  const rules = activeRules()
  const plugin = inputRules({ rules })
  plugin.spec.view = () => ({
    destroy: observeOptions(() => rules.splice(0, rules.length, ...activeRules())),
  })
  return plugin
}
