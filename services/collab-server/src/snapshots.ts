import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type Pending = { done: Promise<void>; data?: Uint8Array }

// Writes and invalidations for one room must reach disk in order. Other
// rooms never wait for them. A reconnect sees the latest queued revision.
export class Snapshots {
  private pending = new Map<number, Pending>()

  constructor(private directory: string) {}

  private path(id: number) {
    return join(this.directory, `article-${id}.ydoc`)
  }

  load(id: number) {
    const pending = this.pending.get(id)
    if (pending) return pending.data
    try {
      return readFileSync(this.path(id))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  private enqueue(id: number, data?: Uint8Array) {
    const previous = this.pending.get(id)?.done
    const path = this.path(id)
    const done = (async () => {
      // The preceding caller handles its own error. A failed write must
      // not prevent the next revision or removal from being persisted.
      if (previous) await previous.catch(() => {})
      if (!data) return rm(path, { force: true })
      const temp = path + '.' + randomUUID() + '.tmp'
      try {
        await writeFile(temp, data, { flag: 'wx' })
        await rename(temp, path)
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {})
        throw error
      }
    })().finally(() => {
      if (this.pending.get(id)?.done === done) this.pending.delete(id)
    })
    this.pending.set(id, { done, data })
    return done
  }

  save(id: number, data: Uint8Array) { return this.enqueue(id, data) }
  remove(id: number) { return this.enqueue(id) }

  async drain() {
    while (this.pending.size) await Promise.allSettled([...this.pending.values()].map(item => item.done))
  }
}
