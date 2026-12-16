// Stage a copy of the benchmark client. Preserve its main process, preload
// and updater. Point only the renderer site configuration at the local feed.
const asar = require('@electron/asar')
const fs = require('node:fs')
const path = require('node:path')

async function stage() {
  const [out, port, product] = process.argv.slice(2)
  if (!/^ClubTest[a-f0-9]{12}$/.test(product) || !/^\d+$/.test(port)) throw Error('Invalid fixture')
  const source = 'src-tauri/target/electron-benchmark/win-unpacked'
  const archive = path.join(source, 'resources/app.asar')
  const pkg = JSON.parse(asar.extractFile(archive, 'package.json'))
  if (pkg.version !== '0.9.21') throw Error('Expected the 0.9.21 Electron benchmark')
  const app = path.join(out, 'old-app')
  fs.mkdirSync(app)
  fs.cpSync(source, app, { recursive: true, filter: file => !file.endsWith('app.asar') })
  fs.renameSync(path.join(app, 'TypeClub.exe'), path.join(app, product + '.exe'))
  const tree = path.join(out, 'renderer-source')
  asar.extractAll(archive, tree)
  const assets = path.join(tree, 'dist/assets')
  const entry = path.join(assets, fs.readdirSync(assets).find(name => /^index-.*\.js$/.test(name)))
  const original = fs.readFileSync(entry, 'utf8')
  const local = original.replace('="https://type-club.ru";function', '="http://127.0.0.1:' + port + '";function')
  if (original === local) throw Error('Missing site configuration')
  fs.writeFileSync(entry, local)
  const copy = path.join(app, 'resources/app.asar')
  await asar.createPackageWithOptions(tree, copy, { unpack: '*.node' })
  if (!asar.extractFile(archive, pkg.main).equals(asar.extractFile(copy, pkg.main))) {
    throw Error('Electron main process changed')
  }
}

stage().catch(error => { console.error(error); process.exitCode = 1 })
