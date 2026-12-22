import type { TranslationKey } from './i18n'
import './actionDialog.css'

type Translate = (key: TranslationKey) => string

// Use the browser's top layer for focus trapping, including over an open review dialog.
function showDialog(t: Translate, message: string, action?: string): Promise<boolean> {
  const dialog = document.createElement('dialog')
  dialog.className = 'tc-action-dialog'
  dialog.setAttribute('aria-label', message)
  const text = document.createElement('p')
  text.textContent = message
  const actions = document.createElement('div')
  dialog.append(text, actions)

  function button(label: string, onClick: () => void) {
    const control = document.createElement('button')
    control.type = 'button'
    control.textContent = label
    control.onpointerdown = event => event.preventDefault()
    control.onclick = onClick
    actions.append(control)
  }
  return new Promise(resolve => {
    const finish = (accepted: boolean) => {
      window.removeEventListener('popstate', cancel)
      dialog.close()
      dialog.remove()
      resolve(accepted)
    }
    const cancel = () => finish(false)
    if (action) button(t('common.cancel'), cancel)
    button(action || t('common.ok'), () => finish(true))
    dialog.oncancel = cancel
    dialog.onclick = event => { if (event.target === dialog) cancel() }
    dialog.onkeydown = event => event.stopPropagation()
    window.addEventListener('popstate', cancel)
    document.body.append(dialog)
    dialog.showModal()
  })
}

export function askConfirmation(t: Translate, message: string, action = t('auth.confirm')) {
  return showDialog(t, message, action)
}

export function showNotice(t: Translate, message: string) {
  void showDialog(t, message)
}
