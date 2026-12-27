; Included only in the Windows replacement package, never in Preview.
!macro customHeader
  ; Use native dialog units and fonts instead of Windows bitmap scaling.
  ManifestDPIAware true
!macroend

!macro customPageAfterChangeDir
  ; Suppress automatic creation only in the installer. Keep uninstall cleanup.
  !ifndef DO_NOT_CREATE_DESKTOP_SHORTCUT
    !define DO_NOT_CREATE_DESKTOP_SHORTCUT
  !endif
  Var importElectron
  Var existingInstall
  Function RecordImport
    ${If} $importElectron == 1
      WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "ImportElectronVersion" "${VERSION}"
    ${Else}
      DeleteRegValue HKCU "${INSTALL_REGISTRY_KEY}" "ImportElectronVersion"
    ${EndIf}
  FunctionEnd
!macroend

!macro customFinishPage
  Function CreateDesktopLink
    ${IfNot} ${isUpdated}
    ${AndIfNot} ${isNoDesktopShortcut}
    ${AndIf} $existingInstall != 1
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${EndIf}
  FunctionEnd
  Function StartApp
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  FunctionEnd
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION StartApp
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateDesktopLink
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishOptions
  !insertmacro MUI_PAGE_FINISH
  Function FinishOptions
    ${If} $LANGUAGE == 1049
      SendMessage $mui.FinishPage.ShowReadme ${WM_SETTEXT} 0 "STR:Создать ярлык на рабочем столе"
    ${EndIf}
    ${If} $existingInstall == 1
      ShowWindow $mui.FinishPage.ShowReadme ${SW_HIDE}
    ${EndIf}
  FunctionEnd
!macroend

!ifndef BUILD_UNINSTALLER
  !define TC_UPDATE_WINDOW "${__FILEDIR__}\UpdateWindow.exe"
  Var updateWindowStarted
  !macro ShowUpdateWindow
    InitPluginsDir
    StrCpy $updateWindowStarted 1
    File "/oname=$PLUGINSDIR\UpdateWindow.exe" "${TC_UPDATE_WINDOW}"
    FileOpen $0 "$PLUGINSDIR\updating" w
    FileClose $0
    System::Call 'kernel32::GetCurrentProcessId() i.r0'
    Exec '"$PLUGINSDIR\UpdateWindow.exe" $0 ${VERSION} $LANGUAGE'
    ClearErrors
  !macroend

  Function StopUpdateWindow
    StrCmp $updateWindowStarted 1 0 done
    Delete "$PLUGINSDIR\updating"
    ; Allow the helper to release its image before NSIS removes the temp directory.
    StrCpy $0 20
    retry:
      ClearErrors
      Delete "$PLUGINSDIR\UpdateWindow.exe"
      IfErrors 0 done
      Sleep 25
      IntOp $0 $0 - 1
      IntCmp $0 0 done retry retry
    done:
    ClearErrors
  FunctionEnd

  Function .onInstSuccess
    Call StopUpdateWindow
  FunctionEnd
  Function .onInstFailed
    Call StopUpdateWindow
  FunctionEnd
!endif

!macro customInit
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${If} $0 != ""
  ${OrIf} $1 != ""
    StrCpy $existingInstall 1
  ${EndIf}
  ${If} ${isUpdated}
    ; Electron releases before the transition only pass --updated.
    SetSilent silent
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $0 != ""
    ${AndIf} $1 != ""
      ; The stock machine installer would also remove the user copy.
      ${If} $installMode == "all"
      ${OrIf} $hasPerMachineInstallation == "1"
        SetErrorLevel 1
        Abort
      ${EndIf}
    ${EndIf}
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}

  ${IfNot} ${UAC_IsInnerInstance}
    ; Check prerequisites before electron-builder removes the old version.
    ReadRegStr $0 HKLM "Software\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
    ${If} $0 == ""
      ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
    ${EndIf}
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_ICONSTOP "Microsoft Edge WebView2 Runtime is required. / Установите Microsoft Edge WebView2 Runtime." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $0 != ""
    ${AndIf} ${FileExists} "$0\resources\app.asar"
      StrCpy $importElectron 1
    ${EndIf}
    ${If} $1 != ""
    ${AndIf} ${FileExists} "$1\resources\app.asar"
      StrCpy $importElectron 1
    ${EndIf}
    ; Only the outer installer owns the UI, including during UAC elevation.
    ${If} ${isUpdated}
      !insertmacro ShowUpdateWindow
    ${ElseIf} $importElectron == 1
      System::Call 'kernel32::GetUserDefaultUILanguage() i.r0'
      IntOp $0 $0 & 1023
      StrCpy $1 "TypeClub (Electron) is installed. Import its settings and recent files for your Windows account? You will need to sign in again."
      ${If} $0 == 25
        StrCpy $1 "Найден TypeClub на Electron. Перенести настройки и список недавних файлов для вашей учётной записи Windows? Войти в аккаунт потребуется заново."
      ${EndIf}
      MessageBox MB_YESNO|MB_ICONQUESTION "$1" /SD IDNO IDYES importAccepted
      StrCpy $importElectron 0
      importAccepted:
      !ifdef TRANSITION_TEST
        ; Once the actual choice is made, skip the unrelated wizard pages.
        SetSilent silent
      !endif
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  !ifmacrodef TypeClubRegisterMarkdown
    !insertmacro TypeClubRegisterMarkdown
  !endif
  ; Commit the choice only after installation, in the initiating user's hive.
  ${If} ${UAC_IsInnerInstance}
    !insertmacro UAC_AsUser_Call Function RecordImport 0
  ${Else}
    Call RecordImport
  ${EndIf}
  ${If} ${isUpdated}
  ${AndIfNot} ${isForceRun}
    !ifdef TRANSITION_TEST
      WriteINIStr "$INSTDIR\test.ini" "transition" "restart" "$appExe"
    !else
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
    !endif
  ${EndIf}
!macroend

!macro customUnInstall
  !ifmacrodef TypeClubUnregisterMarkdown
    ${IfNot} ${isUpdated}
      !insertmacro TypeClubUnregisterMarkdown
    ${EndIf}
  !endif
!macroend
