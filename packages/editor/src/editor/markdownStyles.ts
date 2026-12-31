export const markdownStyles = `
.md-callout {
  --tone: #438ce5;
  --callout-ink: color-mix(in srgb, var(--tone) 24%, var(--editor-text, currentColor));
  margin: 1em 0;
  padding: .7em 1em;
  border-inline-start: 4px solid var(--tone);
  border-radius: 6px;
  background: color-mix(in srgb, var(--tone) 10%, transparent);
}
.md-callout:is([data-kind=TIP],[data-kind=SUCCESS]) { --tone: #169870 }
.md-callout:is([data-kind=IMPORTANT],[data-kind=EXAMPLE]) { --tone: #9770e5 }
.md-callout:is([data-kind=WARNING],[data-kind=QUESTION]) { --tone: #d59221 }
.md-callout:is([data-kind=CAUTION],[data-kind=DANGER],[data-kind=BUG]) { --tone: #e35157 }
.md-callout[data-kind=QUOTE] { --tone: #8593a6 }
.md-callout-title {
  color: var(--callout-ink);
  font-weight: 650;
  display: flex;
  align-items: flex-start;
  gap: .5em;
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.md-icon {
  display: inline-block;
  flex: none;
  --icon-size: 1.333em;
  width: var(--icon-size);
  height: var(--icon-size);
  vertical-align: middle;
}
.md-callout-title > .md-icon { margin-top: calc((1lh - var(--icon-size)) / 2) }
.md-callout > .md-block-header { align-items: flex-start; color: var(--callout-ink) }
.md-callout > .md-block-header button {
  display: inline-grid;
  place-items: center;
  height: 1lh;
  min-width: 1.5em;
  padding: 0;
  border-radius: .3em;
}
.md-callout .md-icon-chevron, .md-callout .md-icon-more { --icon-size: 1.15em }
.md-fold[aria-expanded="true"] > .md-icon-chevron,
details[open] > summary.md-callout-title > .md-icon-chevron { transform: rotate(90deg) }
summary.md-callout-title::-webkit-details-marker { display: none }
summary.md-callout-title, .md-callout[data-fold="+"] .md-callout-title,
.md-callout[data-fold="-"] .md-callout-title { cursor: pointer }
.md-callout p:last-child, .md-note p:last-child { margin-bottom: 0 }
.md-callout.md-collapsed > div { display: none }
.md-ref, .md-note > a, .md-note .md-block-header button { cursor: pointer; color: var(--editor-link, #548dec) }
.md-ref, .md-note { scroll-margin-block: 4em }
.md-note { display: flex; gap: .75em; margin: .4em 0; font-size: .92em; align-items: baseline }
.md-note > div { flex: 1; min-width: 0 }
.md-block-header { display: flex; gap: .35em; align-items: center; user-select: none }
.md-block-header button { background: transparent; border: 0; font: inherit; color: inherit; cursor: pointer; padding: .08em .35em; border-radius: 6px; transition: background-color .12s; font-weight: 600 }
.md-block-header button:hover { background: var(--bg-hover) }
.md-ref { border-radius: 4px }
.md-ref:hover, .md-note .md-block-header button:hover { background: color-mix(in srgb, currentColor 11%, transparent) }
.md-ref:focus-visible, .md-block-header button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }
.ProseMirror dt, body > dl dt, .md-callout dt { font-weight: 650; margin-top: .75em }
.ProseMirror dd, body > dl dd, .md-callout dd { margin-inline-start: 1.5em }
dl dd > p { margin: .15em 0 }
.md-dialog, .md-choices {
  z-index: 10010;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  font: 14px/1.5 Inter, system-ui, sans-serif;
  box-shadow: 0 8px 32px rgb(0 0 0 / .2);
}
.md-dialog { width: min(460px, 92vw); margin: auto; padding: 1.25rem; max-height: 85dvh }
.md-dialog::backdrop { background: rgb(0 0 0 / .35) }
.md-dialog form, .md-dialog label { display: grid; gap: .6rem; min-width: 0 }
.md-dialog h3 { font-weight: 650; font-size: 1rem }
.md-dialog footer { display: flex; gap: .5em; justify-content: flex-end }
.md-dialog :is(input, select, textarea), .md-choices input {
  background: var(--bg-input); border: 1px solid var(--border-strong); border-radius: 6px;
  width: 100%; padding: 8px; color: inherit; outline-color: var(--accent);
}
.md-dialog textarea { font: 14px/1.55 monospace; max-height: 52dvh }
.md-dialog [role=alert] { color: var(--text-danger) }
.md-dialog button, .md-choices button { font: inherit; color: inherit; border: 0; background: transparent; cursor: pointer; padding: 7px 12px; border-radius: 6px }
.md-note-results { display: grid; max-height: 32dvh; overflow: auto; gap: 2px }
.md-note-results button { display: flex; align-items: baseline; gap: .75em; text-align: left; min-width: 0 }
.md-note-results strong { max-width: 35%; overflow-wrap: anywhere; color: var(--text-primary) }
.md-note-results span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere }
.md-note-results button:hover { background: var(--bg-hover) }
.md-note-results button[aria-pressed=true] { background: color-mix(in srgb, var(--accent) 16%, transparent) }
.md-dialog footer button:last-child { background: var(--accent); color: white }
.md-choices { overscroll-behavior: contain; position: fixed; width: min(360px, 94vw); display: flex; flex-direction: column; overflow: hidden; padding: 5px }
.md-choices [role=listbox] { position: relative; overflow-y: auto; overscroll-behavior: contain }
.md-choices input { flex: none; margin-bottom: 4px }
.md-choices footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; font-size: 11px; color: var(--text-secondary); padding: 8px 6px 3px; border-top: 1px solid var(--border-default); margin-top: 4px }
.md-choices kbd { line-height: 1.5; font-family: inherit; font-size: 11px; background: var(--bg-base); color: var(--text-secondary); border: 1px solid var(--border-default); padding: 1px 5px; border-radius: 5px }
.md-choices button kbd { float: right; margin-left: .5em }
.md-choices button { display: block; width: 100%; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.md-choices button:hover, .md-choices [aria-selected=true] { background: var(--bg-hover) }
.md-choices [aria-selected=true] { box-shadow: inset 3px 0 var(--accent) }
@media print {
  .md-icon-chevron { display: none }
  .md-block-header button[aria-label], .md-choices, .md-dialog { display: none }
  .md-callout.md-collapsed > div { display: block }
  .md-callout, .md-note { break-inside: avoid }
}
`
