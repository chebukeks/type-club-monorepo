import { build } from 'esbuild'
import { dirname, resolve } from 'node:path'

const outfile = process.env.TC_TEST_BUNDLE
const server = resolve('../../services/collab-server/src/index.ts')
await build({
  entryPoints: [server],
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: ['bufferutil', 'utf-8-validate'], outfile: resolve(dirname(outfile), 'server.cjs'),
})
await build({
  entryPoints: ['rust/online/client.tsx'], bundle: true, outfile, jsx: 'automatic',
  define: {
    'import.meta.env.VITE_PROJECT_SYNC': '"true"',
    'import.meta.env.VITE_FILE_SYNC': '"true"',
    'import.meta.env.VITE_SITE_URL': JSON.stringify('https://type-club.ru'),
    'import.meta.env.VITE_COLLAB_WS_URL': JSON.stringify('ws://127.0.0.1:' + process.env.PORT + '/collab'),
    'process.env.NODE_ENV': JSON.stringify('production'),
    TEST_PASSWORD: JSON.stringify(process.env.TC_TEST_PASSWORD),
  },
})
