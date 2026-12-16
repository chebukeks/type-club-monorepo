import { Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { Node as PMNode } from 'prosemirror-model'
import { spellcheckService } from './spellcheckService'

export const spellcheckPluginKey = new PluginKey('spellcheck')

function getSpellcheckDecorations(doc: PMNode, uncachedWords?: Set<string>): DecorationSet {
  if (!spellcheckService.getEnabled()) {
    return DecorationSet.empty
  }

  const decorations: Decoration[] = []
  const statuses = new Map<string, boolean | undefined>()
  const wordRegex = /[\p{L}\p{N}'_-]+/gu

  doc.descendants((node, pos) => {
    if (
      node.type.name === 'code_block' ||
      node.type.name === 'math_block' ||
      node.type.name === 'math_inline' ||
      node.type.name === 'image'
    ) {
      return false
    }

    if (node.isText && node.text) {
      const text = node.text
      let match: RegExpExecArray | null

      wordRegex.lastIndex = 0

      while ((match = wordRegex.exec(text)) !== null) {
        const rawWord = match[0]
        const clean = rawWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/u, '')
        if (!clean || clean.length <= 1) continue

        if (!statuses.has(clean)) statuses.set(clean, spellcheckService.isWordMisspelledCached(clean))
        const cachedStatus = statuses.get(clean)
        if (cachedStatus === true) {
          const wordStartInMatch = rawWord.indexOf(clean)
          const start = pos + match.index + (wordStartInMatch >= 0 ? wordStartInMatch : 0)
          const end = start + clean.length

          decorations.push(
            Decoration.inline(start, end, {
              class: 'spelling-error',
              'data-misspelled-word': clean,
            })
          )
        } else if (cachedStatus === undefined) {
          uncachedWords?.add(clean)
        }
      }
    }
  })

  return DecorationSet.create(doc, decorations)
}

export const spellcheckPlugin = new Plugin({
  key: spellcheckPluginKey,
  state: {
    init(_, instance) {
      if (spellcheckService.getProvider()?.initialDelayMs) return DecorationSet.empty
      return getSpellcheckDecorations(instance.doc)
    },
    apply(tr, oldDecorations, _oldState, newState) {
      const refresh = tr.getMeta('spellcheckRefresh')
      if (refresh instanceof DecorationSet) return refresh
      if (refresh) {
        return getSpellcheckDecorations(newState.doc)
      }
      return oldDecorations.map(tr.mapping, newState.doc)
    },
  },
  props: {
    decorations(state) {
      return this.getState(state)
    },
  },
  view(editorView) {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    let revision = 0

    const scheduleCheck = (delay: number) => {
      const request = ++revision
      if (debounceTimer) clearTimeout(debounceTimer)
      if (!spellcheckService.getProvider() || !spellcheckService.getEnabled()) return
      debounceTimer = setTimeout(async () => {
        const doc = editorView.state.doc
        const uncachedWords = new Set<string>()
        const cached = getSpellcheckDecorations(doc, uncachedWords)
        if (uncachedWords.size) await spellcheckService.checkWords([...uncachedWords])
        if (request === revision && !editorView.isDestroyed && editorView.state.doc === doc) {
          // A warm dictionary already produced the final decorations in one pass.
          editorView.dispatch(editorView.state.tr.setMeta('spellcheckRefresh', uncachedWords.size ? true : cached))
        }
      }, delay)
    }

    const unsubscribe = spellcheckService.subscribe(() => {
      if (!editorView.isDestroyed) {
        editorView.dispatch(editorView.state.tr.setMeta('spellcheckRefresh', true))
        scheduleCheck(40)
      }
    })

    scheduleCheck(spellcheckService.getProvider()?.initialDelayMs ?? 40)

    return {
      update(view, prevState) {
        if (!view.state.doc.eq(prevState.doc)) {
          scheduleCheck(350)
        }
      },
      destroy() {
        revision++
        if (debounceTimer) clearTimeout(debounceTimer)
        unsubscribe()
      },
    }
  },
})
