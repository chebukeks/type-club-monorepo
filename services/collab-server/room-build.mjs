import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

export async function buildRoom(output) {
  await build({
    entryPoints: [fileURLToPath(new URL('./src/index.ts', import.meta.url))],
    bundle: true, platform: 'node', target: 'node22', format: 'cjs',
    outfile: output instanceof URL ? fileURLToPath(output) : output,
    external: ['bufferutil', 'utf-8-validate'],
  })
}
