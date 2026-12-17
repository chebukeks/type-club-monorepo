import assert from 'node:assert/strict'
import { createHash, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../src-tauri/', import.meta.url))
const config = JSON.parse(readFileSync(join(root, 'tauri.conf.json'), 'utf8'))
const standalone = process.argv[2] === '--installer'
const transition = standalone || process.argv[2] === '--transition'
if (transition) {
  assert.match(process.argv[3], /^\d+\.\d+\.\d+$/)
  config.version = process.argv[3]
}
const dir = join(root, 'target/release', transition ? 'transition/' + config.version : 'preview')
const manifest = standalone ? null : JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8'))
const decode = value => Buffer.from(value, 'base64')
const pub = decode(decode(config.plugins.updater.pubkey).toString().split('\n')[1])
const key = {
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pub.subarray(10)]),
  type: 'spki', format: 'der',
}

function check(version) {
  assert.match(version, /^\d+\.\d+\.\d+$/)
  const name = transition ? `TypeClub-Windows-${version}.exe` : `TypeClubPreview-${version}-x64-setup.exe`
  const path = standalone ? process.argv[4] : join(dir, name)
  const bytes = readFileSync(path)
  const encoded = readFileSync(standalone ? process.argv[5] : path + '.sig', 'utf8').trim()
  if (!standalone && version === config.version) {
    const platform = manifest.platforms['windows-x86_64']
    assert.equal(manifest.version, version)
    assert.equal(platform.url, 'https://type-club.ru/downloads/' + (transition ? '' : 'preview/') + name)
    if (transition) {
      assert.deepEqual(JSON.parse(readFileSync(join(dir, 'electron-installer.json'), 'utf8')), {
        file: name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
      })
    }
    assert.equal(platform.signature, encoded)
    assert.equal(manifest.size, bytes.length)
  }
  const [, body, comment, global] = decode(encoded).toString().split(/\r?\n/)
  const signature = decode(body)
  assert.equal(signature.length, 74)
  assert.ok(signature.subarray(2, 10).equals(pub.subarray(2, 10)))
  const algorithm = signature.toString('ascii', 0, 2)
  assert.ok(['Ed', 'ED'].includes(algorithm))
  const signedBytes = algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes
  assert.ok(verify(null, signedBytes, key, signature.subarray(10)), 'Invalid installer signature')
  assert.ok(comment.startsWith('trusted comment: ') && comment.endsWith('\tversion:' + version))
  const metadata = Buffer.from(comment.slice('trusted comment: '.length))
  assert.ok(verify(null, Buffer.concat([signature.subarray(10), metadata]), key, decode(global)),
    'Invalid version signature')
  console.log('Verified', basename(path))
}

if (standalone) check(config.version)
else for (const version of new Set([...process.argv.slice(transition ? 4 : 2), config.version])) check(version)
