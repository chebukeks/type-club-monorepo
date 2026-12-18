import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'vite'

const env = { ...process.env }
const output = (command, args) => spawnSync(command, args, { encoding: 'utf8' }).stdout?.trim()

// Use the same toolchain as the Windows release when installed. Keep explicit
// overrides and leave machines with only Visual Studio on their usual toolchain.
if (process.platform === 'win32' && process.arch === 'x64' && !env.RUSTUP_TOOLCHAIN) {
  const gnu = 'stable-x86_64-pc-windows-gnu'
  if (output('gcc', ['-dumpmachine']) === 'x86_64-w64-mingw32' &&
      output('rustup', ['toolchain', 'list'])?.split(/\r?\n/).some(line => line.split(' ')[0] === gnu)) {
    env.RUSTUP_TOOLCHAIN = gnu
  }
}

const server = await createServer({ configFile: 'vite.tauri.config.ts' })
try {
  await server.listen()
  const devUrl = server.resolvedUrls.local[0]
  const config = JSON.parse(env.TAURI_CONFIG || '{}')
  config.build = { ...config.build, devUrl }
  env.TAURI_CONFIG = JSON.stringify(config)
  console.log('Type Club Desktop:', devUrl, env.RUSTUP_TOOLCHAIN || 'default Rust toolchain')
  await import('./spell-rules/prepare-tauri.mjs')
  const cargo = spawn('cargo', ['run', '--locked', '--no-default-features', '--manifest-path', 'src-tauri/Cargo.toml'],
    { env, stdio: 'inherit' })
  const [code] = await once(cargo, 'exit')
  process.exitCode = code ?? 1
} finally {
  await server.close()
}
