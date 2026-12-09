; Hooks for the NSIS installer (the -setup.exe), wired in tauri.conf.json.
;
; The bundler's fileAssociations already list CaretView under "Open with" for .pdf files.
; This adds a direct "Open with CaretView" entry to the right-click menu of every PDF, even
; when another app is the default. SystemFileAssociations is used so the default PDF app is
; left alone. On Windows 11 the entry is under "Show more options" (the classic menu).

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.pdf\shell\CaretView" "" "Open with CaretView"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.pdf\shell\CaretView" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.pdf\shell\CaretView\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\.pdf\shell\CaretView"
!macroend
