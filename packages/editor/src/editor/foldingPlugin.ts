import { Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'

export const foldingPluginKey = new PluginKey('folding')

export function expandHeadingAncestors(view: EditorView, pos: number) {
  const folded = foldingPluginKey.getState(view.state) as Set<number> | undefined
  if (!folded?.size) return
  const ancestors: number[] = []
  view.state.doc.forEach((node, offset) => {
    if (offset > pos || node.type.name !== 'heading') return
    ancestors.length = node.attrs.level
    ancestors[node.attrs.level - 1] = offset
  })
  ancestors.forEach(offset => {
    if (offset < pos && folded.has(offset)) view.dispatch(view.state.tr.setMeta('toggleFold', offset))
  })
}

export const foldingPlugin = new Plugin({
  key: foldingPluginKey,
  state: {
    init() {
      return new Set<number>()
    },
    apply(tr, value) {
      const nextValue = new Set<number>()
      value.forEach(pos => {
        const nextPos = tr.mapping.map(pos)
        if (tr.doc.nodeAt(nextPos)?.type.name === 'heading') {
          nextValue.add(nextPos)
        }
      })

      const togglePos = tr.getMeta('toggleFold')
      if (typeof togglePos === 'number') {
        if (nextValue.has(togglePos)) {
          nextValue.delete(togglePos)
        } else {
          nextValue.add(togglePos)
        }
      }
      return nextValue
    }
  },
  props: {
    decorations(state) {
      const foldedPosList = foldingPluginKey.getState(state) as Set<number>
      const decos: Decoration[] = []

      let currentFoldLevel = 100 

      state.doc.forEach((node, offset) => {
        if (node.type.name === 'heading') {
          const level = node.attrs.level as number
          // Заголовок того же или более высокого уровня завершает
          // секцию свёрнутого заголовка
          if (level <= currentFoldLevel) {
            currentFoldLevel = 100
          }

          // Если мы внутри свёрнутой секции — прячем заголовок,
          // независимо от его собственного состояния сворачивания
          if (currentFoldLevel < 100) {
            decos.push(Decoration.node(offset, offset + node.nodeSize, { class: 'folded-content' }))
          } else if (foldedPosList.has(offset)) {
            decos.push(Decoration.node(offset, offset + node.nodeSize, { class: 'is-folded' }))
            currentFoldLevel = level
          }
        } else {
          if (currentFoldLevel < 100) {
            decos.push(Decoration.node(offset, offset + node.nodeSize, { class: 'folded-content' }))
          }
        }
      })

      return DecorationSet.create(state.doc, decos)
    }
  }
})
