param([Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a release version' }
$root = (Resolve-Path "$PSScriptRoot/..").Path
$dir = New-Item -ItemType Directory -Path "$root/src-tauri/target/portable-$([guid]::NewGuid())"
Expand-Archive "$root/release/$Version/TypeClub-Windows-$Version.zip" -DestinationPath $dir.FullName
$files = Get-ChildItem -LiteralPath $dir.FullName -Name | Sort-Object
if (($files -join '|') -ne 'TypeClub.exe|WebView2Loader.dll') { throw 'Unexpected portable payload' }
$exe = Join-Path $dir.FullName 'TypeClub.exe'
if ((Get-Item $exe).VersionInfo.ProductVersion -ne $Version) { throw 'Unexpected portable version' }
$app = Start-Process -FilePath $exe -WindowStyle Hidden -PassThru
try {
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 500
        $app.Refresh()
        if ($app.HasExited) { throw 'Portable client exited before opening a window' }
        if ($app.MainWindowHandle -and (Test-Path "$dir/Data/WebView2/EBWebView")) {
            Write-Output "Portable $Version opened a window with an isolated WebView2 profile"
            return
        }
    }
    throw 'The portable window or profile was not initialized'
} finally {
    if (!$app.HasExited) { $app.Kill() }
}
