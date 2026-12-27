/**
 * collabSync.ts — Yjs XmlFragment ↔ Markdown conversion for the collab-server.
 *
 * IMPORTANT: all ProseMirror work here must stay on a SINGLE prosemirror-model
 * instance. In the collab-server's Node/tsx runtime, prosemirror-model can be
 * loaded twice (ESM `dist/index.js` via imports + CJS `dist/index.cjs` via
 * `require` from y-prosemirror / prosemirror-tables). Passing nodes across
 * instances trips prosemirror's "multiple versions" guard.
 *
 * To avoid that we NEVER call the JSON-based `Node.fromJSON(schema, …)` /
 * `prosemirrorJSONToYXmlFragment` (those cross instances). Instead:
 *   - seed:    parseMarkdown() -> prosemirrorToYXmlFragment(doc, fragment)
 *              (doc-based; only reads the PM doc, builds Y types)
 *   - extract: yXmlFragmentToProsemirrorJSON() -> schema.nodeFromJSON()
 *              (bound to the schema's OWN module Node) -> serializeMarkdown()
 */
import { prosemirrorToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "y-prosemirror"
import { Transform } from "prosemirror-transform"
import { applySuggestionDecision } from "./suggestionUtils"
import type * as Y from "yjs"
import { schema } from "./schema"
import { parseMarkdown, serializeMarkdown } from "./markdownConfig"
import { visitTasks } from "./taskIdentity"

/** Populate an (expected empty) Y.XmlFragment from a markdown string. */
export function seedYFragmentFromMarkdown(markdown: string, fragment: Y.XmlFragment): void {
  const doc = parseMarkdown(markdown)
  prosemirrorToYXmlFragment(doc, fragment)
}

/** Convert a Y.XmlFragment (attached to a Y.Doc) into a markdown string. */
export function yFragmentToMarkdown(fragment: Y.XmlFragment): string {
  const json = yXmlFragmentToProsemirrorJSON(fragment)
  const doc = schema.nodeFromJSON(json)
  return serializeMarkdown(doc)
}

/** Update one task in-place, preserving the rest of the live CRDT. */
export function setTaskState(fragment: Y.XmlFragment, taskId: string, checked: boolean): boolean {
  const doc = schema.nodeFromJSON(yXmlFragmentToProsemirrorJSON(fragment))
  const taskIds: string[] = []
  visitTasks(doc, (_node, _pos, id) => taskIds.push(id))
  const target = taskIds.indexOf(taskId)
  if (target === -1) return false

  let index = 0
  const update = (parent: Y.XmlFragment): boolean => {
    for (const child of parent.toArray()) {
      if (!("nodeName" in child)) continue
      const task = child as Y.XmlElement<{ checked: boolean }>
      if (task.nodeName === 'list_item' && typeof task.getAttribute('checked') === 'boolean' && index++ === target) {
        if (task.getAttribute('checked') !== checked) task.setAttribute('checked', checked)
        return true
      }
      if (update(child)) return true
    }
    return false
  }
  return update(fragment)
}

// Accept text only. The caller never supplies a document, marks, or a Yjs update.
export function suggestText(fragment: Y.XmlFragment, input: {
  target_text: string; replacement_text: string; comment?: string | null
  authorId: number; authorName: string
}, odId: string): boolean {
  const { target_text: target, replacement_text: replacement, comment } = input
  if ((!target && !replacement) || /[<>\r\n\0]/.test(replacement) || /[<>"]/.test(input.authorName)) return false
  const doc = schema.nodeFromJSON(yXmlFragmentToProsemirrorJSON(fragment))
  let from = -1
  doc.descendants((node, pos, parent) => {
    if (!target && node.isTextblock && node.type.allowsMarkType(schema.marks.suggestion_insert)) {
      from = pos + 1 + node.content.size
    }
    if (!target || from >= 0 || !node.isText || !parent?.type.allowsMarkType(schema.marks.suggestion_delete)
        || node.marks.some(m => m.type.name.startsWith("suggestion_") || m.type.name === "code")) return
    const index = node.text!.indexOf(target)
    if (index >= 0) from = pos + index
  })
  if (from < 0) return false
  const attrs = { sugAuthorId: input.authorId, sugAuthorName: input.authorName, sugCreatedAt: new Date().toISOString() }
  const tr = new Transform(doc)
  const end = from + target.length
  if (target) tr.addMark(from, end, schema.marks.suggestion_delete.create({ ...attrs, odId }))
  if (replacement) tr.insert(end, schema.text(replacement, [schema.marks.suggestion_insert.create({ ...attrs, odId })]))
  if (comment) tr.insert(end + replacement.length, schema.nodes.suggestion_note.create({ ...attrs, noteId: odId, noteText: comment }))
  // Refuse changes that would leave edits behind after rejection in persisted Markdown.
  const markdown = serializeMarkdown(tr.doc)
  const original = serializeMarkdown(doc)
  if (!markdown || applySuggestionDecision(markdown, odId, "reject") !== original ||
      applySuggestionDecision(serializeMarkdown(parseMarkdown(markdown)), odId, "reject") !== original) return false
  prosemirrorToYXmlFragment(tr.doc, fragment)
  return true
}
