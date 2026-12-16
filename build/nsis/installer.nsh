; ClassAct's Windows installer: its pages and wording, on top of
; electron-builder's assisted installer (electron-builder.config.cjs, nsis.include).
;
;   Welcome  ->  Shortcuts  ->  Installing  ->  Finished ("Open ClassAct now")
;
; There is no "who is this for" or folder question: ClassAct installs for
; the current Windows account, without administrator rights, in
; %LOCALAPPDATA%\Programs\ClassAct, and an existing installation is
; updated where it is (for everyone, if an earlier version was installed
; that way). Updates that ClassAct runs itself (--updated) skip every page.
; User data lives in %APPDATA%\ClassAct and is never touched.
;
; electron-builder compiles with warnings as errors, and builds the
; uninstaller in a separate pass (BUILD_UNINSTALLER), so anything only the
; installer uses is declared only for the installer.

!include nsDialogs.nsh
!include LogicLib.nsh
!include "${__FILEDIR__}\shell-shortcuts.nsh"

!ifndef BUILD_UNINSTALLER
  Var ClassActDesktopShortcut
  Var ClassActDesktopCheckbox
!endif

; Keep an existing installation where it is; otherwise this account only.
!macro customInstallMode
  ${if} $hasPerMachineInstallation == "1"
  ${andIf} $hasPerUserInstallation == "0"
    StrCpy $isForceMachineInstall "1"
  ${else}
    StrCpy $isForceCurrentInstall "1"
  ${endIf}
!macroend

!macro customInit
  ; A silent install (/S) keeps the default: a desktop shortcut.
  StrCpy $ClassActDesktopShortcut ${BST_CHECKED}
!macroend

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TITLE "Welcome to ClassAct"
  !define MUI_WELCOMEPAGE_TEXT "This installs ClassAct ${VERSION} on this computer.$\r$\n$\r$\nClassAct is free, independent software for planning class actions. Your campaigns, documents and settings stay on this computer: installing, updating or removing ClassAct never deletes them.$\r$\n$\r$\nClassAct installs for your Windows account and does not need administrator rights.$\r$\n$\r$\nClick Next to continue."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customPageAfterChangeDir
  Page custom ClassActShortcutsShow ClassActShortcutsLeave

  Function ClassActShortcutsShow
    ${if} ${isUpdated}
      Abort
    ${endIf}
    !insertmacro MUI_HEADER_TEXT "Shortcuts" "Choose where you would like to open ClassAct from."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0 0 100% 20u "ClassAct is added to the Start menu. You can also have a shortcut on your desktop."
    Pop $0
    ${NSD_CreateCheckbox} 0 30u 100% 12u "Create a &desktop shortcut"
    Pop $ClassActDesktopCheckbox
    ${NSD_SetState} $ClassActDesktopCheckbox $ClassActDesktopShortcut
    ${NSD_CreateLabel} 0 -30u 100% 30u "ClassAct will be installed in:$\r$\n$INSTDIR"
    Pop $0
    SetCtlColors $0 808080 transparent
    ; The next step installs: say so on the button.
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^InstallBtn)"
    nsDialogs::Show
  FunctionEnd

  Function ClassActShortcutsLeave
    ${NSD_GetState} $ClassActDesktopCheckbox $ClassActDesktopShortcut
  FunctionEnd
!macroend

!macro customInstall
  ; electron-builder has just created the shortcuts. Updates keep whatever
  ; the person did with them, so only a first installation is changed here.
  ${ifNot} ${isUpdated}
  ${andIf} $ClassActDesktopShortcut == ${BST_UNCHECKED}
    Delete "$newDesktopLink"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endIf}
!macroend

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_TITLE "ClassAct is installed"
  ; Short enough to end above the "Open ClassAct now" checkbox.
  !define MUI_FINISHPAGE_TEXT "ClassAct ${VERSION} is ready. Open it at any time from the Start menu.$\r$\n$\r$\nYour data stays in your Windows user folder: updates and uninstalling never remove it."
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Open ClassAct now"
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Remove ClassAct"
  !define MUI_WELCOMEPAGE_TEXT "This removes the ClassAct application from this computer.$\r$\n$\r$\nYour campaigns, documents, settings and workspace identity are kept in your Windows user folder (AppData\Roaming\ClassAct). Reinstalling ClassAct picks them up again. To remove them as well, delete that folder after uninstalling.$\r$\n$\r$\nClick Next to continue."
  !insertmacro MUI_UNPAGE_WELCOME
!macroend
