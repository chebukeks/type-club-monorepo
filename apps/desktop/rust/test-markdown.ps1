# Exercise the release association hooks without touching real file associations.
param([string]$MakeNsis = "$env:LOCALAPPDATA\electron-builder\Cache\nsis\nsis-3.0.4.1\makensis.exe")
$ErrorActionPreference = 'Stop'
$tag = [guid]::NewGuid().ToString('N')
$testKey = "Software\TypeClubMarkdownTest-$tag"
$work = New-Item -ItemType Directory -Path (Join-Path $env:TEMP "TypeClubMarkdownTest-$tag")
$hooks = Get-Content -Raw "$PSScriptRoot/markdown-release.nsh"
$hooks = $hooks.Replace('"Software\Classes"', '"' + $testKey + '"').
    Replace('HKCR ".md', 'SHCTX "${TC_MD}').
    Replace("System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'", '')
if ($hooks -match 'HKCR|HKLM|HKCU|Software\\Classes|System::Call' -or
    !$hooks.Contains('!define TC_CLASSES "' + $testKey + '"')) { throw 'Unexpected registry access' }
$source = @'
Unicode true
!include LogicLib.nsh
!define APP_EXECUTABLE_FILENAME "TypeClub.exe"
RequestExecutionLevel user
SilentInstall silent
Name "Markdown registration test"
OutFile "test.exe"
'@
$source += "`n" + $hooks + @'

Section
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "$EXEDIR\App with spaces"
  SetErrorLevel 1
  !insertmacro TypeClubRegisterMarkdown
  ReadRegStr $0 SHCTX "${TC_MD}" ""
  StrCmp $0 "${TC_MARKDOWN}" +2
  Quit
  ClearErrors
  ReadRegStr $0 SHCTX "${TC_MD}\ShellNew" "NullFile"
  IfErrors 0 +2
  Quit
  SetErrorLevel 2
  !insertmacro TypeClubRegisterMarkdown
  ReadRegStr $0 SHCTX "${TC_CLASSES}\${TC_MARKDOWN}\DefaultIcon" ""
  StrCmp $0 '"$INSTDIR\resources\file-md.ico",0' +2
  Quit
  ReadRegStr $0 SHCTX "${TC_CLASSES}\${TC_APP}\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\TypeClub.exe" "%1"' +2
  Quit
  SetErrorLevel 3
  !insertmacro TypeClubUnregisterMarkdown
  ClearErrors
  ReadRegStr $0 SHCTX "${TC_MD}\ShellNew" "NullFile"
  IfErrors +2
  Quit
  SetErrorLevel 4
  WriteRegStr SHCTX "${TC_MD}" "" "Markdown"
  !insertmacro TypeClubRegisterMarkdown
  ReadRegStr $0 SHCTX "${TC_CLASSES}\Markdown\DefaultIcon" ""
  StrCmp $0 '"$INSTDIR\resources\file-md.ico",0' +2
  Quit
  !insertmacro TypeClubUnregisterMarkdown
  SetErrorLevel 5
  WriteRegStr SHCTX "${TC_MD}" "" "Other.Editor"
  WriteRegStr SHCTX "${TC_MD}\ShellNew" "FileName" "template.md"
  !insertmacro TypeClubRegisterMarkdown
  ClearErrors
  ReadRegStr $0 SHCTX "${TC_MD}\ShellNew" "NullFile"
  IfErrors +2
  Quit
  !insertmacro TypeClubUnregisterMarkdown
  ReadRegStr $0 SHCTX "${TC_MD}" ""
  StrCmp $0 "Other.Editor" +2
  Quit
  ReadRegStr $0 SHCTX "${TC_MD}\ShellNew" "FileName"
  StrCmp $0 "template.md" +2
  Quit
  SetErrorLevel 0
SectionEnd
'@
Set-Content -LiteralPath "$work/test.nsi" -Value $source -Encoding utf8
& $MakeNsis /V2 /INPUTCHARSET UTF8 "$work/test.nsi"
if ($LASTEXITCODE) { throw 'NSIS compilation failed' }
try {
    $result = Start-Process -FilePath "$work/test.exe" -WindowStyle Hidden -Wait -PassThru
    if ($result.ExitCode) { throw "Registration check failed at step $($result.ExitCode)" }
    Write-Output 'Verified Markdown handlers, icon, ShellNew, legacy migration and third-party defaults.'
} finally {
    [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($testKey, $false)
}
