import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { parseMarkdown, serializeMarkdown } from '../editor/markdownConfig'
import { getKeymapPlugins, universalExitCommand } from '../editor/keymap'
import { indentInCode, insertCodeSymbol } from '../editor/codeEditing'
import { insertImageNode } from '../editor/imageInsert'
import { Doc } from 'yjs'
import { seedYFragmentFromMarkdown, setTaskState, yFragmentToMarkdown } from '../editor/collabSync'
import { visitTasks } from '../editor/taskIdentity'
import { pastePlugin } from '../editor/pastePlugin'
import { tableEditPlugin } from '../editor/tableEditPlugin'

const tableMarkdown = '| A | B |\n| --- | --- |\n| first | second |'
const url = 'https://example.com/article'

function editor(markdown: string, text?: string): EditorView {
  const doc = parseMarkdown(markdown)
  let pos = TextSelection.atStart(doc).from
  doc.descendants((node, offset) => {
    if (node.isText && node.text === text) pos = offset
  })
  const view = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, pos) }),
    editable: true,
    composing: false,
    focus() {},
    endOfTextblock() { return false },
    dispatch(tr: Transaction) {
      view.state = view.state.apply(tr)
    },
  }
  return view as unknown as EditorView
}

it('places the caret in a new paragraph after leaving a list or code block', () => {
  for (const markdown of ['- item', '1. item', '- [ ] item', '```js\ncode\n```']) {
    const view = editor(markdown)
    assert.ok(universalExitCommand(view.state, view.dispatch))
    view.dispatch(view.state.tr.insertText('next'))
    assert.equal(view.state.doc.lastChild!.type.name, 'paragraph')
    assert.equal(view.state.doc.lastChild!.textContent, 'next')
    assert.equal(view.state.selection.$head.parent, view.state.doc.lastChild)
  }
})

describe('Code block input', () => {
  it('inserts explicit pairs before text, wraps selections and inserts punctuation literally', () => {
    const view = editor('```js\nabc\n```')
    const insert = (key: string) => assert.ok(insertCodeSymbol(key)(view.state, view.dispatch))
    insert('{}')
    assert.equal(view.state.selection.from, 2)
    insert('=>')
    insert(';')
    assert.equal(view.state.doc.textContent, '{=>;}abc')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 6, 9)))
    for (const pair of ['[]', '()', '""']) insert(pair)
    assert.equal(view.state.doc.textContent, '{=>;}[("abc")]')
    assert.equal(view.state.doc.textBetween(view.state.selection.from, view.state.selection.to), 'abc')
    assert.equal(insertCodeSymbol(';')(editor('text').state), false)
  })

  it('uses the language indentation for both toolbar directions', () => {
    const view = editor('```python\npass\n```')
    assert.ok(indentInCode()(view.state, view.dispatch))
    assert.equal(view.state.doc.textContent, '    pass')
    assert.ok(indentInCode(true)(view.state, view.dispatch))
    assert.equal(view.state.doc.textContent, 'pass')
  })
  function input(view: EditorView, event: ReturnType<typeof beforeInput>) {
    return getKeymapPlugins().some(plugin =>
      plugin.props.handleDOMEvents?.beforeinput?.call(plugin, view, event as InputEvent))
  }

  it('handles virtual keyboard line breaks once without splitting the code block', () => {
    for (const event of [beforeInput('insertParagraph'), beforeInput('insertLineBreak'), beforeInput('insertText', '\n')]) {
      const view = editor('```txt\nabc\n```')
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)))
      assert.equal(input(view, event), true)
      assert.equal(event.defaultPrevented, true)
      assert.equal(view.state.doc.childCount, 1)
      assert.equal(view.state.doc.firstChild!.textContent, 'a\nbc')
      assert.equal(view.state.selection.from, 3)
    }
  })

  it('replaces an empty code block with a paragraph on mobile and desktop Backspace', () => {
    for (const mobile of [true, false]) {
      const view = editor('```js\n```')
      const deletion = beforeInput('deleteContentBackward')
      assert.ok(mobile ? input(view, deletion) : key(view, 'Backspace'))
      assert.equal(deletion.defaultPrevented, mobile)
      assert.equal(view.state.doc.childCount, 1)
      assert.equal(view.state.selection.$head.parent.type.name, 'paragraph')
      assert.equal(view.state.doc.textContent, '')
    }
  })

  it('leaves normal typing, composition and non-code line breaks to the browser', () => {
    const view = editor('```txt\na\n```')
    assert.equal(input(view, beforeInput('deleteContentBackward')), false)
    assert.equal(input(view, beforeInput('insertText', 'b')), false)
    assert.equal(input(view, { ...beforeInput('insertParagraph'), isComposing: true }), false)
    assert.equal(input(view, { ...beforeInput('insertLineBreak'), cancelable: false }), false)
    assert.equal(input(editor('text'), beforeInput('insertParagraph')), false)
    assert.equal(view.state.doc.textContent, 'a')
  })

  function key(view: EditorView, character: string, shiftKey = false) {
    return getKeymapPlugins().some((keymap) =>
      keymap.props.handleKeyDown?.call(keymap, view, { key: character, shiftKey } as KeyboardEvent),
    )
  }

  it('keeps repeated Enter presses inside the block and preserves blank lines in Markdown', () => {
    const view = editor('```txt\ncode\n```')
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)))
    const keymap = getKeymapPlugins()[0]
    for (let i = 0; i < 3; i++) {
      assert.equal(keymap.props.handleKeyDown!.call(keymap, view, { key: 'Enter' } as KeyboardEvent), true)
    }
    assert.equal(view.state.doc.childCount, 1)
    assert.equal(view.state.selection.$head.parent.type.name, 'code_block')
    assert.equal(view.state.doc.firstChild!.textContent, 'code\n\n\n')
    assert.ok(parseMarkdown(serializeMarkdown(view.state.doc)).eq(view.state.doc))
  })

  it('indents Python after a colon and uses tabs for Go', () => {
    const python = editor('```python\nif ready:\n```')
    python.dispatch(python.state.tr.setSelection(TextSelection.atEnd(python.state.doc)))
    assert.equal(key(python, 'Enter'), true)
    assert.equal(python.state.doc.firstChild!.textContent, 'if ready:\n    ')
    assert.equal(key(python, 'Tab', true), true)
    assert.equal(python.state.doc.firstChild!.textContent, 'if ready:\n')

    const go = editor('```go\n```')
    assert.equal(key(go, 'Tab'), true)
    assert.equal(go.state.doc.firstChild!.textContent, '\t')
  })

  it('opens a pair, creates an indented line within it and removes an empty pair', () => {
    const view = editor('```js\n```')
    assert.equal(key(view, '{'), true)
    assert.equal(key(view, 'Enter'), true)
    assert.equal(view.state.doc.firstChild!.textContent, '{\n  \n}')
    assert.equal(key(view, '('), true)
    assert.equal(key(view, 'Backspace'), true)
    assert.equal(view.state.doc.firstChild!.textContent, '{\n  \n}')

    const end = editor('```js\nx\n```')
    end.dispatch(end.state.tr.setSelection(TextSelection.atEnd(end.state.doc)))
    assert.equal(key(end, 'Backspace'), false)
  })

  it('uses a longer fence when the code contains a Markdown fence', () => {
    const doc = parseMarkdown('````md\n```\nExample\n```\n````')
    assert.ok(parseMarkdown(serializeMarkdown(doc)).eq(doc))
  })
})

describe('Math block input', () => {
  function selectedFormula(markdown: string) {
    const plugins = getKeymapPlugins()
    const doc = parseMarkdown(markdown)
    let from = -1
    doc.descendants((node, pos) => {
      if (node.text?.includes('x+y')) from = pos + node.text.indexOf('x+y')
    })
    const view = editor(markdown)
    view.state = EditorState.create({ doc, plugins, selection: TextSelection.create(doc, from, from + 3) })
    const press = () => plugins.some(plugin =>
      plugin.props.handleKeyDown?.call(plugin, view, { key: '$', shiftKey: true } as KeyboardEvent))
    return { view, press }
  }

  it('promotes only the newly wrapped formula and keeps both sides of the paragraph', () => {
    const { view, press } = selectedFormula('**before** x+y *after*')
    assert.ok(press())
    assert.equal(view.state.selection.$head.nodeBefore?.type.name, 'math_inline')
    assert.ok(press())
    const { doc, selection } = view.state
    assert.equal(doc.childCount, 3)
    assert.equal(doc.child(0).textContent, 'before ')
    assert.equal(doc.child(0).firstChild?.marks[0].type.name, 'strong')
    assert.equal(doc.child(1).type.name, 'math_block')
    assert.equal(doc.child(1).textContent.trim(), 'x+y')
    assert.equal(doc.child(2).textContent, ' after')
    assert.equal(doc.child(2).lastChild?.marks[0].type.name, 'em')
    assert.equal(selection.$head.parent, doc.child(1))
    doc.check()
  })

  it('does not leave empty paragraphs at the edges', () => {
    for (const source of ['x+y', 'x+y after', 'before x+y']) {
      const { view, press } = selectedFormula(source)
      assert.ok(press() && press())
      view.state.doc.forEach(node => assert.ok(node.content.size))
      assert.equal(view.state.selection.$head.parent.type.name, 'math_block')
    }
  })

  it('handles two text inputs from a virtual keyboard within a list item', () => {
    const { view } = selectedFormula('- x+y')
    const typeDollar = () => {
      const { from, to } = view.state.selection
      return view.state.plugins.some(plugin =>
        plugin.props.handleTextInput?.call(plugin, view, from, to, '$', () => view.state.tr.insertText('$')))
    }
    assert.ok(typeDollar() && typeDollar())
    view.state.doc.check()
    assert.equal(view.state.selection.$head.parent.type.name, 'math_block')
    assert.equal(view.state.selection.$head.node(-1).type.name, 'list_item')
  })

  it('leaves inline math alone after a pause or a cursor move', t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 })
    const { view, press } = selectedFormula('x+y')
    assert.ok(press())
    t.mock.timers.tick(1000)
    assert.equal(press(), false)
    assert.equal(view.state.selection.$head.nodeBefore?.type.name, 'math_inline')
    const other = selectedFormula('x+y')
    assert.ok(other.press())
    const { doc, selection } = other.view.state
    other.view.dispatch(other.view.state.tr.setSelection(TextSelection.create(doc, 1)))
    other.view.dispatch(other.view.state.tr.setSelection(selection))
    assert.equal(other.press(), false)
  })

  it('creates an empty block with the caret inside and keeps it empty after saving', () => {
    const view = editor('$$')
    const keymap = getKeymapPlugins()[0]
    assert.equal(keymap.props.handleKeyDown!.call(keymap, view, { key: 'Enter' } as KeyboardEvent), true)
    assert.equal(view.state.selection.$head.parent.type.name, 'math_block')
    assert.equal(view.state.selection.$head.parent.textContent, '')
    assert.ok(parseMarkdown(serializeMarkdown(view.state.doc)).eq(view.state.doc))
  })

  it('selects only the formula on Control+A or Command+A', () => {
    const formula = 'x^2 + y^2'
    const view = editor(`Before\n\n$$${formula}$$\n\nAfter`, formula)
    const keymap = getKeymapPlugins()[0]
    const { $head } = view.state.selection
    const event = { key: 'a', ctrlKey: true } as KeyboardEvent
    assert.equal(keymap.props.handleKeyDown!.call(keymap, view, event), true)
    assert.equal(view.state.selection.from, $head.start())
    assert.equal(view.state.selection.to, $head.end())
    assert.equal(view.state.doc.textBetween(view.state.selection.from, view.state.selection.to), formula)
  })
})

describe('Image insertion', () => {
  it('leaves the caption empty unless alt text is supplied', () => {
    const src = 'https://example.com/image.jpg'
    const view = editor('')
    insertImageNode(view, src)
    assert.equal(view.state.doc.firstChild!.attrs.alt, null)
    assert.ok(serializeMarkdown(view.state.doc).startsWith(`![](${src})`))

    insertImageNode(view, src, 'A view of the mountains')
    assert.equal(view.state.doc.child(1).attrs.alt, 'A view of the mountains')
  })
})

function beforeInput(inputType: string, data: string | null = null) {
  return {
    inputType, data, cancelable: true, isComposing: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true },
  }
}

it('keeps the publisher identity and note thread when opening a published file in collaboration', () => {
  const replies = encodeURIComponent(JSON.stringify([{id: 'r', user: 2, author: 'user', text: 'reply'}]))
  const markdown = 'Before<span class="suggestion-note" data-sug-author-id="7" data-sug-author-name="publisher" ' +
    'data-note-id="n" data-note-text="draft" data-replies="' + replies + '"></span> after'
  const doc = new Doc()
  try {
    const fragment = doc.getXmlFragment('content')
    seedYFragmentFromMarkdown(markdown, fragment)
    const note = parseMarkdown(yFragmentToMarkdown(fragment)).firstChild!.child(1)
    assert.equal(note.attrs.sugAuthorId, 7)
    assert.equal(note.attrs.sugAuthorName, 'publisher')
    assert.equal(note.attrs.noteText, 'draft')
    assert.equal(note.attrs.replies, replies)
  } finally {
    doc.destroy()
  }
})

it('saves an individual shared task in the CRDT without replacing other blocks', () => {
  const markdown = 'Introduction\n\n- [ ] Same\n  - [ ] Nested\n- [ ] Same\n\nConclusion'
  const doc = new Doc()
  try {
    const fragment = doc.getXmlFragment('content')
    seedYFragmentFromMarkdown(markdown, fragment)
    const textNode = fragment.get(0)
    const ids: string[] = []
    visitTasks(parseMarkdown(markdown), (_node, _pos, id) => ids.push(id))

    assert.equal(setTaskState(fragment, ids[2], true), true)
    assert.equal(setTaskState(fragment, ids[1], true), true)
    assert.equal(setTaskState(fragment, '0:0:0', true), false)
    assert.equal(fragment.get(0), textNode)
    const expected = 'Introduction\n\n- [ ] Same\n  - [x] Nested\n- [x] Same\n\nConclusion'
    assert.equal(yFragmentToMarkdown(fragment), serializeMarkdown(parseMarkdown(expected)))
  } finally {
    doc.destroy()
  }
})

describe('Table input', () => {
  const plugin = tableEditPlugin()
  const handle = plugin.props.handleDOMEvents!.beforeinput!.bind(plugin)

  it('moves a keyboard Enter to the next row, then appends a row and enters its first cell', () => {
    const view = editor(tableMarkdown, 'A')
    const paragraph = beforeInput('insertParagraph')
    assert.equal(handle(view, paragraph as InputEvent), true)
    assert.equal(paragraph.defaultPrevented, true)
    assert.equal(view.state.selection.$head.parent.textContent, 'first')

    const lineBreak = beforeInput('insertLineBreak')
    assert.equal(handle(view, lineBreak as InputEvent), true)
    assert.equal(lineBreak.defaultPrevented, true)
    const table = view.state.doc.firstChild!
    assert.equal(table.childCount, 3)
    assert.equal(table.child(1).firstChild!.childCount, 1)
    assert.equal(view.state.selection.$head.node(2), table.lastChild)
    assert.equal(view.state.selection.$head.node(3), table.lastChild!.firstChild)

    const newline = beforeInput('insertText', '\n')
    assert.equal(handle(view, newline as InputEvent), true)
    assert.equal(newline.defaultPrevented, true)
    assert.equal(view.state.doc.firstChild!.childCount, 4)
  })

  it('leaves paragraph Enter and IME composition to the normal input handlers', () => {
    const paragraph = beforeInput('insertParagraph')
    assert.equal(handle(editor('Text'), paragraph as InputEvent), false)
    assert.equal(paragraph.defaultPrevented, false)
    const composing = { ...beforeInput('insertParagraph'), isComposing: true }
    assert.equal(handle(editor(tableMarkdown, 'first'), composing as InputEvent), false)
  })
})

describe('Keyboard clipboard input', () => {
  const plugin = pastePlugin()
  const handle = plugin.props.handleDOMEvents!.beforeinput!.bind(plugin)

  it('pastes a heading fragment as a link and preserves selected link text', () => {
    const anchor = '#глава-1'
    for (const label of ['', 'text']) {
      const view = editor(label)
      if (label) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 5)))
      assert.equal(handle(view, beforeInput('insertFromPaste', anchor) as InputEvent), true)
      assert.equal(view.state.doc.textContent, label || anchor)
      assert.equal(view.state.doc.firstChild!.firstChild!.marks[0].attrs.href, anchor)
    }
    assert.equal(handle(editor(''), beforeInput('insertText', '# Heading') as InputEvent), false)
  })

  it('linkifies an entire URL committed as text and embeds video on an empty line', () => {
    const view = editor('')
    const event = beforeInput('insertText', url)
    assert.equal(handle(view, event as InputEvent), true)
    assert.equal(event.defaultPrevented, true)
    assert.equal(view.state.doc.firstChild!.firstChild!.marks[0].attrs.href, url)

    const video = editor('')
    const videoUrl = 'https://youtu.be/abcdefghijk'
    assert.equal(handle(video, beforeInput('insertReplacementText', videoUrl) as InputEvent), true)
    assert.equal(video.state.doc.firstChild!.type.name, 'image')
    assert.equal(video.state.doc.firstChild!.attrs.src, videoUrl)
  })

  it('keeps regular suggestions and composition unchanged, and treats URLs in code as text', () => {
    const view = editor('Text')
    assert.equal(handle(view, beforeInput('insertReplacementText', 'word') as InputEvent), false)
    assert.equal(handle(view, { ...beforeInput('insertText', url), isComposing: true } as InputEvent), false)

    const code = editor('```txt\n```')
    assert.equal(handle(code, beforeInput('insertText', url) as InputEvent), true)
    assert.equal(code.state.doc.firstChild!.textContent, url)
    assert.equal(code.state.doc.firstChild!.firstChild!.marks.length, 0)
  })

  it('pastes display and inline TeX without consuming backslashes', () => {
    const view = editor('')
    const formula = String.raw`\boxed{\sum_{\substack{i>0\\j>0}}\frac{1}{i!\,j!}}`
    const text = '\\[\n' + formula + '\n\\]\n\nSize \\(n\\times n\\).'
    assert.equal(handle(view, beforeInput('insertText', text) as InputEvent), true)
    assert.equal(view.state.doc.firstChild!.type.name, 'math_block')
    assert.equal(view.state.doc.firstChild!.textContent.trim(), formula)
    const inline = view.state.doc.lastChild!.child(1)
    assert.equal(inline.type.name, 'math_inline')
    assert.equal(inline.textContent, 'n\\times n')
  })

  it('keeps TeX examples literal inside Markdown code', () => {
    const view = editor('')
    const text = '`\\(a\\)`\n\n\\(b\\)'
    assert.equal(handle(view, beforeInput('insertText', text) as InputEvent), true)
    assert.equal(view.state.doc.firstChild!.textContent, '\\(a\\)')
    assert.equal(view.state.doc.lastChild!.firstChild!.type.name, 'math_inline')
  })

  it('uses smart Markdown paste for a table committed as one keyboard input', () => {
    const view = editor('')
    assert.equal(handle(view, beforeInput('insertText', tableMarkdown) as InputEvent), true)
    assert.equal(view.state.doc.firstChild!.type.name, 'table')
    assert.equal(view.state.doc.firstChild!.childCount, 2)
  })

  it('uses the reported text range when only the DOM change reports a URL', () => {
    const view = editor('Label')
    assert.equal(plugin.props.handleTextInput!.call(plugin, view, 1, 6, url, () => view.state.tr), true)
    assert.equal(view.state.doc.textContent, 'Label')
    assert.equal(view.state.doc.firstChild!.firstChild!.marks[0].attrs.href, url)
  })
})
