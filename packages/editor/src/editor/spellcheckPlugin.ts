import { changedRange, type BlockRange } from './changedRange'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { Node as PMNode } from 'prosemirror-model'
import { spellcheckService } from './spellcheckService'

export const spellcheckPluginKey = new PluginKey('spellcheck')

// Track the unchecked range independently for each editor state. Keep the
// public plugin state a DecorationSet for existing spellcheck integrations.
const pending = new WeakMap<EditorState, BlockRange>()

function getSpellcheckDecorations(
  doc: PMNode, uncachedWords?: Set<string>, range?: BlockRange, previous = DecorationSet.empty,
): DecorationSet {
  if (!spellcheckService.getEnabled()) {
    return DecorationSet.empty
  }

  const decorations: Decoration[] = []
  const statuses = new Map<string, boolean | undefined>()
  const wordRegex = /[\p{L}\p{N}'_-]+/gu

  const { from, to } = range ?? { from: 0, to: doc.content.size }
  doc.nodesBetween(from, to, (node, pos) => {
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

  if (!range) return DecorationSet.create(doc, decorations)
  return previous.remove(previous.find(from, to)).add(doc, decorations)
}

export const spellcheckPlugin = new Plugin<DecorationSet>({
  key: spellcheckPluginKey,
  state: {
    init(_, instance) {
      pending.set(instance, { from: 0, to: instance.doc.content.size })
      if (spellcheckService.getProvider()?.initialDelayMs) return DecorationSet.empty
      return getSpellcheckDecorations(instance.doc)
    },
    apply(tr, oldDecorations, _oldState, newState) {
      const refresh = tr.getMeta('spellcheckRefresh')
      if (refresh instanceof DecorationSet) {
        if (tr.getMeta('spellcheckRetry')) pending.set(newState, { from: 0, to: newState.doc.content.size })
        return refresh
      }
      if (refresh) {
        pending.set(newState, { from: 0, to: newState.doc.content.size })
        return getSpellcheckDecorations(newState.doc)
      }
      const dirty = pending.get(_oldState)
      if (tr.docChanged) pending.set(newState, changedRange(tr, dirty))
      else if (dirty) pending.set(newState, dirty)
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
        const state = editorView.state
        const range = pending.get(state)
        const previous = spellcheckPlugin.getState(state)
        const missing = new Set<string>()
        let result = getSpellcheckDecorations(state.doc, missing, range, previous)
        if (missing.size) {
          await spellcheckService.checkWords([...missing])
          if (request !== revision || editorView.isDestroyed || editorView.state.doc !== state.doc) return
          missing.clear()
          result = getSpellcheckDecorations(state.doc, missing, range, previous)
        }
        const tr = editorView.state.tr.setMeta('spellcheckRefresh', result)
        if (missing.size) tr.setMeta('spellcheckRetry', true)
        editorView.dispatch(tr)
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
