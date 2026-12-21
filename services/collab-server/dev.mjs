import { buildRoom } from './room-build.mjs'

// Keep one instance of Yjs and ProseMirror, just like the production image.
await buildRoom(new URL('./dist/dev.cjs', import.meta.url))
await import('./dist/dev.cjs')
