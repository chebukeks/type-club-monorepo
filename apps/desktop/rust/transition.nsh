; Included only in the Windows replacement package, never in Preview.
!macro customPageAfterChangeDir
  Var importElectron
  Function RecordImport
    ${If} $importElectron == 1
      WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "ImportElectronVersion" "${VERSION}"
    ${Else}
      DeleteRegValue HKCU "${INSTALL_REGISTRY_KEY}" "ImportElectronVersion"
    ${EndIf}
  FunctionEnd
!macroend

!macro customInit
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
    ${If} $importElectron == 1
    ${AndIfNot} ${isUpdated}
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
