import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tab } from '../../types'
import { acceptsTab, listenForTabs, outsideTabBar, sendTab } from '../tabTransfer'

const tab: Tab = {
  id: 'tab', filePath: 'notes.md', fileName: 'notes.md',
  isModified: true, diskContent: 'before', content: 'after', scrollTop: 140,
}

test('the tab strip tolerates small misses on all four sides', () => {
  const rect = { left: 20, right: 820, top: 40, bottom: 76 }
  for (const [x, y] of [[400, 40], [-4, 50], [844, 60], [20, 16], [25, 100]]) {
    assert.equal(outsideTabBar(rect, x, y), false)
  }
  for (const [x, y] of [[-5, 50], [845, 60], [20, 15], [25, 101]]) {
    assert.equal(outsideTabBar(rect, x, y), true)
  }
})

test('duplicate documents cannot overwrite edits, separate drafts are allowed', () => {
  assert.equal(acceptsTab([tab], { ...tab, content: 'different' }), false)
  assert.equal(acceptsTab([tab], { ...tab, filePath: 'Notes.md' }, true), false)
  const draft = { ...tab, id: 'draft', filePath: '__draft__' }
  assert.equal(acceptsTab([draft], draft), true)
})

test('a late receiver gets the complete tab once and can reject a second transfer', async () => {
  const label = crypto.randomUUID()
  const received: Tab[] = []
  const pending = sendTab(label, tab)
  const stop = listenForTabs(label, incoming => {
    if (!acceptsTab(received, incoming)) return false
    received.push(incoming)
    return true
  })
  try {
    assert.equal(await pending, true)
    assert.equal(await sendTab(label, tab), false)
    assert.deepEqual(received, [tab])
  } finally {
    stop()
  }
})
