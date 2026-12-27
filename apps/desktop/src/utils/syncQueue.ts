import type { Link } from './fileExchange'

// A project stamp contains both the local file version and the remote revision.
export function unchangedSinceSync(link: Link, stamp: string | undefined, now = Date.now()) {
  return !!stamp && stamp === link.scanStamp && link.base !== undefined &&
    !link.pending && !link.proposal && !link.imageChanges && link.moveFrom === undefined &&
    !Object.keys(link.images ?? {}).length && link.synced !== undefined &&
    now >= link.synced && now - link.synced < 15 * 60_000
}

// The store enforces one binding per local path and per article within an account.
// Keep the scan lock until all workers finish, even if a storage operation fails.
export async function processSyncQueue<T>(rows: readonly T[], process: (row: T) => Promise<void>, concurrency = 4) {
  let index = 0
  async function worker() {
    while (index < rows.length) await process(rows[index++])
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, rows.length) }, worker))
  for (const result of results) if (result.status === 'rejected') throw result.reason
}
