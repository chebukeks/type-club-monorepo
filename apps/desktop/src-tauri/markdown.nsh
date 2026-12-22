; Register an Open With candidate without replacing the user's default editor.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\TypeClubPreview.Markdown" "" "Markdown - Type Club Preview"
  WriteRegStr SHCTX "Software\Classes\TypeClubPreview.Markdown\DefaultIcon" "" '"$INSTDIR\file-md.ico",0'
  WriteRegStr SHCTX "Software\Classes\TypeClubPreview.Markdown\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "TypeClubPreview.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "TypeClubPreview.Markdown" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode != 1
    DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "TypeClubPreview.Markdown"
    DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "TypeClubPreview.Markdown"
    DeleteRegKey SHCTX "Software\Classes\TypeClubPreview.Markdown"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
!macroend
