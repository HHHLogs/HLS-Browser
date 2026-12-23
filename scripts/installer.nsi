Unicode True
!include MUI2.nsh
!include FileFunc.nsh
Name "HLS Browser"
OutFile "../release/HLS-Browser-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\HLS Browser"
RequestExecutionLevel user
SetCompressor zlib
!define MUI_ICON "../ui/generated/app.ico"
!define MUI_UNICON "../ui/generated/app.ico"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\HLSBrowser"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\HLS Browser.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Function .onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/HLSPID=" $1
  IfErrors done
  System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r1) p.r2'
  StrCmp $2 0 done
  System::Call 'kernel32::WaitForSingleObject(p r2, i 60000) i.r3'
  System::Call 'kernel32::CloseHandle(p r2)'
  StrCmp $3 0 done
  MessageBox MB_OK|MB_ICONSTOP "Закройте HLS Browser и повторите установку."
  Abort
  done:
FunctionEnd

Section
  SetOutPath "$INSTDIR"
  File /r "..\release\HLS Browser-win32-x64\*"
  ; Advertise protocol support. The user chooses defaults in Windows Settings.
  WriteRegStr HKCU "Software\Classes\HLSBrowser.Url" "" "HLS Browser URL"
  WriteRegStr HKCU "Software\Classes\HLSBrowser.Url" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\HLSBrowser.Url\DefaultIcon" "" "$INSTDIR\HLS Browser.exe,0"
  WriteRegStr HKCU "Software\Classes\HLSBrowser.Url\shell\open\command" "" '"$INSTDIR\HLS Browser.exe" -- "%1"'
  WriteRegStr HKCU "Software\HLSBrowser\Capabilities" "ApplicationName" "HLS Browser"
  WriteRegStr HKCU "Software\HLSBrowser\Capabilities" "ApplicationDescription" "HLS Browser"
  WriteRegStr HKCU "Software\HLSBrowser\Capabilities" "ApplicationIcon" "$INSTDIR\HLS Browser.exe,0"
  WriteRegStr HKCU "Software\HLSBrowser\Capabilities\URLAssociations" "http" "HLSBrowser.Url"
  WriteRegStr HKCU "Software\HLSBrowser\Capabilities\URLAssociations" "https" "HLSBrowser.Url"
  WriteRegStr HKCU "Software\RegisteredApplications" "HLSBrowser" "Software\HLSBrowser\Capabilities"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\HLS Browser.lnk" "$INSTDIR\HLS Browser.exe" "" "$INSTDIR\HLS Browser.exe" 0
  CreateShortcut "$SMPROGRAMS\HLS Browser.lnk" "$INSTDIR\HLS Browser.exe" "" "$INSTDIR\HLS Browser.exe" 0
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${HLSVERSION}"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "HLS Browser"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$INSTDIR\HLS Browser.exe,0"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\HLS Browser.lnk"
  Delete "$SMPROGRAMS\HLS Browser.lnk"
  DeleteRegValue HKCU "Software\RegisteredApplications" "HLSBrowser"
  DeleteRegKey HKCU "Software\HLSBrowser\Capabilities"
  DeleteRegKey HKCU "Software\Classes\HLSBrowser.Url"
  DeleteRegKey HKCU "${APPKEY}"
  !include "..\release\uninstall-files.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
