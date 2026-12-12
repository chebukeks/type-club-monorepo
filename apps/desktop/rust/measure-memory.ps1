# Run once per shell. Leave the editor open for inspecting the measured document.
param([Parameter(Mandatory)][ValidateSet('Electron','Tauri')] [string]$Shell, [switch]$Release)
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path "$PSScriptRoot/..").Path
$run = Join-Path $desktop "src-tauri/target/memory-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $run | Out-Null
$note = Join-Path $run 'sample.md'
[IO.File]::WriteAllText($note, "# Type Club`n`n" + ("A paragraph with **bold** and *italic* words.`n`n" * 100))
$profilePath = Join-Path $run 'profile'
if ($Release -and $Shell -eq 'Electron') {
    $exe = "$desktop/src-tauri/target/electron-benchmark/win-unpacked/TypeClub.exe"
    $arguments = @("--user-data-dir=`"$profilePath`"", "`"$note`"")
} elseif ($Shell -eq 'Electron') {
    $exe = "$desktop/../../node_modules/electron/dist/electron.exe"
    $arguments = @("--user-data-dir=`"$profilePath`"", '.', "`"$note`"")
} else {
    $mode = if ($Release) { 'release' } else { 'debug' }
    $exe = "$desktop/src-tauri/target/$mode/type-club-tauri.exe"
    $arguments = @("`"$note`"")
}
if (Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($exe)) -ErrorAction SilentlyContinue) {
    throw "Close the existing $Shell application before measuring."
}
$oldProfile = $env:WEBVIEW2_USER_DATA_FOLDER
try {
    if ($Shell -eq 'Tauri') { $env:WEBVIEW2_USER_DATA_FOLDER = $profilePath }
    $app = Start-Process -FilePath $exe -WorkingDirectory $desktop -ArgumentList $arguments -PassThru
} finally {
    $env:WEBVIEW2_USER_DATA_FOLDER = $oldProfile
}
Start-Sleep -Seconds 15
$samples = foreach ($i in 1..5) {
    if ($app.HasExited) { throw "$Shell exited before measurement" }
    $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,PrivatePageCount,WorkingSetSize,Name
    $ids = @($app.Id)
    do {
        $children = @($all | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids })
        $ids += @($children | ForEach-Object { $_.ProcessId })
    } while ($children.Count)
    $tree = @($all | Where-Object { $_.ProcessId -in $ids })
    if ($tree.Count -lt 2) { throw "Missing renderer for $Shell" }
    [pscustomobject]@{
        Shell = $Shell
        Processes = $tree.Count
        PrivateMiB = [math]::Round(($tree | Measure-Object PrivatePageCount -Sum).Sum / 1MB, 1)
        WorkingSetMiB = [math]::Round(($tree | Measure-Object WorkingSetSize -Sum).Sum / 1MB, 1)
    }
    Start-Sleep -Seconds 1
}
$samples
Write-Host "Root PID $($app.Id), document $note"
Write-Host "Median private MiB $(($samples.PrivateMiB | Sort-Object)[2]), median working set MiB $(($samples.WorkingSetMiB | Sort-Object)[2])"
