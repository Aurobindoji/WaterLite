; The sewer program beside the water program, which the installer itself looks after.
!define SEWER_EXE "waterlite-sewer.exe"
!define SEWER_NAME "${PRODUCTNAME} Sewer"

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${SEWER_EXE}" "${SEWER_NAME}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; An update leaves shortcuts alone, but one from a version without the sewer program has to make its shortcuts once
  ReadRegStr $R5 SHCTX "${UNINSTKEY}" "SewerShortcuts"
  ${If} $NoShortcutMode <> 1
    ${If} $UpdateMode <> 1
    ${OrIf} $R5 != "1"
      CreateShortcut "$SMPROGRAMS\${SEWER_NAME}.lnk" "$INSTDIR\${SEWER_EXE}" "" "$INSTDIR\sewer.ico"
      ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
        CreateShortcut "$DESKTOP\${SEWER_NAME}.lnk" "$INSTDIR\${SEWER_EXE}" "" "$INSTDIR\sewer.ico"
      ${EndIf}
      WriteRegStr SHCTX "${UNINSTKEY}" "SewerShortcuts" "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${SEWER_EXE}" "${SEWER_NAME}"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$SMPROGRAMS\${SEWER_NAME}.lnk"
    Delete "$DESKTOP\${SEWER_NAME}.lnk"
  ${EndIf}
!macroend
