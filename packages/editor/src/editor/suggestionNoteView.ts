import { createSuggestionId } from './suggestionId'
import { handleSendKey } from '../sendKey'
import { NodeView, EditorView } from "prosemirror-view";
import { Node as PMNode } from "prosemirror-model";
import { getTranslation, Locale } from "../i18n";

function getCurrentLocale(): Locale {
  if (typeof document === "undefined") return "en";
  const lang = document.documentElement.getAttribute("lang") || document.documentElement.getAttribute("data-lang");
  return lang === "ru" ? "ru" : "en";
}

const MESSAGE_CIRCLE_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M8 12h.01"/><path d="M12 12h.01"/><path d="M16 12h.01"/></svg>`;

type Reply = { id: string; author: string; user: number; text: string }

function replies(node: PMNode): Reply[] {
  try {
    const values = JSON.parse(decodeURIComponent(node.attrs.replies))
    return values.filter((r: Reply) => r && typeof r.id === 'string' && typeof r.author === 'string' && typeof r.text === 'string')
  } catch { return [] }
}

export class SuggestionNoteView implements NodeView {
  dom: HTMLElement;
  bubble: HTMLElement | null = null;
  node: PMNode;
  view?: EditorView;
  getPos?: () => number | undefined;
  hideTimer: number | null = null;

  constructor(node: PMNode, view?: EditorView, getPos?: () => number | undefined, private user = 0, private nickname = "", private owner = false) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement("span");
    this.dom.className = "suggestion-note-badge";
    this.dom.style.setProperty("--sug-color", node.attrs.sugColor || "#f59e0b");
    this.dom.setAttribute("data-note-id", node.attrs.noteId);
    this.dom.innerHTML = MESSAGE_CIRCLE_ICON;

    this.showBubble = this.showBubble.bind(this);
    this.scheduleHide = this.scheduleHide.bind(this);
    this.cancelHide = this.cancelHide.bind(this);

    this.dom.addEventListener("click", this.showBubble)
    this.dom.addEventListener("mouseenter", this.showBubble);
    this.dom.addEventListener("mouseleave", this.scheduleHide);
  }

  createBubble(): HTMLElement {
    const loc = getCurrentLocale();
    const bubble = document.createElement("div");
    bubble.className = "suggestion-note-bubble";

    const thread = document.createElement('div')
    const input = document.createElement('textarea')
    input.rows = 4
    input.title = getTranslation(loc, 'chat.keys')
    input.placeholder = getTranslation(loc, 'suggestion.reply')
    let editing: string | null = null
    const action = (label: Parameters<typeof getTranslation>[1], handler: () => void) => {
      const button = document.createElement('button')
      button.textContent = getTranslation(loc, label)
      button.onpointerdown = event => event.preventDefault()
      button.onclick = handler
      return button
    }
    const save = action('suggestion.reply', () => {
      const text = input.value.trim()
      if (!text || !this.view?.editable) return
      const pos = this.getPos?.()
      if (pos == null) return
      const attrs = { ...this.node.attrs }
      const items = replies(this.node)
      if (editing === 'root') {
        if (Number(attrs.sugAuthorId) !== this.user) return
        attrs.noteText = text
      } else {
        if (editing) {
          const item = items.find(row => row.id === editing && row.user === this.user)
          if (!item) return
          item.text = text
        } else items.push({ id: createSuggestionId(), user: this.user, author: this.nickname || getTranslation(loc, 'suggestion.anonymous'), text })
        attrs.replies = encodeURIComponent(JSON.stringify(items))
      }
      reset()
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, attrs).setMeta('suggestionAction', true))
      thread.scrollTop = thread.scrollHeight
    })
    save.className = 'suggestion-note-save'
    input.oninput = () => { save.disabled = !input.value.trim() }
    const reset = () => {
      save.disabled = true
      editing = null
      input.value = ''
      cancel.hidden = true
      save.textContent = getTranslation(loc, 'suggestion.reply')
    }
    const cancel = action('suggestion.cancelEdit', reset)
    reset()
    this.renderThread = () => {
      thread.replaceChildren()
      const attrs = this.node.attrs
      const root = { id: 'root', author: attrs.sugAuthorName || getTranslation(loc, 'suggestion.advisorDefaultName'), user: Number(attrs.sugAuthorId), text: attrs.noteText }
      for (const row of [root, ...replies(this.node)]) {
        const header = document.createElement('div')
        header.className = 'suggestion-note-header'
        const name = document.createElement('strong')
        name.textContent = row.author
        header.append(name)
        if (this.view?.editable && row.user === this.user) {
          header.append(action('suggestion.editNote', () => {
            editing = row.id
            input.value = row.text
            save.disabled = false
            save.textContent = getTranslation(loc, 'suggestion.saveNote')
            cancel.hidden = false
            input.focus()
          }))
        }
        if (row === root && this.view?.editable && (this.owner || row.user === this.user)) {
          header.append(action('suggestion.deleteNote', () => {
            this.confirmDelete(loc)
          }))
        }
        const body = document.createElement('div')
        body.className = 'suggestion-note-text'
        body.textContent = row.text
        thread.append(header, body)
      }
    }
    this.renderThread()
    bubble.append(thread)
    if (this.view?.editable) {
      const actions = document.createElement('footer')
      actions.append(cancel, save)
      bubble.append(input, actions)
    }
    bubble.addEventListener('mouseenter', this.cancelHide)
    bubble.addEventListener('mouseleave', this.scheduleHide)
    bubble.addEventListener('keydown', event => {
      if (event.key === 'Escape') this.destroyBubble()
      if (event.target === input) handleSendKey(event, () => save.click())
    })
    document.addEventListener('pointerdown', this.outside, true)
    return bubble
  }

  private confirmation?: HTMLDialogElement
  private confirmDelete(loc: Locale) {
    if (this.confirmation) return
    this.cancelHide()
    const dialog = document.createElement('dialog')
    this.confirmation = dialog
    dialog.className = 'tc-delete-note'
    dialog.setAttribute('aria-label', getTranslation(loc, 'suggestion.deleteNote'))
    const header = document.createElement('header')
    const icon = document.createElement('span')
    icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14M9 6V3h6v3m-5 4v7m4-7v7"/></svg>'
    const title = document.createElement('strong')
    title.textContent = getTranslation(loc, replies(this.node).length ? 'suggestion.deleteThread' : 'suggestion.confirmDelete')
    header.append(icon, title)
    const preview = document.createElement('p')
    preview.textContent = this.node.attrs.noteText
    const footer = document.createElement('footer')
    const cancel = document.createElement('button')
    const remove = document.createElement('button')
    cancel.textContent = getTranslation(loc, 'common.cancel')
    remove.textContent = getTranslation(loc, 'common.delete')
    cancel.autofocus = true
    cancel.onclick = () => dialog.close()
    remove.onclick = () => {
      dialog.close()
      if (this.view?.editable && (this.owner || Number(this.node.attrs.sugAuthorId) === this.user)) {
        this.handleDelete()
      }
    }
    dialog.onpointerdown = event => {
      if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect()
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
      } else if (event.target instanceof HTMLButtonElement) event.preventDefault()
    }
    dialog.onclose = () => {
      dialog.remove()
      if (this.confirmation === dialog) this.confirmation = undefined
    }
    footer.append(cancel, remove)
    dialog.append(header, preview, footer)
    document.body.append(dialog)
    dialog.showModal()
  }

  private renderThread?: () => void
  private outside = (event: Event) => {
    if (this.confirmation) return
    if (!this.bubble?.contains(event.target as Node) && !this.dom.contains(event.target as Node)) this.destroyBubble()
  }

  showBubble() {
    this.cancelHide()
    if (!this.bubble) {
      this.bubble = this.createBubble()
      document.body.appendChild(this.bubble)
    }

    this.bubble.style.display = "block";

    const rect = this.dom.getBoundingClientRect();
    const bubbleWidth = this.bubble.offsetWidth || 220;
    const bubbleHeight = this.bubble.offsetHeight || 80;

    let left = rect.left + rect.width / 2 - bubbleWidth / 2;
    let top = rect.top - bubbleHeight - 10;

    if (top < 10) {
      top = rect.bottom + 10;
    }
    if (left + bubbleWidth > window.innerWidth - 12) {
      left = window.innerWidth - bubbleWidth - 12;
    }
    top = Math.max(12, Math.min(top, window.innerHeight - bubbleHeight - 12))
    if (left < 12) left = 12;

    this.bubble.style.left = `${left}px`;
    this.bubble.style.top = `${top}px`;
  }

  scheduleHide() {
    this.cancelHide();
    this.hideTimer = window.setTimeout(() => {
      if (!this.confirmation && this.bubble && !this.bubble.contains(document.activeElement) && !this.bubble.querySelector("textarea")?.value) {
        this.bubble.style.display = "none";
      }
    }, 200);
  }

  cancelHide() {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  handleDelete() {
    if (this.view && this.getPos) {
      const pos = this.getPos();
      if (typeof pos === "number") {
        const tr = this.view.state.tr.delete(pos, pos + this.node.nodeSize);
        tr.setMeta("suggestionAction", true);
        this.view.dispatch(tr);
      }
    }
    this.destroyBubble();
  }

  destroyBubble() {
    this.confirmation?.remove()
    this.confirmation = undefined
    document.removeEventListener('pointerdown', this.outside, true)
    this.renderThread = undefined
    this.cancelHide();
    if (this.bubble) {
      this.bubble.removeEventListener("mouseenter", this.cancelHide);
      this.bubble.removeEventListener("mouseleave", this.scheduleHide);
      if (this.bubble.parentNode) {
        this.bubble.parentNode.removeChild(this.bubble);
      }
      this.bubble = null;
    }
  }

  update(node: PMNode) {
    if (node.type !== this.node.type || node.attrs.noteId !== this.node.attrs.noteId) return false;
    if (this.confirmation && (node.attrs.noteText !== this.node.attrs.noteText || node.attrs.replies !== this.node.attrs.replies)) {
      this.confirmation.close()
    }
    this.node = node;
    this.dom.style.setProperty("--sug-color", node.attrs.sugColor || "#f59e0b");
    this.renderThread?.()
    if (this.bubble?.style.display === 'block') this.showBubble()
    return true;
  }

  destroy() {
    this.dom.removeEventListener("click", this.showBubble)
    this.dom.removeEventListener("mouseenter", this.showBubble);
    this.dom.removeEventListener("mouseleave", this.scheduleHide);
    this.destroyBubble();
  }

  stopEvent() {
    return true;
  }

  ignoreMutation() {
    return true;
  }
}
