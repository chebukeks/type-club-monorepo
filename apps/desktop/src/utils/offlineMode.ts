import { useSyncExternalStore } from 'react'

const key = 'tc-offline'
const event = 'typeclub-network-mode'
export const isOffline = () => typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1'
export function setOffline(value: boolean) {
  localStorage.setItem(key, value ? '1' : '0')
  window.dispatchEvent(new Event(event))
}
function subscribe(callback: () => void) {
  window.addEventListener(event, callback)
  return () => window.removeEventListener(event, callback)
}
export const useOffline = () => useSyncExternalStore(subscribe, isOffline, () => false)
