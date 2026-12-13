; Start asInvoker. Request elevation only for an explicitly selected or
; previously installed machine copy. Never forward arbitrary command lines.
!include nsDialogs.nsh
Var MachineRadio
Var MachineScope
Var ScopeArgs
LangString ScopeTitle ${LANG_ENGLISH} "Installation options"
LangString ScopeTitle ${LANG_RUSSIAN} "Параметры установки"
LangString ScopePrompt ${LANG_ENGLISH} "Who should be able to use ${PRODUCTNAME}?"
LangString ScopePrompt ${LANG_RUSSIAN} "Кто сможет использовать ${PRODUCTNAME}?"
LangString ScopeUser ${LANG_ENGLISH} "Only me"
LangString ScopeUser ${LANG_RUSSIAN} "Только я"
LangString ScopeAll ${LANG_ENGLISH} "All users of this computer (requires administrator privileges)"
LangString ScopeAll ${LANG_RUSSIAN} "Все пользователи компьютера (нужны права администратора)"

Function SelectScopeLanguage
  ${GetOptions} $CMDLINE "/ScopeRU" $0
  ${IfNot} ${Errors}
    StrCpy $LANGUAGE ${LANG_RUSSIAN}
    Return
  ${EndIf}
  ${GetOptions} $CMDLINE "/ScopeEN" $0
  ${IfNot} ${Errors}
    StrCpy $LANGUAGE ${LANG_ENGLISH}
    Return
  ${EndIf}
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd

!macro ForwardFlag flag
  ${GetOptions} $CMDLINE "/${flag}" $0
  ${IfNot} ${Errors}
    StrCpy $ScopeArgs "$ScopeArgs /${flag}"
  ${EndIf}
!macroend

!macro ElevateScope mode
  UserInfo::GetAccountType
  Pop $0
  ${If} $0 != "Admin"
    StrCpy $ScopeArgs "/AllUsers"
    ${If} ${Silent}
      StrCpy $ScopeArgs "$ScopeArgs /S"
    ${EndIf}
    !insertmacro ForwardFlag P
    !insertmacro ForwardFlag UPDATE
    !if "${mode}" == "install"
      !insertmacro ForwardFlag NS
      !insertmacro ForwardFlag R
      ${If} $LANGUAGE == ${LANG_RUSSIAN}
        StrCpy $ScopeArgs "$ScopeArgs /ScopeRU"
      ${Else}
        StrCpy $ScopeArgs "$ScopeArgs /ScopeEN"
      ${EndIf}
      ClearErrors
      ExecShellWait "runas" "$EXEPATH" "$ScopeArgs"
    !else
      !insertmacro ForwardFlag DELETEAPPDATA
      ClearErrors
      ExecShellWait "runas" "$INSTDIR\uninstall.exe" "$ScopeArgs"
    !endif
    ${If} ${Errors}
      SetErrorLevel 1
      Abort
    ${EndIf}
    Quit
  ${EndIf}
!macroend

Function InitScope
  StrCpy $MachineScope 0
  ${GetOptions} $CMDLINE "/AllUsers" $0
  ${IfNot} ${Errors}
    StrCpy $MachineScope 1
  ${ElseIf} $UpdateMode = 1
    ${GetOptions} $CMDLINE "/CurrentUser" $0
    ${If} ${Errors}
      ReadRegStr $0 HKCU "${UNINSTKEY}" "CurrentUser"
      ReadRegStr $1 HKLM "${UNINSTKEY}" "AllUsers"
      ${If} $0 == ""
      ${AndIf} $1 == "1"
        StrCpy $MachineScope 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $MachineScope = 1
    !insertmacro ElevateScope install
  ${EndIf}
  !insertmacro MULTIUSER_INIT
  ${If} $MachineScope = 1
    Call MultiUser.InstallMode.AllUsers
  ${EndIf}
FunctionEnd

Function un.InitScope
  StrCpy $MachineScope 0
  ReadRegStr $1 HKLM "${UNINSTKEY}" "InstallLocation"
  ${If} $1 == '"$INSTDIR"'
    StrCpy $MachineScope 1
    !insertmacro ElevateScope uninstall
  ${EndIf}
  !insertmacro MULTIUSER_UNINIT
  ${If} $MachineScope = 1
    Call un.MultiUser.InstallMode.AllUsers
  ${EndIf}
FunctionEnd

Function SkipScopeWelcome
  ${IfThen} $MachineScope = 1 ${|} Abort ${|}
  Call SkipIfPassive
FunctionEnd

Function ScopePage
  Call SkipScopeWelcome
  !insertmacro MUI_HEADER_TEXT "$(ScopeTitle)" "$(ScopePrompt)"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateRadioButton} 10u 24u 95% 16u "$(ScopeUser)"
  Pop $0
  ${NSD_Check} $0
  ${NSD_CreateRadioButton} 10u 48u 95% 28u "$(ScopeAll)"
  Pop $MachineRadio
  nsDialogs::Show
FunctionEnd

Function ScopeLeave
  ${NSD_GetState} $MachineRadio $0
  ${If} $0 = ${BST_CHECKED}
    !insertmacro ElevateScope install
    Call MultiUser.InstallMode.AllUsers
  ${Else}
    Call MultiUser.InstallMode.CurrentUser
  ${EndIf}
FunctionEnd
