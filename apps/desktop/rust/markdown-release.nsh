; Windows release only. Keep the ProgID and icon path independent of the version.
!define TC_CLASSES "Software\Classes"
!define TC_MD "${TC_CLASSES}\.md"
!define TC_MARKDOWN "TypeClub.Markdown"
!define TC_APP "Applications\${APP_EXECUTABLE_FILENAME}"

!macro TypeClubWriteHandler ID
  WriteRegStr SHCTX "${TC_CLASSES}\${ID}" "TypeClubInstall" "$INSTDIR"
  WriteRegStr SHCTX "${TC_CLASSES}\${ID}\DefaultIcon" "" '"$INSTDIR\resources\file-md.ico",0'
  WriteRegStr SHCTX "${TC_CLASSES}\${ID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro TypeClubRegisterMarkdown
  Push $0
  Push $1
  !insertmacro TypeClubWriteHandler "${TC_MARKDOWN}"
  WriteRegStr SHCTX "${TC_CLASSES}\${TC_MARKDOWN}" "" "Markdown"
  WriteRegNone SHCTX "${TC_MD}\OpenWithProgids" "${TC_MARKDOWN}"
  ; Explorer may also select an executable directly through Open With.
  !insertmacro TypeClubWriteHandler "${TC_APP}"
  WriteRegStr SHCTX "${TC_CLASSES}\${TC_APP}\SupportedTypes" ".md" ""

  ; Older releases registered the generic "Markdown" class. Repair it
  ; after the old uninstaller runs, without taking over a different editor.
  ReadRegStr $0 SHCTX "${TC_MD}" ""
  ReadRegStr $1 SHCTX "${TC_CLASSES}\Markdown\shell\open\command" ""
  ${If} $0 == "Markdown"
    ${If} $1 == ""
    ${OrIf} $1 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
    ${OrIf} $1 == '$INSTDIR\${APP_EXECUTABLE_FILENAME} "%1"'
      !insertmacro TypeClubWriteHandler "Markdown"
      WriteRegStr SHCTX "${TC_CLASSES}\Markdown" "" "Markdown"
    ${EndIf}
  ${EndIf}
  ; Set a fallback only for an unregistered extension. Never write UserChoice.
  ReadRegStr $0 HKCR ".md" ""
  ${If} $0 == ""
    WriteRegStr SHCTX "${TC_MD}" "" "${TC_MARKDOWN}"
  ${EndIf}

  ; Respect existing templates and commands from other applications.
  ClearErrors
  EnumRegValue $0 HKCR ".md\ShellNew" 0
  ${If} ${Errors}
    WriteRegStr SHCTX "${TC_MD}\ShellNew" "NullFile" ""
    WriteRegStr SHCTX "${TC_MD}\ShellNew" "TypeClubInstall" "$INSTDIR"
  ${EndIf}
  Pop $1
  Pop $0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro TypeClubRemoveHandler ID
  ReadRegStr $0 SHCTX "${TC_CLASSES}\${ID}" "TypeClubInstall"
  ReadRegStr $1 SHCTX "${TC_CLASSES}\${ID}\shell\open\command" ""
  ${If} $0 == "$INSTDIR"
  ${AndIf} $1 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
    ReadRegStr $0 SHCTX "${TC_MD}" ""
    ${If} $0 == "${ID}"
      DeleteRegValue SHCTX "${TC_MD}" ""
    ${EndIf}
    DeleteRegValue SHCTX "${TC_MD}\OpenWithProgids" "${ID}"
    DeleteRegValue SHCTX "${TC_CLASSES}\${ID}" "TypeClubInstall"
    DeleteRegValue SHCTX "${TC_CLASSES}\${ID}\shell\open\command" ""
    DeleteRegKey /ifempty SHCTX "${TC_CLASSES}\${ID}\shell\open\command"
    DeleteRegKey /ifempty SHCTX "${TC_CLASSES}\${ID}\shell\open"
    DeleteRegKey /ifempty SHCTX "${TC_CLASSES}\${ID}\shell"
    ReadRegStr $0 SHCTX "${TC_CLASSES}\${ID}\DefaultIcon" ""
    ${If} $0 == '"$INSTDIR\resources\file-md.ico",0'
      DeleteRegValue SHCTX "${TC_CLASSES}\${ID}\DefaultIcon" ""
      DeleteRegKey /ifempty SHCTX "${TC_CLASSES}\${ID}\DefaultIcon"
    ${EndIf}
    !if "${ID}" == "${TC_APP}"
      DeleteRegValue SHCTX "${TC_CLASSES}\${ID}\SupportedTypes" ".md"
      DeleteRegKey /ifempty SHCTX "${TC_CLASSES}\${ID}\SupportedTypes"
    !else
      ReadRegStr $0 SHCTX "${TC_CLASSES}\${ID}" ""
      ${If} $0 == "Markdown"
        DeleteRegValue SHCTX "${TC_CLASSES}\${ID}" ""
      ${EndIf}
    !endif
    DeleteRegKey /ifempty SHCTX "${TC_CLASSES}\${ID}"
  ${EndIf}
!macroend

!macro TypeClubUnregisterMarkdown
  Push $0
  Push $1
  !insertmacro TypeClubRemoveHandler "${TC_MARKDOWN}"
  !insertmacro TypeClubRemoveHandler "${TC_APP}"
  !insertmacro TypeClubRemoveHandler "Markdown"
  ReadRegStr $0 SHCTX "${TC_MD}\ShellNew" "TypeClubInstall"
  ${If} $0 == "$INSTDIR"
    DeleteRegValue SHCTX "${TC_MD}\ShellNew" "TypeClubInstall"
    DeleteRegValue SHCTX "${TC_MD}\ShellNew" "NullFile"
    DeleteRegKey /ifempty SHCTX "${TC_MD}\ShellNew"
  ${EndIf}
  DeleteRegKey /ifempty SHCTX "${TC_MD}\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "${TC_MD}"
  Pop $1
  Pop $0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
