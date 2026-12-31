import { enabled } from './autoformat'
import { closeHistory } from 'prosemirror-history'
import { undoInputRule } from 'prosemirror-inputrules'
/**
 * keymap.ts — Горячие клавиши для ProseMirror
 */
import { keydownHandler, keymap } from 'prosemirror-keymap'
import { Fragment } from 'prosemirror-model'
import { toggleMark, wrapIn, chainCommands, newlineInCode } from 'prosemirror-commands'
import { deleteCodePair, enterInCode, indentInCode, pairInCode } from './codeEditing'
import { baseKeymap } from 'prosemirror-commands'
import { undo as pmUndo, redo as pmRedo } from 'prosemirror-history'
import { undo as yUndo, redo as yRedo } from 'y-prosemirror'
import { splitListItem, sinkListItem, liftListItem } from 'prosemirror-schema-list'
import { addRowAfter, deleteRow, CellSelection } from 'prosemirror-tables'
import { Command, TextSelection, NodeSelection, EditorState } from 'prosemirror-state'
import { schema } from './schema'
import { Plugin, PluginKey } from 'prosemirror-state'

/**
 * Универсальная команда выхода:
 * - Для инлайн-элементов (math_inline, активные инлайн-марки) — выход дальше на ту же строку (снимает стили или переводит каретку за инлайн-ноду).
 * - Для блочных элементов (code_block, table, math_block, blockquote, list_item) — выход на новую строку ниже (создаёт новый параграф).
 */
export const universalExitCommand: Command = (state, dispatch) => {
  const { $head, empty } = state.selection

  // 1. Инлайн-математика: выход за пределы math_inline на ту же строку
  if ($head.parent.type.name === 'math_inline') {
    if (dispatch) {
      const text = $head.parent.textContent
      const trimmed = text.trim()
      const nodeStart = $head.before()
      const nodeEnd = $head.after()
      if (trimmed.length === 0) {
        let tr = state.tr.replaceWith(nodeStart, nodeEnd, schema.text('$'))
        tr.setSelection(TextSelection.near(tr.doc.resolve(nodeStart + 1)))
        dispatch(tr)
      } else if (trimmed !== text) {
        const newNode = $head.parent.type.create(null, schema.text(trimmed))
        let tr = state.tr.replaceWith(nodeStart, nodeEnd, newNode)
        const newNodeEnd = nodeStart + trimmed.length + 2
        tr.setSelection(TextSelection.near(tr.doc.resolve(newNodeEnd)))
        dispatch(tr)
      } else {
        let tr = state.tr
        tr.setSelection(TextSelection.near(tr.doc.resolve(nodeEnd)))
        dispatch(tr)
      }
    }
    return true
  }

  // 2. Инлайн-стили: если активны марки у каретки (storedMarks или marks) — перемещаем каретку за пределы стиля в том же параграфе
  const activeMarks = state.storedMarks || (empty ? $head.marks() : [])
  if (activeMarks && activeMarks.length > 0) {
    if (dispatch) {
      let tr = state.tr
      const parent = $head.parent
      const parentStart = $head.start()
      const offset = $head.parentOffset

      // Находим правую границу текущего стиля в пределах текстового блока
      let exitOffset = offset
      let curOffset = 0
      for (let i = 0; i < parent.childCount; i++) {
        const child = parent.child(i)
        const childStart = curOffset
        const childEnd = curOffset + child.nodeSize

        if (childStart <= offset && offset <= childEnd) {
          let end = childEnd
          for (let j = i + 1; j < parent.childCount; j++) {
            const nextChild = parent.child(j)
            const hasAnyMark = nextChild.marks.some(m => activeMarks.some(a => a.type === m.type))
            if (hasAnyMark) {
              end += nextChild.nodeSize
            } else {
              break
            }
          }
          exitOffset = end
          break
        }
        curOffset = childEnd
      }

      const targetPos = parentStart + exitOffset
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)))
      tr.setStoredMarks([])
      dispatch(tr.scrollIntoView())
    }
    return true
  }

  // 3. Блочные элементы: table, code_block, math_block, blockquote, list_item
  for (let d = $head.depth; d > 0; d--) {
    const node = $head.node(d)
    const name = node.type.name

    if (name === 'table' || name === 'code_block' || name === 'math_block' || name === 'blockquote' ||
        name === 'callout' || name === 'definition_list' || name === 'footnote') {
      if (dispatch) {
        const endPos = $head.after(d)
        const tr = state.tr
        const p = schema.nodes.paragraph.createAndFill()!
        tr.insert(endPos, p)
        tr.setSelection(TextSelection.near(tr.doc.resolve(endPos + 1)))
        dispatch(tr.scrollIntoView())
      }
      return true
    }

    if (name === 'list_item') {
      // Ищем родительский список верхнего уровня
      let listDepth = d
      for (let ld = d - 1; ld > 0; ld--) {
        const parentName = $head.node(ld).type.name
        if (parentName === 'bullet_list' || parentName === 'ordered_list') {
          listDepth = ld
        } else if (parentName !== 'list_item') {
          break
        }
      }
      if (dispatch) {
        const endPos = $head.after(listDepth)
        const tr = state.tr
        const p = schema.nodes.paragraph.createAndFill()!
        tr.insert(endPos, p)
        tr.setSelection(TextSelection.near(tr.doc.resolve(endPos + 1)))
        dispatch(tr.scrollIntoView())
      }
      return true
    }
  }

  // 4. Обычный параграф / заголовок без активных марок: создаём новый параграф ниже
  if (dispatch) {
    const depth = $head.depth > 0 ? 1 : 0
    const endPos = $head.after(depth)
    const tr = state.tr
    const p = schema.nodes.paragraph.createAndFill()!
    tr.insert(endPos, p)
    tr.setSelection(TextSelection.near(tr.doc.resolve(endPos + 1)))
    dispatch(tr.scrollIntoView())
  }
  return true
}

const exitBlockByEsc: Command = universalExitCommand

// Команда: автосоздание таблицы при вводе |col1|col2| и нажатии Enter
const createTableOnEnter: Command = (state, dispatch) => {
  if (!enabled('styles')) return false
  const { $head } = state.selection
  if ($head.parent.type.name !== 'paragraph') return false
  
  const text = $head.parent.textContent
  // Если это спойлер (начинается и заканчивается на ||), не расцениваем это как таблицу
  if (/^\|\|.*\|\|$/.test(text)) return false

  const match = text.match(/^\|(.+)\|$/)
  if (!match) return false

  const cols = match[1].split('|').map(c => c.trim())
  
  if (dispatch) {
    // ВАЖНО: ячейки ProseMirror требуют "block+", то есть параграфа внутри!
    const headerCells = cols.map(c => {
      const textNode = c ? schema.text(c) : null
      const p = textNode ? schema.nodes.paragraph.create(null, textNode) : schema.nodes.paragraph.create()
      return schema.nodes.table_header.create(null, p)
    })
    
    const bodyCells = cols.map(() => {
      return schema.nodes.table_cell.create(null, schema.nodes.paragraph.create())
    })
    
    const table = schema.nodes.table.create(null, [
      schema.nodes.table_row.create(null, headerCells),
      schema.nodes.table_row.create(null, bodyCells)
    ])
    
    const tr = state.tr.replaceWith($head.before(), $head.after(), table)
    
    // Переносим курсор в первую ячейку тела таблицы
    // table_open(1) + tr_open(1) + firstRowSize
    const targetPos = $head.before() + 1 + table.firstChild!.nodeSize + 1
    tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)))
    
    dispatch(closeHistory(tr))
  }
  return true
}

// Команда: навигация Enter внутри таблицы
export const tableEnterNav: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.spec.code) return false
  let rowDepth = -1
  for (let d = $head.depth; d > 0; d--) {
    if ($head.node(d).type.name === 'table_row') {
      rowDepth = d
      break
    }
  }
  if (rowDepth === -1) return false

  const posAfterRow = $head.after(rowDepth)
  const isLastRow = posAfterRow === $head.end(rowDepth - 1)

  if (!dispatch) return true

  const selectNextRow = (tr: typeof state.tr) => {
    tr.setSelection(TextSelection.near(tr.doc.resolve(posAfterRow + 2), 1))
    dispatch(tr.scrollIntoView())
  }

  if (isLastRow) return addRowAfter(state, selectNextRow)
  selectNextRow(state.tr)
  return true
}

// Команда: удаление выделенной строки таблицы по Backspace
const tableBackspaceCommand: Command = (state, dispatch) => {
  const { selection } = state
  if (selection instanceof CellSelection && selection.isRowSelection()) {
    if (dispatch) {
      deleteRow(state, dispatch)
    }
    return true
  }
  return false
}

// Команда: автосоздание математического блока по $$ + Enter
const createMathBlockOnEnter: Command = (state, dispatch) => {
  if (!enabled('math')) return false
  const { $head } = state.selection
  if ($head.parent.type.name !== 'paragraph') return false
  
  if ($head.parent.textContent.trim() === '$$') {
    if (dispatch) {
      const start = $head.before()
      const end = $head.after()
      const tr = state.tr.replaceWith(start, end, schema.nodes.math_block.create())
      tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))
      dispatch(closeHistory(tr))
    }
    return true
  }
  return false
}

// Команда: автосоздание блока кода по ``` + Enter
const createCodeBlockOnEnter: Command = (state, dispatch) => {
  if (!enabled('styles')) return false
  const { $head } = state.selection
  if ($head.parent.type.name !== 'paragraph') return false
  
  const text = $head.parent.textContent
  const match = text.match(/^```([a-zA-Z0-9]*)$/)
  if (match) {
    if (dispatch) {
      const start = $head.before()
      const end = $head.after()
      const params = match[1]
      const tr = state.tr.replaceWith(start, end, schema.nodes.code_block.create({ params }))
      tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))
      dispatch(closeHistory(tr))
    }
    return true
  }
  return false
}

// Команда: удаление пустого блока кода по Backspace
const codeBlockBackspaceCommand: Command = (state, dispatch) => {
  if (!state.selection.empty) return false
  const { $head } = state.selection
  if ($head.parent.type.name !== 'code_block') return false
  if ($head.parent.textContent.length === 0) {
    if (dispatch) {
      const start = $head.before()
      const end = $head.after()
      const tr = state.tr.replaceWith(start, end, schema.nodes.paragraph.create())
      tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))
      dispatch(tr.scrollIntoView())
    }
    return true
  }
  return false
}

// Virtual keyboards often send beforeinput without a usable keydown. Keep
// native paragraph splitting out of the nested pre/code DOM.
const codeInput = new Plugin({
  props: {
    handleDOMEvents: {
      keydown(view, event) {
        if (event.keyCode !== 13 || event.ctrlKey || event.altKey || event.metaKey ||
            !view.editable || view.state.selection.$from.parent.type !== schema.nodes.code_block) return false
        // Let iOS deliver beforeinput, but skip ProseMirror's delayed Enter
        // fallback, which would otherwise fire again after preventDefault.
        return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
          (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      },
      beforeinput(view, event) {
        if (!view.editable || !event.cancelable || event.isComposing || event.defaultPrevented) return false
        const { state, dispatch } = view
        const { $from, $to } = state.selection
        if ($from.parent.type !== schema.nodes.code_block || !$from.sameParent($to)) return false
        const { inputType, data } = event
        if (inputType === 'insertParagraph' || inputType === 'insertLineBreak' ||
            (inputType === 'insertText' && /^(?:\r\n|\r|\n)$/.test(data ?? ''))) {
          if (!enterInCode(state, dispatch)) return false
        } else if (inputType === 'deleteContentBackward') {
          if (!codeBlockBackspaceCommand(state, dispatch) && !deleteCodePair(state, dispatch)) return false
        } else return false
        event.preventDefault()
        return true
      },
    },
  },
})

// ===== ИНЛАЙН МАТЕМАТИКА (TYPORA STYLE) =====

const mathBackspaceCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name !== 'math_inline') return false
  
  const text = $head.parent.textContent
  const textTrimmed = text.trim()
  const posInside = $head.parentOffset
  
  if (textTrimmed.length === 0) {
    if (dispatch) {
      // Пустая формула -> полностью удаляем
      let tr = state.tr
      tr.delete($head.before(), $head.after())
      dispatch(tr)
    }
    return true
  }
  
  if (posInside === 0 || (posInside === 1 && text.startsWith(' '))) {
    if (dispatch) {
      // Удаляем "левый" $ -> превращаем остаток в текст с правым $
      const rawFormula = textTrimmed
      let tr = state.tr
      tr.replaceWith($head.before(), $head.after(), schema.text(rawFormula + '$'))
      tr.setSelection(TextSelection.near(tr.doc.resolve($head.before())))
      dispatch(tr)
    }
    return true
  }
  return false
}

const mathDeleteCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name !== 'math_inline') return false
  
  const text = $head.parent.textContent
  const textTrimmed = text.trim()
  const posInside = $head.parentOffset
  const textLen = text.length
  
  if (textTrimmed.length === 0) {
    if (dispatch) {
      // Пустая формула -> оставляем только первый $
      let tr = state.tr
      tr.replaceWith($head.before(), $head.after(), schema.text('$'))
      tr.setSelection(TextSelection.near(tr.doc.resolve($head.before() + 1)))
      dispatch(tr)
    }
    return true
  }
  
  if (posInside === textLen || (posInside === textLen - 1 && text.endsWith(' '))) {
    if (dispatch) {
      // Удаляем "правый" $ -> превращаем остаток в текст с левым $
      const rawFormula = textTrimmed
      let tr = state.tr
      tr.replaceWith($head.before(), $head.after(), schema.text('$' + rawFormula))
      tr.setSelection(TextSelection.near(tr.doc.resolve($head.before() + rawFormula.length + 1)))
      dispatch(tr)
    }
    return true
  }
  return false
}

const mathSpaceCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name !== 'math_inline') return false
  
  if ($head.parent.textContent.trim().length === 0) {
    if (dispatch) {
      let tr = state.tr
      tr.replaceWith($head.before(), $head.after(), schema.text('$ '))
      tr.setSelection(TextSelection.near(tr.doc.resolve($head.before() + 2)))
      dispatch(tr)
    }
    return true
  }
  return false
}


const mathEscCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name === 'math_inline') {
    if ($head.parent.textContent.trim().length === 0) {
      if (dispatch) {
        let tr = state.tr
        tr.replaceWith($head.before(), $head.after(), schema.text('$'))
        tr.setSelection(TextSelection.near(tr.doc.resolve($head.before() + 1)))
        dispatch(tr)
      }
      return true
    } else {
      if (dispatch) {
        // Сначала trim, затем переставляем курсор
        const text = $head.parent.textContent
        const trimmed = text.trim()
        const nodeStart = $head.before()
        const nodeEnd = $head.after()
        if (trimmed !== text && trimmed.length > 0) {
          const newNode = $head.parent.type.create(null, schema.text(trimmed))
          let tr = state.tr.replaceWith(nodeStart, nodeEnd, newNode)
          // Нода пересоздана, ее размер = trimmed.length + 2
          const newNodeEnd = nodeStart + trimmed.length + 2
          tr.setSelection(TextSelection.near(tr.doc.resolve(newNodeEnd)))
          dispatch(tr)
        } else {
          let tr = state.tr
          tr.setSelection(TextSelection.near(tr.doc.resolve($head.after())))
          dispatch(tr)
        }
      }
      return true
    }
  }
  return exitBlockByEsc(state, dispatch)
}

const mathEnterCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name === 'math_inline') {
    if ($head.parent.textContent.trim().length === 0) {
      if (dispatch) {
        let tr = state.tr
        tr.replaceWith($head.before(), $head.after(), schema.text('$'))
        tr.setSelection(TextSelection.near(tr.doc.resolve($head.before() + 1)))
        dispatch(tr)
      }
      return true
    } else {
      if (dispatch) {
        const text = $head.parent.textContent
        const trimmed = text.trim()
        const nodeStart = $head.before()
        const nodeEnd = $head.after()
        if (trimmed !== text && trimmed.length > 0) {
          const newNode = $head.parent.type.create(null, schema.text(trimmed))
          let tr = state.tr.replaceWith(nodeStart, nodeEnd, newNode)
          const newNodeEnd = nodeStart + trimmed.length + 2
          tr.setSelection(TextSelection.near(tr.doc.resolve(newNodeEnd)))
          dispatch(tr)
        } else {
          let tr = state.tr
          tr.setSelection(TextSelection.near(tr.doc.resolve($head.after())))
          dispatch(tr)
        }
      }
      return true
    }
  }
  return false
}

const mathDollarCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name === 'math_inline') {
    if ($head.parent.textContent.trim().length === 0) {
      if (dispatch) {
        let tr = state.tr
        tr.replaceWith($head.before(), $head.after(), schema.text('$$'))
        tr.setSelection(TextSelection.near(tr.doc.resolve($head.before() + 2)))
        dispatch(tr)
      }
      return true
    } else {
      if (dispatch) {
        // Сначала trim, затем выходим
        const text = $head.parent.textContent
        const trimmed = text.trim()
        const nodeStart = $head.before()
        const nodeEnd = $head.after()
        if (trimmed !== text && trimmed.length > 0) {
          const newNode = $head.parent.type.create(null, schema.text(trimmed))
          let tr = state.tr.replaceWith(nodeStart, nodeEnd, newNode)
          const newNodeEnd = nodeStart + trimmed.length + 2
          tr.setSelection(TextSelection.near(tr.doc.resolve(newNodeEnd)))
          dispatch(tr)
        } else {
          let tr = state.tr
          tr.setSelection(TextSelection.near(tr.doc.resolve($head.after())))
          dispatch(tr)
        }
      }
      return true
    }
  }
  return false
}

// =========================================================

// Команда: пропуск math_inline стрелками (ArrowRight/ArrowLeft)
// Когда курсор стоит прямо перед/после неактивной ноды — перепрыгиваем через неё целиком
const mathArrowRightCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name === 'math_inline') return false
  const nodeAfter = $head.nodeAfter
  if (nodeAfter?.type.name === 'math_inline') {
    if (dispatch) {
      const target = $head.pos + nodeAfter.nodeSize
      dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(target), 1)))
    }
    return true
  }
  return false
}

const mathArrowLeftCommand: Command = (state, dispatch) => {
  const { $head } = state.selection
  if ($head.parent.type.name === 'math_inline') return false
  const nodeBefore = $head.nodeBefore
  if (nodeBefore?.type.name === 'math_inline') {
    if (dispatch) {
      const target = $head.pos - nodeBefore.nodeSize
      dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(target), -1)))
    }
    return true
  }
  return false
}

const headingBackspace: Command = (state, dispatch) => {
  const { $head } = state.selection
  if (!state.selection.empty) return false
  if ($head.parent.type.name !== 'heading') return false
  if ($head.parentOffset !== 0) return false // только в крайней левой позиции

  const level = $head.parent.attrs.level
  if (dispatch) {
    const pos = $head.before()
    const end = $head.after()
    if (level <= 1) {
      // h1 → paragraph: заменяем заголовок на параграф с тем же содержимым
      const content = $head.parent.content
      const tr = state.tr.replaceWith(pos, end, schema.nodes.paragraph.create(null, content))
      tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)))
      dispatch(tr)
    } else {
      // h3→h2, h2→h1 и т.д.: уменьшаем уровень
      const tr = state.tr.setNodeMarkup(pos, undefined, { level: level - 1 })
      dispatch(tr)
    }
  }
  return true
}

// Команда: установить уровень заголовка (Ctrl+1..6)
// Работает только с параграфами и заголовками.
function setHeadingLevel(level: number): Command {
  return (state, dispatch) => {
    const { $head } = state.selection
    const parentType = $head.parent.type.name
    if (parentType !== 'paragraph' && parentType !== 'heading') return false

    if (dispatch) {
      const pos = $head.before()
      if (level === 0 || (parentType === 'heading' && $head.parent.attrs.level === level)) {
        // Если 0 или уже такой уровень — превращаем обратно в параграф
        const content = $head.parent.content
        const tr = state.tr.replaceWith(pos, $head.after(), schema.nodes.paragraph.create(null, content))
        tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)))
        dispatch(tr)
      } else {
        // Превращаем в заголовок нужного уровня
        const tr = state.tr.setNodeMarkup(pos, schema.nodes.heading, { level })
        dispatch(tr)
      }
    }
    return true
  }
}

/** Выделение текста внутри блока кода или формулы по Ctrl+A */
const selectAllInTextBlock: Command = (state, dispatch) => {
  const { $from, $to } = state.selection
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    if (node.type === schema.nodes.code_block || node.type === schema.nodes.math_block) {
      const start = $from.start(d)
      const end = $from.end(d)
      if ($from.pos === start && $to.pos === end) {
        return true
      }
      if (dispatch) {
        dispatch(state.tr.setSelection(TextSelection.create(state.doc, start, end)))
      }
      return true
    }
  }
  return false
}

const editKeys = {
  'Mod-a': selectAllInTextBlock,

  // Умный Enter: цепочка команд (первая вернувшая true перехватывает событие)
  'Enter': chainCommands(
    enterInCode,
    newlineInCode,
    tableEnterNav,
    createMathBlockOnEnter,
    createCodeBlockOnEnter,
    mathEnterCommand,
    createTableOnEnter,
    splitListItem(schema.nodes.list_item)
  ),

  // Математика, заголовки, блоки кода и табличный бэкспэйс
  'Backspace': chainCommands(deleteCodePair, mathBackspaceCommand, headingBackspace, tableBackspaceCommand, codeBlockBackspaceCommand),
  'Delete': mathDeleteCommand,
  'Space': mathSpaceCommand,
  '$': mathDollarCommand,
  'Escape': mathEscCommand,
  'ArrowRight': mathArrowRightCommand,
  'ArrowLeft': mathArrowLeftCommand,

  // Списки
  'Tab': chainCommands(indentInCode(), sinkListItem(schema.nodes.list_item)),

  'Shift-Tab': chainCommands(indentInCode(true), liftListItem(schema.nodes.list_item)),
}

export const editorShortcutCommands = {
  sub: toggleMark(schema.marks.sub),
  sup: toggleMark(schema.marks.sup),
  bold: toggleMark(schema.marks.strong),
  italic: toggleMark(schema.marks.em),
  inlineCode: toggleMark(schema.marks.code),
  strike: toggleMark(schema.marks.s),
  highlight: toggleMark(schema.marks.highlight),
  quote: wrapIn(schema.nodes.blockquote),
  heading1: setHeadingLevel(1),
  heading2: setHeadingLevel(2),
  heading3: setHeadingLevel(3),
  heading4: setHeadingLevel(4),
  heading5: setHeadingLevel(5),
  heading6: setHeadingLevel(6),
  undo: chainCommands(undoInputRule, pmUndo, yUndo),
  redo: chainCommands(pmRedo, yRedo),
  redoAlternate: chainCommands(pmRedo, yRedo),

  note: ((state, dispatch) => {
    if (!state.schema.nodes.suggestion_note) return false;
    if (dispatch) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("editor-open-add-note-modal"));
      }
    }
    return true;
  }) as Command,
}

const customKeymap = keymap({
  ...editKeys,
  'Mod-Shift-,': editorShortcutCommands.sub,
  'Mod-Shift-/': editorShortcutCommands.sup,
  'Mod-b': editorShortcutCommands.bold,
  'Mod-i': editorShortcutCommands.italic,
  'Mod-e': editorShortcutCommands.inlineCode,
  'Mod-Shift-x': editorShortcutCommands.strike,
  'Mod-Shift-h': editorShortcutCommands.highlight,
  'Mod-Shift-.': editorShortcutCommands.quote,
  'Mod-1': editorShortcutCommands.heading1,
  'Mod-2': editorShortcutCommands.heading2,
  'Mod-3': editorShortcutCommands.heading3,
  'Mod-4': editorShortcutCommands.heading4,
  'Mod-5': editorShortcutCommands.heading5,
  'Mod-6': editorShortcutCommands.heading6,
  'Mod-z': editorShortcutCommands.undo,
  'Mod-Shift-z': editorShortcutCommands.redo,
  'Mod-y': editorShortcutCommands.redoAlternate,
  'Mod-q': editorShortcutCommands.note,
})
const editKeymap = keymap(editKeys)

// Команда: оборачивание выделенного текста в пару скобок/кавычек (#38)
function wrapSelection(open: string, close: string): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection
    if (from === to) return false // нет выделения — пропустить

    if (dispatch) {
      const selectedText = state.doc.textBetween(from, to)
      const tr = state.tr.replaceWith(from, to, schema.text(open + selectedText + close))
      // Ставим курсор после закрывающей скобки
      tr.setSelection(TextSelection.create(tr.doc, from + 1, from + 1 + selectedText.length))
      dispatch(tr)
    }
    return true
  }
}

const wrappedMath = new PluginKey<number | null>('wrappedMath')
const doubleDollarMs = 400

/** Клавиши для оборачивания выделения (#38) */
export function formatSelection(kind: 'code' | 'math'): Command {
  return (state, dispatch) => {
    const { selection, schema } = state
    if (!(selection instanceof TextSelection) || selection.empty ||
        !selection.$from.sameParent(selection.$to) || selection.$from.parent.type.spec.code ||
        selection.$from.parent.type.name === 'math_inline') return false
    const { from, to } = selection
    let safe = true
    state.doc.nodesBetween(from, to, node => {
      if (node.isInline && (!node.isText || node.marks.some(m => m.type.name.startsWith('suggestion_')))) safe = false
    })
    if (!safe) return false
    const tr = state.tr
    if (kind === 'code') {
      tr.addMark(from, to, schema.marks.code.create())
    } else {
      tr.replaceWith(from, to, schema.nodes.math_inline.create(null, schema.text(state.doc.textBetween(from, to))))
      tr.setMeta(wrappedMath, tr.time)
    }
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, kind === 'math' ? to + 2 : to)).removeStoredMark(schema.marks.code).scrollIntoView())
    return true
  }
}

const promoteWrappedMath: Command = (state, dispatch) => {
  const wrappedAt = wrappedMath.getState(state)
  if (wrappedAt == null || Date.now() - wrappedAt > doubleDollarMs) return false
  const { $head, empty } = state.selection
  const inline = $head.nodeBefore
  if (!empty || inline?.type !== state.schema.nodes.math_inline) return false

  const paragraph = $head.parent
  const container = $head.node(-1)
  const index = $head.index(-1)
  const before = paragraph.cut(0, $head.parentOffset - inline.nodeSize)
  const after = paragraph.cut($head.parentOffset)
  const block = state.schema.nodes.math_block.create(null, inline.content)
  // A list item must still start with a paragraph.
  const keepBefore = before.content.size > 0 || (container.type === state.schema.nodes.list_item && index === 0)
  const nodes = keepBefore ? [before, block] : [block]
  if (after.content.size) nodes.push(after)
  const replacement = Fragment.fromArray(nodes)
  if (!container.canReplace(index, index + 1, replacement)) return false
  if (dispatch) {
    const tr = state.tr.replaceWith($head.before(), $head.after(), replacement)
    const caret = $head.before() + (keepBefore ? before.nodeSize : 0) + block.nodeSize - 1
    dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView())
  }
  return true
}

const wrapMath = chainCommands(promoteWrappedMath, formatSelection('math'))
const handleBracketKey = keydownHandler({
  '(': chainCommands(pairInCode('('), wrapSelection('(', ')')),
  '[': chainCommands(pairInCode('['), wrapSelection('[', ']')),
  '{': chainCommands(pairInCode('{'), wrapSelection('{', '}')),
  '"': chainCommands(pairInCode('"'), wrapSelection('"', '"')),
  "'": chainCommands(pairInCode("'"), wrapSelection("'", "'")),
  '$': wrapMath,
  '`': chainCommands(pairInCode('`'), formatSelection('code')),
  ')': pairInCode(')'),
  ']': pairInCode(']'),
  '}': pairInCode('}'),
})

const bracketKeymap = new Plugin<number | null>({
  key: wrappedMath,
  state: {
    init: () => null,
    apply(tr, previous) {
      // Only a second press at the original caret can promote this formula.
      return tr.getMeta(wrappedMath) ?? (tr.docChanged || tr.selectionSet ? null : previous)
    },
  },
  props: {
    handleKeyDown(view, event) {
      if (event.key === '$' && event.repeat && wrappedMath.getState(view.state) != null) return true
      return handleBracketKey(view, event)
    },
    handleTextInput(view, from, to, text) {
      const { selection } = view.state
      if (text !== '$' || !view.editable || view.composing || from !== selection.from || to !== selection.to) return false
      return wrapMath(view.state, view.dispatch, view)
    },
  },
})

/** Базовые клавиши (Enter, Backspace, Delete, etc.) */
const baseKeys = keymap(baseKeymap)

/** Все клавиатурные плагины в правильном порядке */
export function getKeymapPlugins(useDefaultCommands = true): Plugin[] {
  return [useDefaultCommands ? customKeymap : editKeymap, bracketKeymap, baseKeys, codeInput]
}

export const undoCommand: Command = chainCommands(undoInputRule, pmUndo, yUndo)
export const redoCommand: Command = chainCommands(pmRedo, yRedo)
export const indentListCommand: Command = sinkListItem(schema.nodes.list_item)
export const outdentListCommand: Command = liftListItem(schema.nodes.list_item)
export { setHeadingLevel }

export function isInList(state: EditorState): boolean {
  const { $head } = state.selection
  for (let d = $head.depth; d > 0; d--) {
    const name = $head.node(d).type.name
    if (name === 'list_item' || name === 'bullet_list' || name === 'ordered_list') return true
  }
  return false
}

export function isInTable(state: EditorState): boolean {
  const { $head } = state.selection
  for (let d = $head.depth; d > 0; d--) {
    const name = $head.node(d).type.name
    if (name === 'table' || name === 'table_row' || name === 'table_cell' || name === 'table_header') return true
  }
  return false
}

export function isInCodeBlock(state: EditorState): boolean {
  const { $head } = state.selection
  for (let d = $head.depth; d > 0; d--) {
    const name = $head.node(d).type.name
    if (name === 'code_block') return true
  }
  return false
}

export function isInExitableBlock(state: EditorState): boolean {
  const { $head } = state.selection
  for (let d = $head.depth; d > 0; d--) {
    const name = $head.node(d).type.name
    if (
      name === 'table' ||
      name === 'table_row' ||
      name === 'table_cell' ||
      name === 'table_header' ||
      name === 'code_block' ||
      name === 'math_block' ||
      name === 'math_inline' ||
      name === 'blockquote' ||
      name === 'definition_list' ||
      name === 'footnote' ||
      name === 'callout' ||
      name === 'list_item'
    ) {
      return true
    }
  }
  return false
}

export function getActiveHeadingLevel(state: EditorState): number | null {
  const { $head } = state.selection
  if ($head.parent.type.name === 'heading') {
    return $head.parent.attrs.level
  }
  return null
}

export function getListType(state: EditorState): 'task' | 'bullet' | 'ordered' | null {
  const { $head } = state.selection
  for (let d = $head.depth; d > 0; d--) {
    const node = $head.node(d)
    if (node.type.name === 'list_item') {
      if (node.attrs.checked !== null && node.attrs.checked !== undefined) {
        return 'task'
      }
    }
    if (node.type.name === 'bullet_list') return 'bullet'
    if (node.type.name === 'ordered_list') return 'ordered'
  }
  return null
}

export function isInBlockquote(state: EditorState): boolean {
  const { $head } = state.selection
  for (let d = $head.depth; d > 0; d--) {
    if ($head.node(d).type.name === 'blockquote') return true
  }
  return false
}

export function isMarkActive(state: EditorState, markType: any): boolean {
  if (!markType) return false
  const { from, $from, to, empty } = state.selection
  if (empty) {
    return !!(state.storedMarks ? markType.isInSet(state.storedMarks) : markType.isInSet($from.marks()))
  }
  return state.doc.rangeHasMark(from, to, markType)
}

export function hasActiveInlineMarks(state: EditorState): boolean {
  if (state.storedMarks && state.storedMarks.length > 0) return true
  const { $head, empty } = state.selection
  if (empty && $head.marks().length > 0) return true
  return false
}

export function canExit(state: EditorState): boolean {
  return isInExitableBlock(state) || hasActiveInlineMarks(state)
}

export function isInMath(state: EditorState): boolean {
  if (state.selection instanceof NodeSelection) {
    const name = state.selection.node.type.name
    if (name === 'math_inline' || name === 'math_block') return true
  }
  const { $head } = state.selection
  if ($head.parent.type.name === 'math_inline' || $head.parent.type.name === 'math_block') return true
  for (let d = $head.depth; d > 0; d--) {
    const name = $head.node(d).type.name
    if (name === 'math_block' || name === 'math_inline') return true
  }
  return false
}
