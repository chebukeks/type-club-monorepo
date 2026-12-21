import { build } from 'esbuild'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = await mkdtemp(join(tmpdir(), 'tc-raw-view-'))
try {
  const outfile = join(root, 'raw.js')
  const theme = await readFile('apps/desktop/src/index.css', 'utf8')
  const styles = theme.slice(theme.indexOf(':root,')).split('[data-theme="light"]')[0].split('}')[0] + '}\n' +
    '[data-theme="light"]' + theme.split('[data-theme="light"]')[1].split('}')[0] + '}\n' +
    '* {box-sizing:border-box}\n' + await readFile('apps/desktop/src/components/syncCenter.css', 'utf8')
  await build({
    entryPoints: ['tools/sync/raw-webview.tsx'], bundle: true, outfile, jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'dataurl' },
    banner: { js: "window.addEventListener('DOMContentLoaded', () => { try { document.head.appendChild(document.createElement('style')).textContent=" + JSON.stringify(styles) + ";" },
    footer: { js: "} catch (e) { document.title = 'probe-bootstrap-' + e.message.slice(0,100) } })" },
    define: { 'import.meta.env': '{"VITE_FILE_SYNC":"true","VITE_PROJECT_SYNC":"true"}', 'process.env.NODE_ENV': '"production"' },
  })
  const result = spawnSync('cargo', [
    'test', '--locked', '--manifest-path', 'apps/desktop/src-tauri/Cargo.toml',
    'api::tests::desktop_online_workflow', '--', '--ignored', '--exact',
  ], {
    stdio: 'inherit', windowsHide: true,
    env: { ...process.env, TC_TEST_BUNDLE: outfile, TC_TEST_API_PORT: '1' },
  })
  process.exitCode = result.status ?? 1
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
