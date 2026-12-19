; Offline, unsigned x64 per-user review installer for an already linked Tauri app.
; App Only: makensis -DROOT=... -DBIN=... -DOUTPUT=... windows-app-only.nsi
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "FileFunc.nsh"
!ifndef ROOT
!error "-DROOT is required"
!endif
!ifndef BIN
!error "-DBIN is required"
!endif
!ifndef OUTPUT
!error "-DOUTPUT is required"
!endif
!define PRODUCT "Instant TeX Preview App Only"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\InstantTeXReviewAppOnly"
!define WV2 "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Name "${PRODUCT} 1.1.1"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Instant TeX Preview App Only"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16
Icon "${ROOT}/assets/icon.ico"
UninstallIcon "${ROOT}/assets/icon.ico"
VIProductVersion 1.1.1.0
VIAddVersionKey "ProductName" "Instant TeX Preview App Only"
VIAddVersionKey "ProductVersion" "1.1.1"
VIAddVersionKey "FileVersion" "1.1.1.0"
VIAddVersionKey "FileDescription" "Instant TeX x64 per-user setup"
VIAddVersionKey "LegalCopyright" "Project authors; see included licenses"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
LangString WindowsRequired ${LANG_ENGLISH} "This build requires 64-bit Windows 10 or 11."
LangString RuntimeNotice ${LANG_ENGLISH} "WebView2 Evergreen Runtime was not detected. If it is missing, get it from the official Microsoft Edge WebView2 download page before opening the editor. Setup will continue offline."
Function .onInit
 SetShellVarContext current
 ; Keep this flavor in its own location even with /D.
 StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Instant TeX Preview App Only"
 ${IfNot} ${RunningX64}
  MessageBox MB_ICONSTOP|MB_OK "$(WindowsRequired)" /SD IDOK
  Abort
 ${EndIf}
 ${IfNot} ${AtLeastWin10}
  MessageBox MB_ICONSTOP|MB_OK "$(WindowsRequired)" /SD IDOK
  Abort
 ${EndIf}
 ; Official Evergreen registration: HKLM 32-bit view or HKCU. Nonstandard enterprise installations still work.
 SetRegView 32
 ReadRegStr $0 HKLM "${WV2}" "pv"
 ${If} $0 == ""
 ${OrIf} $0 == "0.0.0.0"
  ReadRegStr $0 HKCU "${WV2}" "pv"
 ${EndIf}
 SetRegView 64
 ${If} $0 == ""
 ${OrIf} $0 == "0.0.0.0"
  ReadRegStr $0 HKCU "${WV2}" "pv"
 ${EndIf}
 ${If} $0 == ""
 ${OrIf} $0 == "0.0.0.0"
  MessageBox MB_ICONINFORMATION|MB_OK "$(RuntimeNotice)" /SD IDOK
 ${EndIf}
FunctionEnd
Section "Instant TeX (App Only)" Main
 SectionIn RO
 SetOutPath "$INSTDIR"
 File /oname=InstantTeX.exe "${BIN}/instant-tex-tauri.exe"
 File "${BIN}/WebView2Loader.dll"
 File /oname=INSTALL-APP-ONLY.txt "${ROOT}/docs/INSTALL-APP-ONLY.txt"
 SetOutPath "$INSTDIR\notices"
 File "${ROOT}/src-tauri/app-only-notices/*.txt"
 File "${ROOT}/src-tauri/notices/WEBVIEW2-SDK-LICENSE.txt"
 File "${ROOT}/src-tauri/notices/WEBVIEW2-SDK-NOTICE.txt"
 File "${ROOT}/src-tauri/notices/INTER-LICENSE.txt"
 File "${ROOT}/src-tauri/notices/LUCIDE-LICENSE.txt"
 File "${ROOT}/src-tauri/notices/PDFJS-LICENSE.txt"
 File /oname=INFR.txt "${ROOT}/AUTOCOMPLETE-INFR-LICENSE.txt"
 File /oname=Instant-TeX-LICENSE.txt "${ROOT}/LICENSE"
 SetOutPath "$INSTDIR"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateDirectory "$SMPROGRAMS\Instant TeX Preview App Only"
 CreateShortcut "$SMPROGRAMS\Instant TeX Preview App Only\Instant TeX Preview App Only.lnk" "$INSTDIR\InstantTeX.exe"
 CreateShortcut "$SMPROGRAMS\Instant TeX Preview App Only\Read me.lnk" "$INSTDIR\INSTALL-APP-ONLY.txt"
 WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Instant TeX Preview App Only (x64)"
 WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "1.1.1"
 WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\InstantTeX.exe,0"
 WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
 WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
 WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
 WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
 WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd
Section -RegisterSize
 ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
 WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" $0
SectionEnd
Function un.onInit
 SetShellVarContext current
 SetRegView 64
FunctionEnd
Section Uninstall
 ; Deliberately no recursive removal. User files and the workspace are never touched.
 Delete "$SMPROGRAMS\Instant TeX Preview App Only\Instant TeX Preview App Only.lnk"
 Delete "$SMPROGRAMS\Instant TeX Preview App Only\Read me.lnk"
 RMDir "$SMPROGRAMS\Instant TeX Preview App Only"
 Delete "$INSTDIR\InstantTeX.exe"
 Delete "$INSTDIR\WebView2Loader.dll"
 Delete "$INSTDIR\INSTALL-APP-ONLY.txt"
 Delete "$INSTDIR\INSTALL-APP-ONLY-RU.txt"
 Delete "$INSTDIR\notices\APP-ONLY-TOOLS.txt"
 Delete "$INSTDIR\notices\UI-COMPONENT-LICENSES.txt"
 Delete "$INSTDIR\notices\WEBVIEW2-SDK-LICENSE.txt"
 Delete "$INSTDIR\notices\WEBVIEW2-SDK-NOTICE.txt"
 Delete "$INSTDIR\notices\Instant-TeX-LICENSE.txt"
 Delete "$INSTDIR\notices\INFR.txt"
 Delete "$INSTDIR\notices\INTER-LICENSE.txt"
 Delete "$INSTDIR\notices\LUCIDE-LICENSE.txt"
 Delete "$INSTDIR\notices\PDFJS-LICENSE.txt"
 RMDir "$INSTDIR\notices"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
 DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
