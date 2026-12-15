import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installerArgs, windowsPackage } from '../../../electron/windowsUpdate'

test('Windows updates never substitute an archive for an installer or vice versa', () => {
  const sha256 = 'a'.repeat(64)
  const installer = { file: 'setup.exe', sha256 }
  const portable = { file: 'portable.zip', sha256 }
  assert.equal(windowsPackage({ installer, portable }, 'installer'), installer)
  assert.equal(windowsPackage({ installer, portable }, 'portable'), portable)
  assert.equal(windowsPackage({ installer }, 'portable'), null)
  assert.equal(windowsPackage({ portable }, 'installer'), null)
  assert.equal(windowsPackage({ installer: portable }, 'installer'), null)
  assert.equal(windowsPackage({ installer: { file: 'setup.exe' } }, 'installer'), null)
})

test('silent upgrades follow the running Electron copy even with both scopes installed', () => {
  const locations = { user: 'D:\\Мои программы\\Club', machine: 'E:\\Shared Apps\\Club' }
  const flags = ['/S', '--updated', '--force-run']
  assert.deepEqual(installerArgs('d:\\мои программы\\Club\\TypeClub.exe', locations), [...flags, '/currentuser'])
  assert.deepEqual(installerArgs('E:\\Shared Apps\\Club\\TypeClub.exe', locations), [...flags, '/allusers'])
  assert.equal(installerArgs('E:\\Shared Apps\\Club2\\TypeClub.exe', locations), null)
  assert.equal(installerArgs('D:\\Club\\TypeClub.exe', { user: 'D:\\Club', machine: 'D:\\Club' }), null)
  assert.equal(installerArgs('D:\\Club\\TypeClub.exe', {}), null)
})
