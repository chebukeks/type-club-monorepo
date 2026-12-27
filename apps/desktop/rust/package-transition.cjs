// Package a Rust EXE under the existing Windows identity. No Electron runtime.
const { build, Platform, Arch } = require('electron-builder')
const { copyFileSync, readFileSync, readdirSync, mkdirSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const JSON5 = require('json5')
const [version, tag, fixture] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+$/.test(version) || (tag && !/^[a-f0-9]{12}$/.test(tag))) throw Error('Invalid version or tag')
const root = path.resolve(__dirname, '..')
process.chdir(root)
const base = JSON5.parse(readFileSync('electron-builder.json5', 'utf8'))
const dir = path.resolve('src-tauri/target/release/transition', version)
const out = tag ? path.join(dir, 'test-' + tag) : dir
const electron = tag && fixture === 'electron'
const old = tag && (fixture === 'old' || electron)
const productName = tag ? 'ClubTest' + tag : base.productName
const appId = tag ? 'ru.type-club.test.' + tag : base.appId
const stage = path.join(out, old ? 'old-app' : 'app')
const include = path.join(out, 'transition.nsh')
mkdirSync(out, { recursive: true })
if (!old) {
  // The Markdown registration uses this stable path across updates.
  const resources = path.join(stage, 'resources')
  if (!tag) {
    mkdirSync(resources, { recursive: true })
    copyFileSync('public/file_icon/file-md.ico', path.join(resources, 'file-md.ico'))
    if (readdirSync(resources).join('|') !== 'file-md.ico') throw Error('Unexpected resources')
  }
  const files = readdirSync(stage).filter(name => tag || name !== 'resources').sort()
  if (files.join('|') !== productName + '.exe|WebView2Loader.dll' ||
      readFileSync(path.join(tag && fixture === 'upgrade' ? out : dir, 'version.txt'), 'utf8') !== version) throw Error('Unexpected Rust payload')
  // The helper lives only in the NSIS payload, never in the app directory.
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  execFileSync(compiler, [
    '/nologo', '/target:winexe', '/optimize+', '/codepage:65001',
    '/win32icon:' + path.resolve('build/icon.ico'), '/resource:' + path.resolve('build/icons/icon.png') + ',logo.png',
    '/out:' + path.join(out, 'UpdateWindow.exe'), path.resolve('rust/UpdateWindow.cs'),
  ], { stdio: 'inherit', windowsHide: true })
  const mockRestart = tag && fixture !== 'upgrade'
  const associations = tag ? '' : readFileSync('rust/markdown-release.nsh', 'utf8')
  writeFileSync(include, (mockRestart ? '!define TRANSITION_TEST\n' : '') +
    associations + '\n' + readFileSync('rust/transition.nsh', 'utf8'))
}
// Use an explicit config file. Merging with the desktop config would append
// the production Markdown association to test installers as well.
const config = path.join(out, 'builder.json')
writeFileSync(config, JSON.stringify({
    extends: null,
    appId, productName,
    extraMetadata: { version: electron ? '0.9.21' : old ? '0.9.22' : version },
    ...(electron && { compression: 'store' }),
    directories: { output: out },
    // The generated uninstaller deletes the ProgID even during --updated.
    // Use the upgrade-aware hooks instead, including for manual upgrades.
    fileAssociations: [],
    win: { signAndEditExecutable: false, artifactName: base.win.artifactName },
    nsis: {
      ...base.nsis, differentialPackage: false, packElevateHelper: false,
      ...(!old && { include }),
      ...(tag && { createDesktopShortcut: false, createStartMenuShortcut: false }),
    },
}))
build({
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  prepackaged: stage,
  publish: 'never',
  config,
}).catch(e => { console.error(e.message); process.exitCode = 1 })
