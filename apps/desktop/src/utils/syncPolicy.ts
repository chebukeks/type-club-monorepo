export const limits = ['battery', 'mobile', 'roaming', 'metered'] as const
export type Limit = typeof limits[number]
export type Conditions = Record<Limit, boolean | null>
export const unknown: Conditions = { battery: null, mobile: null, roaming: null, metered: null }
export function restricted(state: Conditions, rules: readonly Limit[]) {
  return rules.filter(key => state[key] !== false)
}
export function selectedLimits() {
  return limits.filter(key => localStorage.getItem('sync-limit-' + key) === '1')
}
let last = unknown
export function policyBlocked() {
  return restricted(last, selectedLimits()).length !== 0
}
export async function inspectConditions() {
  const before = policyBlocked()
  last = await window.api.syncConditions?.().catch(() => unknown) ?? unknown
  if (before !== policyBlocked()) window.dispatchEvent(new Event('file-sync-changed'))
  return last
}

let jobs = 0
let once = false
let quitting = false
export function beginTransfer() {
  jobs++
  return () => {
    jobs--
    if (!jobs && once) {
      once = false
      window.api.confirmClose()
    }
  }
}
export function trayEvents() {
  const restore = () => { once = false }
  const exit = () => { quitting = true; window.api.closeWindow() }
  window.addEventListener('tray-restored', restore)
  window.addEventListener('tray-exit', exit)
  return () => {
    window.removeEventListener('tray-restored', restore)
    window.removeEventListener('tray-exit', exit)
  }
}
export async function closeAfterSync(prompt: string, open: string, quit: string) {
  const exit = quitting
  quitting = false
  if (!exit && window.api.syncTray && import.meta.env.VITE_FILE_SYNC === 'true') {
    const always = localStorage.getItem('sync-tray') === '1'
    if (always || (jobs > 0 && window.confirm(prompt))) {
      try {
        await window.api.syncTray(open, quit)
        if (always) return
        if (jobs) { once = true; return }
      } catch { return }
    }
  }
  window.api.confirmClose()
}
