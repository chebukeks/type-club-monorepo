import { execFileSync } from 'node:child_process'

const run = (tool, args) => execFileSync(tool, args, { stdio: 'inherit' })
const mac = process.platform === 'darwin'
if (process.argv.includes('--mac') && !mac) {
  throw new Error('DMG and macOS ZIP packaging requires a macOS host.')
}

if (process.platform === 'win32') {
  run('pwsh', ['-NoProfile', '-File', 'rust/package-windows.ps1', '-Version', process.env.npm_package_version])
} else if (mac && process.argv.includes('--all')) {
  for (const arch of ['x64', 'arm64']) run('python3', ['rust/package-unix.py', '--arch', arch])
} else {
  run('python3', ['rust/package-unix.py'])
}
