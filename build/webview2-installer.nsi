Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
!include "WinVer.nsh"

!ifndef APP_VERSION
  !error "Use scripts/build-installer.ps1 to compile this installer."
!endif
Name "UNIQUE LAUNCHER"
OutFile "${OUTPUT_EXE}"
InstallDir "$LOCALAPPDATA\Programs\UNIQUE LAUNCHER"
InstallDirRegKey HKCU "Software\UNIQUE LAUNCHER\Installer" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
Icon "${APP_ICON}"
UninstallIcon "${APP_ICON}"
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "UNIQUE LAUNCHER"
VIAddVersionKey /LANG=1033 "FileDescription" "UNIQUE LAUNCHER Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "UNIQUE LAUNCHER"
!define MUI_ABORTWARNING
!define MUI_ICON "${APP_ICON}"
!define MUI_UNICON "${APP_ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\UNIQUE LAUNCHER.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "Spanish"

Function CheckWebView
  StrCpy $1 ""
  ReadRegStr $1 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $1 == ""
    SetRegView 32
    ReadRegStr $1 HKLM "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
    SetRegView lastused
  ${EndIf}
  ${If} $1 == "0.0.0.0"
    StrCpy $1 ""
  ${EndIf}
FunctionEnd

Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "UNIQUE LAUNCHER requires 64-bit Windows."
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "UNIQUE LAUNCHER requires Windows 10 or newer."
    Abort
  ${EndIf}
FunctionEnd

; A folder may have the same title. Test the actual target instead.
!macro WaitForLauncher
  StrCpy $2 50
  retry_lock:
    IfFileExists "$INSTDIR\UNIQUE LAUNCHER.exe" 0 unlocked
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\UNIQUE LAUNCHER.exe", i 0x40000000, i 7, p 0, i 3, i 128, p 0) p.r0 ?e'
    Pop $1
    ${If} $0 != -1
      System::Call 'kernel32::CloseHandle(p r0)'
      Goto unlocked
    ${EndIf}
    ${If} $1 != 32
    ${AndIf} $1 != 33
      Goto locked
    ${EndIf}
    Sleep 200
    IntOp $2 $2 - 1
    IntCmp $2 0 locked locked retry_lock
  locked:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Finish Minecraft, save pending changes and close UNIQUE LAUNCHER before retrying." /SD IDCANCEL IDRETRY reset_lock
    Abort
  reset_lock:
    StrCpy $2 50
    Goto retry_lock
  unlocked:
!macroend

Function RequestLauncherExit
  IfSilent done
  StrCpy $3 0
  scan:
    System::Call 'user32::FindWindowExW(p 0, p r3, p 0, w "UNIQUE LAUNCHER") p.r3'
    StrCmp $3 0 done
    System::Call 'user32::GetWindowThreadProcessId(p r3, *i .r4)'
    System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r4) p.r5'
    StrCmp $5 0 scan
    System::Call 'kernel32::QueryFullProcessImageNameW(p r5, i 0, w .r6, *i ${NSIS_MAX_STRLEN}) i.r7'
    System::Call 'kernel32::CloseHandle(p r5)'
    StrCmp $7 0 scan
    StrCmp $6 "$INSTDIR\UNIQUE LAUNCHER.exe" 0 scan
    MessageBox MB_OKCANCEL|MB_ICONQUESTION "Закрыть лаунчер и продолжить? / Close UNIQUE Launcher and continue?" IDOK confirmed
    Abort
  confirmed:
    ; Revalidate identity after the user has responded. Never terminate a process.
    System::Call 'user32::GetWindowThreadProcessId(p r3, *i .r8)'
    StrCmp $8 $4 0 blocked
    System::Call 'user32::GetPropW(p r3, w "Unique.SafeExit.v1") p.r8'
    StrCmp $8 1 modern
    ClearErrors
    ${GetFileVersion} "$INSTDIR\UNIQUE LAUNCHER.exe" $8
    IfErrors blocked
    StrCmp $8 "1.1.0.0" 0 blocked
    ClearErrors
    ExecWait '"$PLUGINSDIR\apply.exe" --idle "$INSTDIR" $4' $7
    IfErrors blocked
    StrCmp $7 0 send blocked
  modern:
    System::Call 'user32::SetPropW(p r3, w "Unique.ExitRequested.v1", p 1) i.r7'
    StrCmp $7 0 blocked
  send:
    System::Call 'user32::GetWindowThreadProcessId(p r3, *i .r8)'
    StrCmp $8 $4 0 blocked
    System::Call 'user32::PostMessageW(p r3, i 16, p 0, p 0) i.r7'
    StrCmp $7 0 blocked
    System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r4) p.r5'
    StrCmp $5 0 done
    System::Call 'kernel32::WaitForSingleObject(p r5, i 12000) i.r7'
    System::Call 'kernel32::CloseHandle(p r5)'
    StrCmp $7 0 done
  blocked:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Не удалось безопасно закрыть лаунчер. Завершите игру и повторите. / Finish the game or close the launcher manually, then retry." IDRETRY retry_exit
    Abort
  retry_exit:
    StrCpy $3 0
    Goto scan
  done:
FunctionEnd

Section "UNIQUE LAUNCHER" SEC_MAIN
  Call CheckWebView
  ${If} $1 == ""
    MessageBox MB_YESNO|MB_ICONQUESTION "Microsoft Edge WebView2 Runtime is required. Install it now? Internet access is needed." /SD IDNO IDYES install_runtime
    Abort
    install_runtime:
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File /oname=WebView2Setup.exe "${WEBVIEW_BOOTSTRAPPER}"
    ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $0
    Call CheckWebView
    ${If} $1 == ""
      MessageBox MB_ICONSTOP "WebView2 Runtime was not installed. Install it from Microsoft, then run Setup again."
      Abort
    ${EndIf}
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=apply.exe "${APPLY_EXE}"
  SetOutPath "$PLUGINSDIR\payload"
  ClearErrors
  File /r "${APP_DIR}\*"
  WriteUninstaller "$PLUGINSDIR\payload\uninstaller.exe"
  IfErrors stage_error
  CreateDirectory "$INSTDIR"
  Call RequestLauncherExit
  !insertmacro WaitForLauncher
  SetOutPath "$PLUGINSDIR"
  ClearErrors
  ExecWait '"$PLUGINSDIR\apply.exe" "$PLUGINSDIR\payload" "$INSTDIR"' $0
  IfErrors stage_error
  StrCmp $0 0 installed
  stage_error:
    SetErrorLevel 1
    MessageBox MB_ICONSTOP "Update failed. Check free space and file locks. Keep any .unique-update-* recovery folder in the installation directory." /SD IDOK
    Abort
  installed:
  SetOutPath "$INSTDIR"
  CreateDirectory "$SMPROGRAMS\UNIQUE LAUNCHER"
  CreateShortcut "$SMPROGRAMS\UNIQUE LAUNCHER\Uninstall UNIQUE LAUNCHER.lnk" "$INSTDIR\uninstaller.exe"
  CreateShortcut "$SMPROGRAMS\UNIQUE LAUNCHER\UNIQUE LAUNCHER.lnk" "$INSTDIR\UNIQUE LAUNCHER.exe" "" "$INSTDIR\UNIQUE LAUNCHER.exe" 0
  CreateShortcut "$DESKTOP\UNIQUE LAUNCHER.lnk" "$INSTDIR\UNIQUE LAUNCHER.exe" "" "$INSTDIR\UNIQUE LAUNCHER.exe" 0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  WriteRegStr HKCU "Software\UNIQUE LAUNCHER\Installer" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2" "DisplayName" "UNIQUE LAUNCHER"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2" "DisplayIcon" '$\"$INSTDIR\UNIQUE LAUNCHER.exe$\",0'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2" "UninstallString" '$\"$INSTDIR\uninstaller.exe$\"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2" "NoRepair" 1
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  ${IfNot} ${Errors}
    Exec '"$INSTDIR\UNIQUE LAUNCHER.exe"'
  ${EndIf}
SectionEnd

Section "Uninstall"
  !insertmacro WaitForLauncher
  ; Exact packaged files only. No recursive deletion of the install directory
  ; and no deletion of AppData accounts, instances, skins or worlds.
  !include "${UNINSTALL_MANIFEST}"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$INSTDIR\uninstaller.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\UNIQUE LAUNCHER.lnk"
  Delete "$SMPROGRAMS\UNIQUE LAUNCHER\UNIQUE LAUNCHER.lnk"
  Delete "$SMPROGRAMS\UNIQUE LAUNCHER\Uninstall UNIQUE LAUNCHER.lnk"
  RMDir "$SMPROGRAMS\UNIQUE LAUNCHER"
  DeleteRegKey HKCU "Software\UNIQUE LAUNCHER\Installer"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2"
SectionEnd
