param([Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot/.."
try {
    ./rust/build-transition.ps1 -Version $Version -ReuseUI -Portable
    ./rust/build-transition.ps1 -Version $Version -ReuseUI
    node rust/package-transition.cjs $Version
    if ($LASTEXITCODE) { throw 'NSIS packaging failed' }
    $name = "TypeClub-Windows-$Version.exe"
    Copy-Item "src-tauri/target/release/transition/$Version/$name" "release/$Version/$name"
} finally {
    Pop-Location
}
