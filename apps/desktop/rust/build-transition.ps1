param([Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a release version' }
$root = (Resolve-Path "$PSScriptRoot/..").Path
Push-Location $root
$previous = $env:TAURI_CONFIG
try {
    npm.cmd run tauri:ui
    if ($LASTEXITCODE) { throw 'UI build failed' }
    $config = Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
    $config.app.windows[0].title = 'TypeClub'
    $env:TAURI_CONFIG = @{
        productName = 'TypeClub'
        identifier = 'ru.type-club.desktop.stable'
        version = $Version
        app = @{ windows = $config.app.windows }
        plugins = @{ updater = @{ windows = @{ installMode = 'quiet' } } }
    } | ConvertTo-Json -Compress -Depth 10
    cargo build --release --locked --manifest-path src-tauri/Cargo.toml
    if ($LASTEXITCODE) { throw 'Rust build failed' }
    $release = "$root/src-tauri/target/release"
    $stage = "$release/transition/$Version/app"
    New-Item -ItemType Directory -Force $stage | Out-Null
    Copy-Item "$release/type-club-tauri.exe" "$stage/TypeClub.exe"
    Copy-Item "$release/WebView2Loader.dll" $stage
    [IO.File]::WriteAllText("$stage/../version.txt", $Version)
} finally {
    $env:TAURI_CONFIG = $previous
    Pop-Location
}
