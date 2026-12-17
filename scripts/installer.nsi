Unicode True
!include MUI2.nsh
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
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Section
  SetOutPath "$INSTDIR"
  File /r "../release/HLS Browser-win32-x64/*"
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
  !include "../release/uninstall-files.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
