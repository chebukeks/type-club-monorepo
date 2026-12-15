# Run with PowerShell 7 after creating two signed Preview releases.
param(
    [Parameter(Mandatory)][version]$From,
    [switch]$Legacy,
    [ValidateSet('CurrentUser','AllUsers')][string]$Scope = 'CurrentUser',
    [string]$MakeNsis = "$env:LOCALAPPDATA\tauri\NSIS-3.13\makensis.exe"
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw 'Requires Windows x64 PowerShell.' }
$machine = $Scope -eq 'AllUsers'
if ($machine -and ![Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'AllUsers needs an elevated test environment.'
}
$root = (Resolve-Path "$PSScriptRoot/../src-tauri").Path
$release = "$root\target\release"
$templateDir = "$release\nsis\x64"
$config = Get-Content "$root/tauri.conf.json" -Raw | ConvertFrom-Json
$to = $config.version
if ($From -ge [version]$to) { throw 'Expected an earlier Preview release.' }
node "$PSScriptRoot/verify-preview.mjs" $From
if ($LASTEXITCODE) { throw 'Package verification failed.' }
$tag = [guid]::NewGuid().ToString('N').Substring(0,12)
$name = "Type Club Test $tag"
$id = "ru.type-club.desktop.test.$tag"
$prog = "TypeClubTest$tag.Markdown"
$work = "$root\target\installer-test-$tag"
$installed = "$work\Installed App"
$hive = if ($machine) { 'HKLM:' } else { 'HKCU:' }
$other = if ($machine) { 'HKCU:' } else { 'HKLM:' }
$uninstall = "\Software\Microsoft\Windows\CurrentVersion\Uninstall\$name"
$classes = '\Software\Classes'
$command = "$hive$classes\$prog\shell\open\command"
$binary = "$installed\type-club-tauri.exe"
$template = Get-Content "$templateDir\installer.nsi" -Raw
# Record the passive restart target without touching the real application profile.
$restart = 'nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" "$LaunchArgs"'
if (!$template.Contains($restart)) { throw 'Unexpected restart command' }
$template = $template.Replace($restart, 'WriteINIStr "$EXEDIR\restart.ini" "test" "command" "$INSTDIR\${MAINBINARYNAME}.exe"')
$hooks = Get-Content "$root/markdown.nsh" -Raw
if (!$template.Contains('!define INSTALLMODE "both"') -or !$template.Contains('!define VERSION "' + $to + '"')) {
    throw 'Rebuild the current dual-scope NSIS bundle first.'
}
if (!$template.Contains('Page custom ScopePage ScopeLeave') -or !$template.Contains('!define MULTIUSER_EXECUTIONLEVEL Standard')) {
    throw 'Expected the asInvoker scope selector. Run npm run tauri:installer.'
}
New-Item -ItemType Directory -Path $work | Out-Null
Write-Output "Test directory $work"
$hooks = $hooks.Replace('TypeClubPreview.Markdown',$prog).Replace($config.productName,$name)
[IO.File]::WriteAllText("$work\markdown.nsh",$hooks)
foreach ($version in @($From.ToString(),$to)) {
    $payload = "$work\$version"
    $package = "$release\preview\TypeClubPreview-$version-x64-setup.exe"
    & 7z.exe e -y "-o$payload" $package type-club-tauri.exe WebView2Loader.dll | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot extract signed payload.' }
    $script = $template.Replace($config.productName,$name).Replace($config.identifier,$id).
        Replace("$root\markdown.nsh","$work\markdown.nsh").
        Replace("$release\type-club-tauri.exe","$payload\type-club-tauri.exe").
        Replace("$release\WebView2Loader.dll","$payload\WebView2Loader.dll").
        Replace('!define VERSION "'+$to+'"','!define VERSION "'+$version+'"').
        Replace('!define VERSIONWITHBUILD "'+$to+'.0"','!define VERSIONWITHBUILD "'+$version+'.0"').
        Replace('!define OUTFILE "nsis-output.exe"','!define OUTFILE "'+$work+'\'+$version+'.exe"')
    foreach ($required in @("PRODUCTNAME ""$name""","BUNDLEID ""$id""","$work\markdown.nsh","$payload\type-club-tauri.exe","$payload\WebView2Loader.dll")) {
        if (!$script.Contains($required)) { throw "Unexpected NSIS template, missing $required" }
    }
    [IO.File]::WriteAllText("$work\$version.nsi",$script)
    Push-Location $templateDir
    try {
        & $MakeNsis /V2 /INPUTCHARSET UTF8 /NOCD "$work\$version.nsi"
        if ($LASTEXITCODE) { throw "Test installer build failed for $version" }
    } finally { Pop-Location }
}

function Invoke-TestPackage([string]$File, [string]$Options) {
    if ($File -eq "$installed\uninstall.exe") {
        # Run the uninstaller outside its target and wait for its own exit code.
        Copy-Item -LiteralPath $File -Destination "$work\remove-test.exe"
        $File = "$work\remove-test.exe"
        $Options += " _?=$installed"
    }
    $process = Start-Process -FilePath $File -ArgumentList $Options -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit(60000)) {
        $process.Kill()
        throw "Timed out waiting for $File, check for unexpected installer pages"
    }
    if ($process.ExitCode) { throw "$File exited with $($process.ExitCode)" }
}

function Get-MarkdownDefaults {
    foreach ($ext in '.md','.markdown') {
        $choice = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext\UserChoice"
        $value = (Get-ItemProperty $choice -ErrorAction SilentlyContinue).ProgId
        $class = Get-Item "Registry::HKEY_CLASSES_ROOT\$ext" -ErrorAction SilentlyContinue
        $fallback = if ($class) { $class.GetValue('') }
        "$ext|$value|$fallback"
    }
}

function Assert-Registration([string]$Version) {
    if (Test-Path "$other$uninstall") { throw 'Unexpected installation scope' }
    $entry = Get-ItemProperty "$hive$uninstall"
    if ($entry.DisplayVersion -ne $Version -or $entry.$Scope -ne '1' -or
        $entry.UninstallString -ne ('"' + $installed + '\uninstall.exe"')) { throw 'Incorrect installation metadata' }
    foreach ($file in 'type-club-tauri.exe','WebView2Loader.dll') {
        if ((Get-FileHash "$installed\$file").Hash -ne (Get-FileHash "$work\$Version\$file").Hash) {
            throw "Unexpected installed $file"
        }
    }
    if ((Get-Item $command).GetValue('') -ne ('"' + $binary + '" "%1"')) { throw 'Invalid Open With command' }
    foreach ($ext in '.md','.markdown') {
        if ($prog -notin (Get-Item "$hive$classes\$ext\OpenWithProgids").GetValueNames()) { throw "Missing $ext association" }
    }
    if (Compare-Object $defaults (Get-MarkdownDefaults)) { throw 'Markdown defaults changed' }
    Write-Output "Verified $Scope $Version, payload hashes, registry and Open With"
}

$defaults = Get-MarkdownDefaults
if (Get-Process type-club-tauri -ErrorAction SilentlyContinue) { throw 'Close Preview before testing.' }
if ((Test-Path "$hive$uninstall") -or (Test-Path "$other$uninstall") -or (Test-Path $installed)) { throw 'Test identity in use.' }
$note = "$work\sample.md"
[IO.File]::WriteAllText($note,'Preview upgrade test')
try {
    Invoke-TestPackage "$work\$From.exe" "/S /NS /$Scope /D=$installed"
    Assert-Registration $From
    # Older clients omit the scope. Neither client supplies /D on update.
    $options = if ($Legacy) { '/P /UPDATE /R /ARGS' } else { "/P /UPDATE /$Scope /R" }
    Invoke-TestPackage "$work\$to.exe" $options
    Assert-Registration $to
    if ("command=$binary" -notin (Get-Content "$work\restart.ini")) { throw 'Wrong restart target' }
    Write-Output "Verified passive update and restart target ($options)"
} finally {
    if (Test-Path "$installed\uninstall.exe") {
        Invoke-TestPackage "$installed\uninstall.exe" "/S /$Scope"
        $deadline = [datetime]::UtcNow.AddSeconds(15)
        while ((Test-Path $installed) -and [datetime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 100 }
    }
    foreach ($key in @("$hive\Software\type-club\$name","HKCU:\Software\type-club\$name") | Select-Object -Unique) {
        if ((Test-Path $key) -and (Get-Item $key).SubKeyCount -eq 0) { Remove-Item -LiteralPath $key }
    }
}
foreach ($path in @($installed,"$hive$uninstall","$other$uninstall","$hive$classes\$prog")) {
    if (Test-Path $path) { throw "Left behind after uninstall: $path" }
}
foreach ($ext in '.md','.markdown') {
    $key = Get-Item "$hive$classes\$ext\OpenWithProgids" -ErrorAction SilentlyContinue
    if ($key -and $prog -in $key.GetValueNames()) { throw "Stale association for $ext" }
}
if (Compare-Object $defaults (Get-MarkdownDefaults)) { throw 'Markdown defaults changed during uninstall' }
if ([IO.File]::ReadAllText($note) -ne 'Preview upgrade test') { throw 'Test document changed' }
Write-Output 'Verified uninstall, Markdown defaults and test document'
