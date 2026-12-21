import { api, getToken } from '../api'
import { config } from '../config'
import { syncStore } from './syncStore'
import { imageDestinations, uploadPath } from './syncImages'
import { isOffline } from './offlineMode'
import { policyBlocked, inspectConditions, beginTransfer } from './syncPolicy'
import type { Link } from './fileExchange'
import { guardFile } from './projectExchange'

export function cacheMode() {
  return localStorage.getItem('sync-cache') || 'full'
}

async function load(link: Link, src: string, explicit: boolean) {
  const image = uploadPath(src, config.siteUrl)
  if (!image || link.article !== image.article) return
  const cached = await syncStore.cachedImage(link.account, image.path)
  if (cached) return cached
  const token = getToken()
  if (!token || link.paused || (!explicit && link.mode === 'manual') || isOffline() ||
      localStorage.getItem('sync-pause-' + link.account) === '1') return
  await guardFile(link)
  if (policyBlocked() || getToken() !== token) return
  const { src: value } = await api.get<{src: string}>('/file-sync/articles/' + image.article + '/images/' + image.name)
  if (getToken() !== token || !value.startsWith('data:image/')) return
  await syncStore.cacheImage(link.account, image.path, value)
  return value
}

let tail = Promise.resolve()
export function cacheImages(link: Link, explicit = false) {
  if (explicit) return download(link, true)
  const token = getToken()
  const job = tail.then(async () => {
    if (!token || getToken() !== token || (await syncStore.byPath(link.account, link.path))?.id !== link.id) return
    await download(link, false)
  })
  tail = job.catch(() => {})
  return job
}

async function download(link: Link, explicit: boolean) {
  if (!link.base || !link.article || (!explicit && cacheMode() !== 'full')) return
  const urls = new Set<string>()
  imageDestinations(link.base, src => {
    if (uploadPath(src, config.siteUrl)?.article === link.article) urls.add(src)
    return src
  })
  if (!urls.size) return
  const done = beginTransfer()
  try {
    await inspectConditions()
    for (const src of urls) {
      if (!await load(link, src, explicit)) throw Error('Image unavailable')
    }
    if (explicit) window.dispatchEvent(new Event('sync-images-ready'))
  } finally { done() }
}

export async function resolveCached(account: number, path: string, src: string) {
  const link = await syncStore.byPath(account, path)
  if (!link) return isOffline() ? '' : new URL(src, config.siteUrl).href
  const cached = await syncStore.cachedImage(account, new URL(src, config.siteUrl).pathname)
  if (cached || cacheMode() === 'request') return cached ?? ''
  await inspectConditions()
  return await load(link, src, false) ?? ''
}
