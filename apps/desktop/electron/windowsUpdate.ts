import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

type Locations = { user?: string | null, machine?: string | null }

export function windowsPackage<T extends { file: string, sha256?: string }>(
  packages: Partial<Record<'installer' | 'portable', T>> | undefined,
  kind: 'installer' | 'portable',
) {
  const file = packages?.[kind]
  const extension = kind === 'installer' ? '.exe' : '.zip'
  if (!file || typeof file.file !== 'string' || win32.extname(file.file).toLowerCase() !== extension ||
      !/^[a-f0-9]{64}$/i.test(file.sha256 ?? '')) return null
  return file
}

export function installerArgs(exe: string, locations: Locations) {
  const dir = win32.dirname(exe).toLowerCase()
  const matches = (location?: string | null) =>
    typeof location === 'string' && win32.isAbsolute(location) && win32.resolve(location).toLowerCase() === dir
  const user = matches(locations.user)
  const machine = matches(locations.machine)
  if (user === machine) return null
  return ['/S', '--updated', '--force-run', user ? '/currentuser' : '/allusers']
}

export async function runningInstallerArgs(exe = process.execPath) {
  // electron-builder's default APP_GUID for com.type-club.app. Read both
  // registrations, since either copy can live outside its default directory.
  const script = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    "$key = 'Software\\1830f870-ac54-59b7-a1cd-2806c4bc501f'",
    "$user = [Microsoft.Win32.Registry]::GetValue(('HKEY_CURRENT_USER\\'+$key), 'InstallLocation', $null)",
    "$machine = [Microsoft.Win32.Registry]::GetValue(('HKEY_LOCAL_MACHINE\\'+$key), 'InstallLocation', $null)",
    '@{user=$user; machine=$machine} | ConvertTo-Json -Compress',
  ].join('\n')
  const shell = win32.join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout } = await promisify(execFile)(shell, ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 10000 })
  return installerArgs(exe, JSON.parse(stdout))
}
