// Loaded via CDP in the benchmark WebView only. Never invoke an actual installer.
(() => {
  const version = '99.8.7'
  const url = 'https://example.com/preview.exe'
  let downloads = 0
  let installs = 0
  Object.defineProperty(window, 'api', {
    configurable: true,
    set(api) {
      Object.defineProperty(window, 'api', { value: {
        ...api,
        checkUpdate: async () => ({
          updateAvailable: true, currentVersion: '0.1.11', latestVersion: version,
          installType: 'installer', downloadUrl: url, fileInfo: { file: version, size: 1024 },
        }),
        onUpdateProgress: () => () => {},
        downloadUpdate: async (target, file) => {
          if (target !== url || file !== version) throw Error('Wrong download')
          downloads++
          return { success: true, filePath: version }
        },
        installUpdate: async (file, type) => {
          if (file !== version || type !== 'installer') throw Error('Wrong install request')
          installs++
          return { success: true }
        },
      } })
    },
  })
  window.testUpdateNotification = async () => {
    async function waitFor(label, find) {
      for (let i = 0; i < 200; i++) {
        const found = find()
        if (found) return found
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      throw Error('Missing ' + label)
    }
    const button = regex => [...document.querySelectorAll('button')].find(b => regex.test(b.innerText.trim()))
    const notice = await waitFor('notification', () => document.querySelector('button[title*="99.8.7"]'))
    notice.click()
    const download = await waitFor('download', () => button(/^(Download & update|Скачать и обновить)$/i))
    download.click()
    const restart = await waitFor('restart', () => button(/^(Restart & update|Перезапустить и обновить)$/i))
    restart.click()
    await waitFor('install request', () => installs === 1)
    if (downloads !== 1) throw Error('Unexpected download count')
    return { downloads, installs }
  }
})()
