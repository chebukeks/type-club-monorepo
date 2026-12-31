export const options = ['lists', 'styles', 'math', 'emoji', 'notes', 'number', 'callouts', 'scripts', 'paste'] as const
export type Option = typeof options[number]
const prefix = 'editor.autoformat.'

export function enabled(option: Option) {
  try {
    return localStorage.getItem(prefix + option) !== 'false'
  } catch {
    return true
  }
}

export function setOption(option: Option, value: boolean) {
  localStorage.setItem(prefix + option, String(value))
  window.dispatchEvent(new Event('editor-autoformat'))
}

export function observeOptions(update: () => void) {
  const storage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(prefix)) update()
  }
  window.addEventListener('editor-autoformat', update)
  window.addEventListener('storage', storage)
  return () => {
    window.removeEventListener('editor-autoformat', update)
    window.removeEventListener('storage', storage)
  }
}
