; CotEditor for Windows - NSIS additions.
; - a DPI-aware wizard, so the text stays sharp on scaled displays
; - "Open with CotEditor" in the Explorer context menu (all file types, HKCU)
; - the cot CLI directory on the user PATH
; The last two are removed again on uninstall.

; electron-builder never writes a <dpiAware> element into the installer
; manifest, so Windows treats the wizard as DPI-unaware and bitmap-stretches
; (i.e. blurs) every page on a scaled display. These directives put the element
; back. This script is compiled for the uninstaller too (with BUILD_UNINSTALLER
; defined), so setup, the options page, and uninstall all get it.
ManifestDPIAware true
ManifestDPIAwareness "PerMonitorV2,system"

!include "WordFunc.nsh"
!insertmacro WordReplace
!insertmacro un.WordReplace

!macro customInstall
  ; Explorer context menu for every file type (per-user)
  WriteRegStr HKCU "Software\Classes\*\shell\CotEditor" "" "Open with CotEditor"
  WriteRegStr HKCU "Software\Classes\*\shell\CotEditor" "Icon" "$INSTDIR\CotEditor.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\CotEditor\command" "" '"$INSTDIR\CotEditor.exe" "%1"'

  ; cot CLI on the user PATH: strip any stale entry, then append (idempotent)
  ReadRegStr $0 HKCU "Environment" "Path"
  ${WordReplace} "$0" ";$INSTDIR\resources\resources\cli" "" "+" $0
  ${WordReplace} "$0" "$INSTDIR\resources\resources\cli;" "" "+" $0
  ${WordReplace} "$0" "$INSTDIR\resources\resources\cli" "" "+" $0
  ${If} $0 == ""
    WriteRegExpandStr HKCU "Environment" "Path" "$INSTDIR\resources\resources\cli"
  ${Else}
    WriteRegExpandStr HKCU "Environment" "Path" "$0;$INSTDIR\resources\resources\cli"
  ${EndIf}
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=5000
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\CotEditor"

  ; drop the CLI dir from PATH
  ReadRegStr $0 HKCU "Environment" "Path"
  ${If} $0 != ""
    ${un.WordReplace} "$0" ";$INSTDIR\resources\resources\cli" "" "+" $0
    ${un.WordReplace} "$0" "$INSTDIR\resources\resources\cli;" "" "+" $0
    ${un.WordReplace} "$0" "$INSTDIR\resources\resources\cli" "" "+" $0
    WriteRegExpandStr HKCU "Environment" "Path" "$0"
    SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=5000
  ${EndIf}
!macroend
