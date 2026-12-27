!ifndef BUILD_UNINSTALLER
  !include "nsDialogs.nsh"

  Var DesktopShortcutCheckbox
  Var DesktopShortcutSelected

  !macro customPageAfterChangeDir
    Page custom desktopShortcutPage desktopShortcutPageLeave
  !macroend

  Function desktopShortcutPage
    nsDialogs::Create 1018
    Pop $0
    StrCmp $0 error desktopShortcutPageEnd
    ${NSD_CreateCheckbox} 0 0 100% 12u "Desktop-Verknüpfung erstellen"
    Pop $DesktopShortcutCheckbox
    ${NSD_SetState} $DesktopShortcutCheckbox 1
    nsDialogs::Show
  desktopShortcutPageEnd:
  FunctionEnd

  Function desktopShortcutPageLeave
    ${NSD_GetState} $DesktopShortcutCheckbox $DesktopShortcutSelected
  FunctionEnd
!endif

!macro customInstall
  ${ifNot} ${isUpdated}
  ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "GhostCoreDesktopShortcut"
  ${If} $0 == "1"
  ${AndIf} $oldDesktopLink != $newDesktopLink
    Delete $oldDesktopLink
  ${EndIf}
  ${If} $DesktopShortcutSelected == "1"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "GhostCoreDesktopShortcut" "1"
  ${Else}
    Delete "$newDesktopLink"
    DeleteRegValue SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "GhostCoreDesktopShortcut"
  ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
  ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "GhostCoreDesktopShortcut"
  ${If} $0 == "1"
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${EndIf}
  ${EndIf}
!macroend
