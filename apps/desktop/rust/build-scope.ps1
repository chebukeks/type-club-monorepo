# Adapt the pinned Tauri CLI template without maintaining a fork of the full installer.
param([string]$MakeNsis = "$env:LOCALAPPDATA\tauri\NSIS-3.13\makensis.exe")
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../src-tauri").Path
$config = Get-Content -Raw "$root/tauri.conf.json" | ConvertFrom-Json
$release = "$root/target/release"
$dir = "$release/nsis/x64"
$file = "$dir/installer.nsi"
$script:template = [IO.File]::ReadAllText($file).Replace("`r`n","`n")
function Replace-TemplateBlock([string]$Before, [string]$After) {
    $Before = $Before.Replace("`r`n","`n")
    if ($script:template.Split($Before,[StringSplitOptions]::None).Count -ne 2) {
        throw "Unexpected Tauri NSIS template at $Before"
    }
    $script:template = $script:template.Replace($Before,$After.Replace("`r`n","`n"))
}
if (!$template.Contains('!define INSTALLMODE "both"') -or !$template.Contains('!define VERSION "' + $config.version + '"')) {
    throw 'Expected a current dual-mode bundle.'
}
if (!$template.Contains('!include "${TAURIDIR}\scope.nsh"')) {
    Replace-TemplateBlock '!define MULTIUSER_EXECUTIONLEVEL Highest' @'
!define MULTIUSER_EXECUTIONLEVEL Standard
  !define MULTIUSER_EXECUTIONLEVEL_ALLUSERS
  !define MULTIUSER_INSTALLMODE_DEFAULT_CURRENTUSER
'@
    Replace-TemplateBlock "  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive`n  !insertmacro MULTIUSER_PAGE_INSTALLMODE" '  Page custom ScopePage ScopeLeave'
    Replace-TemplateBlock 'Function .onInit' @'
!include "${TAURIDIR}\scope.nsh"
Function .onInit
'@
    Replace-TemplateBlock '!insertmacro MUI_LANGDLL_DISPLAY' 'Call SelectScopeLanguage'
    Replace-TemplateBlock '!insertmacro MULTIUSER_INIT' 'Call InitScope'
    Replace-TemplateBlock '!insertmacro MULTIUSER_UNINIT' 'Call un.InitScope'
    Replace-TemplateBlock '!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!insertmacro MUI_PAGE_WELCOME' '!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipScopeWelcome
!insertmacro MUI_PAGE_WELCOME'
    [IO.File]::WriteAllText($file,$template)
}
Push-Location $dir
try {
    & $MakeNsis /V2 /INPUTCHARSET UTF8 installer.nsi
    if ($LASTEXITCODE) { throw 'Scope installer compilation failed.' }
    Copy-Item -LiteralPath 'nsis-output.exe' -Destination "$release/bundle/nsis/$($config.productName)_$($config.version)_x64-setup.exe" -Force
} finally { Pop-Location }
