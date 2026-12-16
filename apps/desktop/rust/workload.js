// Executed in the test window only. Return timings and counts, never document text.
async ({ root, count, total, spring, large, mode }) => {
  const tabs = () => [...document.querySelectorAll('.workspace-tab')]
  const editable = '.ProseMirror[contenteditable=true]'
  const editor = () => document.querySelector(editable + ':not([inert] *)')
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const paint = async () => { await frame(); await frame() }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (test, label) => {
    const deadline = performance.now() + 30000
    while (!test()) {
      if (performance.now() > deadline) throw Error(label + ': tabs=' + tabs().length)
      await frame()
    }
  }
  const ready = () => editor()?.textContent.length > 1000
  window.benchStep('Opened ' + tabs().length)
  await until(() => tabs().length === count && ready(), 'opening files')
  await paint()
  await wait(1500)
  const result = { tabs: tabs().length, scan: [], spring: [], large: [], typing: [] }
  if (mode === 'quickclose' || mode === 'quickclose-raw') {
    const raw = mode === 'quickclose-raw'
    const textarea = () => document.querySelector('textarea.resize-none')
    if (raw) {
      ;[...document.querySelectorAll('button')].find(b => b.innerText === 'Raw').click()
      await until(() => textarea()?.value.length > 1000, 'raw editor')
      await paint()
    }
    const view = raw ? textarea() : editor()
    view.focus()
    if (raw) view.setSelectionRange(0, 0)
    else getSelection().collapse(view.querySelector('p').firstChild, 0)
    if (!document.execCommand('insertText', false, 'pendingedit')) throw Error('Input rejected')
    await wait(10)
    const close = () => tabs()[0].dispatchEvent(new MouseEvent('mousedown', { button: 1, bubbles: true }))
    const dialog = () => document.querySelector('[role=dialog][aria-modal=true]')
    close()
    await until(() => dialog() || !tabs().length, 'close confirmation')
    if (!dialog()) throw Error('Tab closed before confirming pending input')
    dialog().querySelector('button').click()
    await until(() => !dialog(), 'cancel')
    const text = raw ? textarea()?.value : editor()?.textContent
    if (!text?.includes('pendingedit')) throw Error('Cancel lost the edit')
    close()
    await until(dialog, 'confirm again')
    ;[...dialog().querySelectorAll('button')].at(-1).click()
    await until(() => !tabs().length, 'save and close')
    return { confirmed: true, cancelled: true, saved: true }
  }
  if (mode === 'burst') {
    const api = window.api
    const counters = { readDir: 0, readFile: 0, watchWorkspace: 0 }
    let pending = 0
    for (const key of Object.keys(counters)) {
      const call = api[key]
      api[key] = async (...args) => {
        counters[key]++
        pending++
        try { return await call(...args) } finally { pending-- }
      }
    }
    const rows = () => [...document.querySelectorAll('[data-sidebar-file] button[title]')]
    const path = b => b.closest('[data-sidebar-file]').dataset.sidebarFile
    const sample = rows().find(b => path(b).endsWith(spring))
    if (!sample) throw Error('Sample directory not visible')
    const prefix = path(sample).slice(0, -spring.length)
    const targets = rows().map(path).filter(p => p.startsWith(prefix) && !p.endsWith(spring)).slice(0, 12)
    if (targets.length < 8) throw Error('Not enough visible samples')
    const openLatency = [], closeLatency = []
    const openings = []
    window.benchStep('start')
    const start = performance.now()
    for (const [index, target] of targets.entries()) {
      const clicked = performance.now()
      rows().find(b => path(b) === target).click()
      openings.push(until(() => tabs().length >= index + 2, 'tab appeared')
        .then(() => openLatency.push(Math.round(performance.now() - clicked))))
      await wait(55)
    }
    await Promise.all(openings)
    await until(() => tabs().length === targets.length + 1 && !pending, 'burst open')
    await paint()
    const opened = performance.now()
    const openCounts = { ...counters }
    window.benchStep('opened')
    while (tabs().length > 1) {
      const before = tabs().length
      const clicked = performance.now()
      tabs().at(-1).dispatchEvent(new MouseEvent('mousedown', { button: 1, bubbles: true }))
      await until(() => tabs().length < before, 'middle click')
      closeLatency.push(Math.round(performance.now() - clicked))
      await wait(55)
    }
    await until(() => !pending, 'drain')
    await paint()
    window.benchStep('closed')
    return { opened: targets.length, openLatency, closeLatency, openMs: Math.round(opened - start),
      closeMs: Math.round(performance.now() - opened), openCounts, counters }
  }
  const files = entries => entries.reduce((n, e) => n + (e.isDirectory ? files(e.children) : 1), 0)
  for (let i = 0; root && i < 6; i++) {
    const start = performance.now()
    const tree = await window.api.readDir(root)
    const elapsed = performance.now() - start
    if (files(tree) !== total) throw Error('Incomplete file tree')
    if (i) result.scan.push(elapsed)
  }
  result.rows = document.querySelectorAll('[data-sidebar-file]').length
  if (mode === 'expanded') {
    window.benchStep('Checking sidebar')
    const panel = document.querySelector('[data-sidebar-root]')
    const rows = () => [...panel.querySelectorAll('[data-sidebar-file]')]
    const initialHeight = panel.scrollHeight
    if (initialHeight < 40000 || result.rows > 200) throw Error('Tree not windowed')
    const first = panel.querySelector('[data-sidebar-folder]')
    first.click()
    await until(() => panel.scrollHeight < initialHeight - 1000, 'collapse')
    first.click()
    await until(() => panel.scrollHeight >= initialHeight - 2, 'expand')
    async function scrollCheck() {
      const seen = new Set()
      for (const fraction of [0, .5, 1]) {
        panel.scrollTop = fraction * panel.scrollHeight
        await paint()
        const bounds = panel.getBoundingClientRect()
        const visible = () => rows().find(row => {
          const box = row.getBoundingClientRect()
          return box.top >= bounds.top && box.bottom <= bounds.bottom
        })
        await until(visible, 'scroll')
        seen.add(visible().dataset.sidebarFile)
        if (rows().length > 200) throw Error('Too many mounted rows')
      }
      if (seen.size !== 3) throw Error('Repeated viewport after scroll')
      panel.scrollTop = 0
      await paint()
    }
    await scrollCheck()
    const input = document.querySelector('.workspace-sidebar input[type=text]')
    const search = text => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    search('.md')
    await until(() => !panel.querySelector('[data-sidebar-folder]'), 'search')
    await scrollCheck()
    search(spring)
    await until(() => rows().length === 1 && rows()[0].dataset.sidebarFile.endsWith(spring), 'match')
    search('')
    await until(() => panel.querySelector('[data-sidebar-folder]'), 'clear search')
    result.sidebarChecked = true
  }
  if (count === 1) return {tabs: tabs().length, rows: result.rows, scan: result.scan}
  window.benchStep('Switching')
  async function activate(name) {
    const tab = tabs().find(el => el.textContent.trim() === name)
    if (!tab) throw Error('Missing test tab')
    const previous = editor()
    const start = performance.now()
    tab.click()
    await until(() => editor() !== previous && ready(), 'switching tabs')
    await paint()
    const editors = [...document.querySelectorAll(editable)]
    const inactive = document.querySelector('[data-local-editor=inactive]')
    if (editors.length !== 2 || editors.filter(node => !node.closest('[inert]')).length !== 1 ||
        !inactive?.inert || getComputedStyle(inactive).contentVisibility !== 'hidden' ||
        !tab.hasAttribute('aria-current')) throw Error('Wrong active editor')
    return performance.now() - start
  }
  const scroller = editor().closest('.overflow-auto')
  scroller.scrollTop = 850
  await wait(300)
  const offset = scroller.scrollTop
  if (offset < 500) throw Error('Expected scrollable document')
  const initialEditor = editor()
  if (mode === 'soak') {
    for (let i = 0; i <= 100; i++) {
      if (i % 20 === 0) {
        await wait(1000)
        await new Promise(resolve => {
          window.resumeBenchmark = resolve
          window.benchStep('Cycle ' + i)
        })
        delete window.resumeBenchmark
      }
      if (i === 100) break
      await activate(large)
      await activate(spring)
      if (i % 2 === 1) {
        tabs().find(el => el.textContent.trim() === large).querySelector('button').click()
        await until(() => tabs().length === count - 1, 'close tab')
        const row = [...document.querySelectorAll('[data-sidebar-file]')]
          .find(el => el.dataset.sidebarFile.endsWith(large))
        row.querySelector('button').click()
        await until(() => tabs().length === count && ready(), 'reopen tab')
        await paint()
        await activate(spring)
      }
    }
    return { tabs: tabs().length, cycles: 100 }
  }
  for (let i = 0; i < 6; i++) {
    for (const [key, name] of [['large', large], ['spring', spring]]) {
      const duration = await activate(name)
      if (i) result[key].push(duration)
      await wait(300)
    }
  }
  if (editor() !== initialEditor) throw Error('Previous editor was recreated')
  if (Math.abs(scroller.scrollTop - offset) > 2) {
    throw Error('Scroll position lost on return: ' + offset + ' -> ' + scroller.scrollTop)
  }
  scroller.scrollTop = 0
  await wait(300)
  const imageTab = tabs().find(el => el.textContent.trim() === 'latex inline.md')
  if (!root && imageTab) {
    window.benchStep('Image')
    // Visiting a third file must evict the earlier text tab.
    await activate(large)
    result.image = []
    for (let i = 0; i < 4; i++) {
      const previous = editor()
      const start = performance.now()
      imageTab.click()
      await until(() => editor() !== previous && editor()?.querySelector('img')?.naturalWidth > 0, 'loading image')
      await paint()
      if (i) result.image.push(performance.now() - start)
      await wait(300)
      await activate(spring)
      if (editor() === initialEditor) throw Error('More than two editors retained')
      await wait(300)
    }
  }
  window.benchStep('Typing')
  const view = editor()
  view.focus()
  const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    if (node.parentElement.closest('p') && node.length > 20 && node.parentElement.isContentEditable) break
  }
  if (!node) throw Error('No editable paragraph')
  getSelection().collapse(node, 5)
  await wait(500)
  for (let i = 0; i < 21; i++) {
    const length = view.textContent.length
    const start = performance.now()
    if (!document.execCommand('insertText', false, 'x')) throw Error('Input rejected')
    await paint()
    const elapsed = performance.now() - start
    if (view.textContent.length !== length + 1) throw Error('Edit not applied')
    if (i) result.typing.push(elapsed)
    await wait(80)
  }
  await wait(2500)
  window.benchStep('Checking edits and undo')
  const before = view.textContent
  const otherText = document.querySelector('[data-local-editor=inactive] .ProseMirror')?.textContent
  if (!document.execCommand('insertText', false, 'q')) throw Error('Probe edit rejected')
  await paint()
  const after = view.textContent
  if (after.length !== before.length + 1) throw Error('Missing probe edit')
  await activate(large)
  if (root && editor().textContent !== otherText) throw Error('Edit affected the wrong tab')
  await activate(spring)
  if (editor() !== view || editor().textContent !== after) throw Error('Lost pending edit')
  view.focus()
  view.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true,
  }))
  await paint()
  if (view.textContent !== before) throw Error('Undo failed after tab switch')
  result.tabStateChecked = true
  await wait(2500)
  return result
}
