let worker: Worker | undefined
let idle: ReturnType<typeof setTimeout> | undefined
let sequence = 0
const waiting = new Map<number, (suggestions: string[]) => void>()

function stop() {
  clearTimeout(idle)
  worker?.terminate()
  worker = undefined
  for (const resolve of waiting.values()) resolve([])
  waiting.clear()
}

export function suggest(word: string, languages: string[], custom: string[]): Promise<string[]> {
  if (!word.trim() || word.length > 64 || !languages.length) return Promise.resolve([])
  clearTimeout(idle)
  if (!worker) {
    worker = new Worker(new URL('./tauriSuggestions.worker.ts', import.meta.url), { type: 'module' })
    worker.onerror = stop
    worker.onmessage = ({ data }: MessageEvent<{ id: number; suggestions: string[] }>) => {
      waiting.get(data.id)?.(data.suggestions)
      waiting.delete(data.id)
      if (!waiting.size) idle = setTimeout(stop, 30_000)
    }
  }
  const id = ++sequence
  return new Promise(resolve => {
    waiting.set(id, resolve)
    worker!.postMessage({ id, word, languages, custom })
  })
}
