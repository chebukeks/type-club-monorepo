const codes = ['paused', 'busy', 'waiting', 'modified', 'reviewNeeded', 'synced', 'failed', 'unavailable', 'offline']

export function report(events: unknown[], connected: number, paused: boolean) {
  const recent = events.flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const { code, time } = item as Record<string, unknown>
    return typeof code === 'string' && codes.includes(code) && typeof time === 'number' && Number.isSafeInteger(time)
      ? [{ code, time }] : []
  }).slice(-50)
  return { schema: 1, connected, paused, recent }
}

export function localEvents(account: number) {
  try {
    const rows = JSON.parse(localStorage.getItem('sync-events-' + account) || '[]')
    return Array.isArray(rows) ? rows : []
  } catch { return [] }
}

export function recordEvent(account: number, code: string) {
  try {
    const rows = [...localEvents(account), { time: Date.now(), code }]
    localStorage.setItem('sync-events-' + account, JSON.stringify(report(rows, 0, false).recent))
  } catch { /* An optional diagnostic must not block durable writes. */ }
}
