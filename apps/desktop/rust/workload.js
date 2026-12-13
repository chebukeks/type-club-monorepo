// Executed in the test window only. Return timings and counts, never document text.
async ({ root, count, total, spring, large }) => {
  const tabs = () => [...document.querySelectorAll('.workspace-tab')]
  const editor = () => document.querySelector('.ProseMirror[contenteditable=true]')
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
  const files = entries => entries.reduce((n, e) => n + (e.isDirectory ? files(e.children) : 1), 0)
  for (let i = 0; root && i < 6; i++) {
    const start = performance.now()
    const tree = await window.api.readDir(root)
    const elapsed = performance.now() - start
    if (files(tree) !== total) throw Error('Incomplete file tree')
    if (i) result.scan.push(elapsed)
  }
  result.rows = document.querySelectorAll('[data-sidebar-file]').length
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
    return performance.now() - start
  }
  for (let i = 0; i < 6; i++) {
    for (const [key, name] of [['large', large], ['spring', spring]]) {
      const duration = await activate(name)
      if (i) result[key].push(duration)
      await wait(300)
    }
  }
  const imageTab = tabs().find(el => el.textContent.trim() === 'latex inline.md')
  if (!root && imageTab) {
    window.benchStep('Image')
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
  return result
}
