import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const output = execFileSync('cargo', ['build', '--locked', '--release', '--message-format=json-render-diagnostics'], {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
})
const artifact = output.trim().split('\n').map(line => JSON.parse(line)).find(item =>
  item.reason === 'compiler-artifact' && item.target.name === 'workspace_scan' && item.target.kind.includes('cdylib')
)
const library = artifact?.filenames.find(file => /\.(dll|so|dylib)$/.test(file))
if (!library) throw new Error('Cargo did not produce the workspace scanner')
copyFileSync(library, new URL('./workspace_scan.node', import.meta.url))
