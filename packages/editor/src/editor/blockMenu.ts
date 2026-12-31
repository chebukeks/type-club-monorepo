import { getTranslation, type TranslationKey } from '../i18n'

export type BlockAction = { key: TranslationKey, run: () => void, destructive?: boolean }

export function openBlockMenu(event: MouseEvent, actions: BlockAction[], restoreFocus: () => void) {
  event.preventDefault()
  event.stopPropagation()
  const menu = document.createElement('div')
  menu.className = 'code-block-menu'
  menu.setAttribute('role', 'menu')
  menu.oncontextmenu = e => e.preventDefault()
  const locale = document.documentElement.lang.startsWith('ru') ? 'ru' : 'en'
  const close = () => {
    menu.remove()
    document.removeEventListener('pointerdown', dismiss, true)
    document.removeEventListener('keydown', onKeyDown, true)
    document.removeEventListener('scroll', dismiss, true)
    window.removeEventListener('blur', close)
    window.removeEventListener('resize', close)
  }
  const dismiss = (e: Event) => {
    if (!menu.contains(e.target as Node)) close()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Tab') { close(); return }
    if (!['Escape', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      close()
      restoreFocus()
      return
    }
    const items = Array.from(menu.querySelectorAll('button'))
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
      : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next].focus()
  }
  for (const { key, run, destructive } of actions) {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.classList.toggle('destructive', !!destructive)
    button.textContent = getTranslation(locale, key)
    button.onpointerdown = e => e.preventDefault()
    button.onclick = () => { close(); run() }
    menu.append(button)
  }
  document.body.append(menu)
  const viewport = window.visualViewport
  const left = (viewport?.offsetLeft ?? 0) + 6
  const top = (viewport?.offsetTop ?? 0) + 6
  const width = (viewport?.width ?? window.innerWidth) - 12
  const height = (viewport?.height ?? window.innerHeight) - 12
  menu.style.maxWidth = width + 'px'
  menu.style.maxHeight = height + 'px'
  const anchor = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const atButton = event.type === 'click' || (!event.clientX && !event.clientY)
  const x = atButton ? anchor.left : event.clientX
  const y = atButton ? anchor.bottom : event.clientY
  menu.style.left = Math.max(left, Math.min(x, left + width - menu.offsetWidth)) + 'px'
  menu.style.top = Math.max(top, Math.min(y, top + height - menu.offsetHeight)) + 'px'
  menu.querySelector('button')?.focus({ preventScroll: true })
  document.addEventListener('pointerdown', dismiss, true)
  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('scroll', dismiss, true)
  window.addEventListener('blur', close)
  window.addEventListener('resize', close)
  return close
}
