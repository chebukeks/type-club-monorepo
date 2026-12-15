param(
    [string]$KeyPath = (Join-Path $HOME '.tauri/type-club-preview.key'),
    [string]$Notes = '',
    [string]$TransitionVersion
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../src-tauri").Path
$config = Get-Content -Raw "$root/tauri.conf.json" | ConvertFrom-Json
if ((Get-Content -Raw "$KeyPath.pub").Trim() -cne $config.plugins.updater.pubkey) {
    throw 'The signing key does not match the Preview public key.'
}
if ($TransitionVersion) {
    if ($TransitionVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid release version' }
    $version = $TransitionVersion
    $output = "$root/target/release/transition/$version"
    $name = "TypeClub-Windows-$version.exe"
    $source = "$output/$name"
    if ((Get-Item "$output/app/TypeClub.exe").VersionInfo.ProductVersion -ne $version) {
        throw 'Rust binary version mismatch'
    }
    $url = "https://type-club.ru/downloads/$name"
} else {
    $version = $config.version
    $source = "$root/target/release/bundle/nsis/$($config.productName)_${version}_x64-setup.exe"
    $output = "$root/target/release/preview"
    $name = "TypeClubPreview-$version-x64-setup.exe"
    $url = "https://type-club.ru/downloads/preview/$name"
}
if ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($source)) -notmatch 'requestedExecutionLevel\s+level="asInvoker"') {
    throw 'Expected an asInvoker installer.'
}
New-Item -ItemType Directory -Force $output | Out-Null
$file = Join-Path $output $name
if (!$TransitionVersion) { Copy-Item -LiteralPath $source -Destination $file -Force }
npm.cmd exec --yes --package=@tauri-apps/cli@2.13.0 -- tauri signer sign -f $KeyPath --app-version $version $file | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Preview signing failed.' }
$manifest = @{
    version = $version
    notes = $Notes
    pub_date = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    size = (Get-Item $file).Length
    platforms = @{
        'windows-x86_64' = @{
            signature = (Get-Content -Raw "$file.sig").Trim()
            url = $url
        }
    }
}
[IO.File]::WriteAllText("$output/latest.json", ($manifest | ConvertTo-Json -Depth 5))
if ($TransitionVersion) {
    # A fragment for platforms.windows.installer only. Do not overwrite the
    # multi-platform manifest or publish an EXE as a portable update.
    $installer = @{
        file = $name
        sha256 = (Get-FileHash $file -Algorithm SHA256).Hash.ToLowerInvariant()
        size = $manifest.size
    }
    [IO.File]::WriteAllText("$output/electron-installer.json", ($installer | ConvertTo-Json))
}
Get-ChildItem $output | Select-Object Name, Length
