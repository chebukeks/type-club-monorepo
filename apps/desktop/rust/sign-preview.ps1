param(
    [string]$KeyPath = (Join-Path $HOME '.tauri/type-club-preview.key'),
    [string]$Notes = ''
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../src-tauri").Path
$config = Get-Content -Raw "$root/tauri.conf.json" | ConvertFrom-Json
if ((Get-Content -Raw "$KeyPath.pub").Trim() -cne $config.plugins.updater.pubkey) {
    throw 'The signing key does not match the Preview public key.'
}
$version = $config.version
$source = "$root/target/release/bundle/nsis/$($config.productName)_${version}_x64-setup.exe"
$output = "$root/target/release/preview"
if ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($source)) -notmatch 'requestedExecutionLevel\s+level="asInvoker"') {
    throw 'Expected an asInvoker installer. Run npm run tauri:installer before signing.'
}
New-Item -ItemType Directory -Force $output | Out-Null
$name = "TypeClubPreview-$version-x64-setup.exe"
$file = Join-Path $output $name
Copy-Item -LiteralPath $source -Destination $file -Force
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
            url = "https://type-club.ru/downloads/preview/$name"
        }
    }
}
[IO.File]::WriteAllText("$output/latest.json", ($manifest | ConvertTo-Json -Depth 5))
Get-ChildItem $output | Select-Object Name, Length
