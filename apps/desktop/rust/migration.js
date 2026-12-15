// Only injected into an ephemeral benchmark profile. Simulate the installer's
// opt-in flag and observe the real native import before React reads settings.
(() => {
  localStorage.removeItem('preview-settings')
  window.__TYPECLUB_MIGRATE__ = true
  let imports = 0
  let imported = 0
  let earlyRead = false
  let ready = false
  Object.defineProperty(window, 'api', {
    configurable: true,
    set(api) {
      Object.defineProperty(window, 'api', { value: {
        ...api,
        importElectronProfile: async includeHistory => {
          if (!includeHistory) throw Error('Missing history request')
          imports++
          await api.importElectronProfile(includeHistory)
          const prefs = JSON.parse(localStorage.getItem('preview-settings'))
          imported = Object.keys(prefs).length
        },
        storeGetAll: async () => {
          if (!localStorage.getItem('electron-profile-imported')) earlyRead = true
          const result = await api.storeGetAll()
          ready = true
          return result
        },
      } })
    },
  })
  window.testMigration = async () => {
    for (let i = 0; i < 200 && !ready; i++) await new Promise(resolve => setTimeout(resolve, 50))
    if (!ready || earlyRead || imports !== 1 || imported === 0) throw Error('First launch migration failed')
    return { imports, imported, earlyRead }
  }
})()
