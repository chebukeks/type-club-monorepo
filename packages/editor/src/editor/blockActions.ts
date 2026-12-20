import { wrapInList } from 'prosemirror-schema-list'
import type { Command } from 'prosemirror-state'
import { editorShortcutCommands } from './keymap'
import { schema } from './schema'

export function createEmptyTable(rows: number, columns: number) {
  const { table, table_row, table_header, table_cell, paragraph } = schema.nodes
  return table.createChecked(null, Array.from({ length: rows }, (_, row) => {
    const cell = row === 0 ? table_header : table_cell
    return table_row.createChecked(null, Array.from({ length: columns }, () =>
      cell.createChecked(null, paragraph.create())
    ))
  }))
}

const bulletList = wrapInList(schema.nodes.bullet_list)

export const wrapInTaskList: Command = (state, dispatch) => {
  if (!dispatch) return bulletList(state)
  const { $from, $to } = state.selection
  const range = $from.blockRange($to)
  if (!range) return false
  return bulletList(state, tr => {
    // Only mark items in the new list, leaving parent and child lists intact.
    const { from, to } = tr.selection
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type !== schema.nodes.list_item || tr.doc.resolve(pos).depth !== range.depth + 1) return
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: false })
      return false
    })
    dispatch(tr)
  })
}

export const listAndQuoteActions = [
  { label: 'toolbar.bulletList', command: bulletList },
  { label: 'toolbar.orderedList', command: wrapInList(schema.nodes.ordered_list) },
  { label: 'toolbar.taskList', command: wrapInTaskList },
  { label: 'toolbar.quote', command: editorShortcutCommands.quote },
] as const
