import type { Tab } from '../types'

export function outsideTabBar(rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>, x: number, y: number) {
  const margin = 24
  return x < rect.left - margin || x > rect.right + margin ||
    y < rect.top - margin || y > rect.bottom + margin
}

export function acceptsTab(tabs: Tab[], incoming: Tab, windows = false) {
  const key = (path: string) => windows ? path.replace(/\\/g, '/').toLowerCase() : path
  const path = key(incoming.filePath)
  return incoming.filePath === '__draft__' || !tabs.some(tab =>
    key(tab.filePath) === path ||
    (incoming.articleId != null && incoming.articleId === tab.articleId) ||
    (incoming.projectId != null && incoming.projectId === tab.projectId))
}

type Message = { id: string } & (
  | { kind: 'probe' | 'ready' }
  | { kind: 'tab', tab: Tab }
  | { kind: 'result', accepted: boolean }
)

export function listenForTabs(label: string, receive: (tab: Tab) => boolean) {
  const channel = new BroadcastChannel('type-club-tabs-' + label)
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    const { id } = data
    if (data.kind === 'probe') channel.postMessage({ id, kind: 'ready' })
    if (data.kind === 'tab') channel.postMessage({ id, kind: 'result', accepted: receive(data.tab) })
  }
  return () => channel.close()
}

// A newly created window may still be loading. Retry only the handshake,
// never the document. The sender retains its tab until the receiver commits.
export function sendTab(label: string, tab: Tab): Promise<boolean> {
  return new Promise(resolve => {
    const channel = new BroadcastChannel('type-club-tabs-' + label)
    const id = crypto.randomUUID()
    let sent = false
    const probe = () => channel.postMessage({ id, kind: 'probe' })
    const retry = setInterval(probe, 100)
    const timeout = setTimeout(() => finish(false), 15000)
    function finish(ok: boolean) {
      clearTimeout(timeout)
      clearInterval(retry)
      channel.close()
      resolve(ok)
    }
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.id !== id) return
      if (data.kind === 'ready' && !sent) {
        sent = true
        clearInterval(retry)
        channel.postMessage({ id, kind: 'tab', tab })
      } else if (data.kind === 'result' && sent) finish(data.accepted)
    }
    probe()
  })
}
