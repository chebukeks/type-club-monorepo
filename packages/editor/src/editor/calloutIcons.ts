// Paths share a 24-unit grid in the editor, HTML and print output.
export const callouts = {
  NOTE: 'M6 3h12a2 2 0 0 1 2 2v10l-6 6H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M14 21v-5a1 1 0 0 1 1-1h5 M8 8h8 M8 12h4',
  TIP: 'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9Z M10 21h4 M12 17v-6 M10 9l2 2 2-2',
  IMPORTANT: 'M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-6 4V5a2 2 0 0 1 2-2Z M12 7v4 M12 14h.01',
  WARNING: 'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z M12 9v5 M12 17.5h.01',
  CAUTION: 'M12 2c3 2 6 3 9 4v5c0 5-4 9-9 11-5-2-9-6-9-11V6c3-1 6-2 9-4Z M12 8v4 M12 15.5h.01',
  INFO: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z M11 11h1v5h1 M12 7.5h.01',
  SUCCESS: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z M7.5 12l3 3 6-6',
  QUESTION: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z M9 9a3 3 0 1 1 4.5 2.6C12 12.5 12 13 12 14 M12 17h.01',
  DANGER: 'M8 2h8l6 6v8l-6 6H8l-6-6V8Z M12 7v6 M12 17h.01',
  BUG: 'M6 11a6 6 0 1 1 12 0v5a6 6 0 0 1-12 0Z M6 11h12 M12 11v10 M8 6 6 3 M16 6l2-3 M6 10 3 7 M6 14H2 M6 18l-3 2 M18 10l3-3 M18 14h4 M18 18l3 2',
  EXAMPLE: 'M8 3h8 M10 3v7L4 19a1.4 1.4 0 0 0 1.2 2h13.6a1.4 1.4 0 0 0 1.2-2l-6-9V3 M7 15h10',
  QUOTE: 'M3 5h7v8c0 4-2 6-6 7v-3c2-1 3-2 3-4H3Z M14 5h7v8c0 4-2 6-6 7v-3c2-1 3-2 3-4h-4Z',
}
export type CalloutKind = keyof typeof callouts

const controls = {
  chevron: 'M9 6l6 6-6 6',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
}

export function calloutIcon(kind: CalloutKind | keyof typeof controls) {
  const control = kind === 'chevron' || kind === 'more'
  const path = control ? controls[kind] : callouts[kind]
  const d = typeof path === 'string' ? path : callouts.NOTE
  return '<svg class="md-icon md-icon-' + (control ? kind : 'kind') +
    '" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="' + (kind === 'more' ? '3.5' : '2') +
    '" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>'
}
