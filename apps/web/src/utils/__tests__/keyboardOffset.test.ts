import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keyboardOffset, trackEditorViewport } from '../keyboardOffset'

test('panning only affects the lower edge and never gives a negative inset', () => {
  for (const offsetTop of [0, 60, 120.5, 380]) {
    assert.equal(keyboardOffset(800, { height: 420, offsetTop }), 380 - offsetTop)
  }
  assert.equal(keyboardOffset(800, { height: 420, offsetTop: -20 }), 380)
  assert.equal(keyboardOffset(800, { height: 420, offsetTop: 400 }), 0)
})

test('blur resets the toolbar immediately despite a retained selection and stale viewport events', t => {
  const viewport = Object.assign(new EventTarget(), { height: 420, offsetTop: 0 })
  const styles = new Map<string, string>()
  class Frame extends EventTarget {
    clientHeight = 800
    isContentEditable = true
    contains() { return true }
    style = { setProperty: (key: string, value: string) => styles.set(key, value) }
  }
  const frame = new Frame()
  let next: FrameRequestCallback | undefined
  const globals = {
    window: Object.assign(new EventTarget(), { visualViewport: viewport, matchMedia: () => ({ matches: true }) }),
    document: { activeElement: frame, getSelection: () => ({ isCollapsed: false }) },
    HTMLElement: Frame,
    requestAnimationFrame: (cb: FrameRequestCallback) => { next = cb; return 1 },
    cancelAnimationFrame: () => { next = undefined },
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else Reflect.deleteProperty(globalThis, name)
    })
  }

  const cleanup = trackEditorViewport(frame as unknown as HTMLElement)
  assert.ok(cleanup)
  const bottom = () => styles.get('--editor-bottom')
  assert.equal(bottom(), '380px')
  frame.dispatchEvent(new Event('focusout'))
  assert.equal(bottom(), '0px')
  viewport.offsetTop = 320
  viewport.dispatchEvent(new Event('scroll'))
  viewport.dispatchEvent(new Event('resize'))
  assert.equal(bottom(), '0px')
  assert.equal(styles.has('--editor-top'), false)

  viewport.offsetTop = 0
  viewport.height = 800
  frame.dispatchEvent(new Event('focusin'))
  viewport.height = 410
  next?.(performance.now())
  assert.equal(bottom(), '390px')
  cleanup()
  assert.equal(next, undefined)
})
