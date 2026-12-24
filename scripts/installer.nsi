Unicode True
!include MUI2.nsh
!include FileFunc.nsh
!include LogicLib.nsh
Name "HLS Browser"
OutFile "../release/HLS-Browser-Setup-x64.exe"
; The checks build a copy that installs a toy program next to itself.
!ifdef HLSPROBE
  InstallDir "$EXEDIR\probe"
!else
  InstallDir "$LOCALAPPDATA\Programs\HLS Browser"
!endif
; Without "ignore" in the question about a file that cannot be written.
AllowSkipFiles off
RequestExecutionLevel user
SetCompressor zlib
!define MUI_ICON "../ui/generated/app.ico"
!define MUI_UNICON "../ui/generated/app.ico"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\HLSBrowser"
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipWhenUpdating
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\HLS Browser.exe"
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipWhenUpdating
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

; The release menu reads these before it publishes the file.
!ifndef HLSBUILD
  !define HLSBUILD "local"
!endif
!searchparse "${HLSVERSION}-" "" HLSNUMBER "-"
VIProductVersion "${HLSNUMBER}.0"
VIAddVersionKey /LANG=${LANG_RUSSIAN} "ProductName" "HLS Browser"
VIAddVersionKey /LANG=${LANG_RUSSIAN} "FileDescription" "HLS Browser Setup"
VIAddVersionKey /LANG=${LANG_RUSSIAN} "CompanyName" "HLS"
VIAddVersionKey /LANG=${LANG_RUSSIAN} "LegalCopyright" "HLS"
VIAddVersionKey /LANG=${LANG_RUSSIAN} "FileVersion" "${HLSNUMBER}"
VIAddVersionKey /LANG=${LANG_RUSSIAN} "ProductVersion" "${HLSVERSION}"
VIAddVersionKey /LANG=${LANG_RUSSIAN} "Comments" "${HLSBUILD}"

; 1 when the browser itself started the update: only the progress is shown,
; and the browser opens again at the end.
Var Updating
Var Failed
Var From
Var To

Function SkipWhenUpdating
  ${If} $Updating = 1
    Abort
  ${EndIf}
FunctionEnd

; Renames $From to $To. A just closed browser or an antivirus may hold a file
; for a moment, so it tries for ten seconds.
Function Move
  StrCpy $R9 0
  ${Do}
    ClearErrors
    Rename "$From" "$To"
    ${IfNot} ${Errors}
      Return
    ${EndIf}
    Sleep 250
    IntOp $R9 $R9 + 1
  ${LoopUntil} $R9 >= 40
  StrCpy $Failed 1
FunctionEnd

; Puts the unpacked files in place, the previous ones go to "$INSTDIR.old".
Function PutNew
  StrCpy $Failed 0
  FindFirst $R0 $R1 "$INSTDIR.new\*"
  ${DoWhile} $R1 != ""
    ${If} $R1 != "."
    ${AndIf} $R1 != ".."
      ${If} ${FileExists} "$INSTDIR\$R1"
        StrCpy $From "$INSTDIR\$R1"
        StrCpy $To "$INSTDIR.old\$R1"
        Call Move
      ${EndIf}
      ${If} $Failed = 0
        StrCpy $From "$INSTDIR.new\$R1"
        StrCpy $To "$INSTDIR\$R1"
        Call Move
      ${EndIf}
      ${If} $Failed = 1
        ${ExitDo}
      ${EndIf}
    ${EndIf}
    FindNext $R0 $R1
  ${Loop}
  FindClose $R0
FunctionEnd

; Returns the previous files after a failure in the middle.
Function PutBack
  FindFirst $R0 $R1 "$INSTDIR.old\*"
  ${DoWhile} $R1 != ""
    ${If} $R1 != "."
    ${AndIf} $R1 != ".."
      ${If} ${FileExists} "$INSTDIR\$R1"
        StrCpy $From "$INSTDIR\$R1"
        StrCpy $To "$INSTDIR.new\$R1"
        Call Move
      ${EndIf}
      StrCpy $From "$INSTDIR.old\$R1"
      StrCpy $To "$INSTDIR\$R1"
      Call Move
    ${EndIf}
    FindNext $R0 $R1
  ${Loop}
  FindClose $R0
FunctionEnd

; The previous version is whole: remove what was unpacked and open it again.
Function KeepPrevious
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR.new"
  RMDir "$INSTDIR.old"
  ${If} $Updating = 1
  ${AndIf} ${FileExists} "$INSTDIR\HLS Browser.exe"
    Exec '"$INSTDIR\HLS Browser.exe"'
  ${EndIf}
FunctionEnd

Function .onInstFailed
  Call KeepPrevious
FunctionEnd

Function .onInstSuccess
  ${If} $Updating = 1
    Exec '"$INSTDIR\HLS Browser.exe"'
  ${EndIf}
FunctionEnd

Function .onInit
  StrCpy $Updating 0
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/HLSUPDATE" $1
  ${IfNot} ${Errors}
    StrCpy $Updating 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $0 "/HLSPID=" $1
  IfErrors done
  System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r1) p.r2'
  StrCmp $2 0 done
  System::Call 'kernel32::WaitForSingleObject(p r2, i 60000) i.r3'
  System::Call 'kernel32::CloseHandle(p r2)'
  StrCmp $3 0 done
  MessageBox MB_OK|MB_ICONSTOP "Закройте HLS Browser и повторите установку." /SD IDOK
  Abort
  done:
FunctionEnd

Section
  ${If} $Updating = 1
    SetAutoClose true
  ${EndIf}
  ; Everything is unpacked next to the program first, the replacement itself
  ; takes a moment. Whatever fails, a whole program remains.
  RMDir /r "$INSTDIR.new"
  RMDir /r "$INSTDIR.old"
  SetOutPath "$INSTDIR.new"
  File /r "..\release\HLS Browser-win32-x64\*"
  ; A current folder cannot be renamed.
  SetOutPath "$TEMP"
  CreateDirectory "$INSTDIR"
  CreateDirectory "$INSTDIR.old"
  Call PutNew
  ${If} $Failed = 1
    Call PutBack
    MessageBox MB_OK|MB_ICONEXCLAMATION "Новая версия не установлена: файлы HLS Browser заняты. Прежняя версия на месте. Закройте HLS Browser и попробуйте ещё раз." /SD IDOK
    Call KeepPrevious
    SetErrorLevel 2
    Quit
  ${EndIf}
  RMDir "$INSTDIR.new"
  RMDir /r "$INSTDIR.old"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
!ifndef HLSPROBE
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
  CreateShortcut "$DESKTOP\HLS Browser.lnk" "$INSTDIR\HLS Browser.exe" "" "$INSTDIR\HLS Browser.exe" 0
  CreateShortcut "$SMPROGRAMS\HLS Browser.lnk" "$INSTDIR\HLS Browser.exe" "" "$INSTDIR\HLS Browser.exe" 0
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${HLSVERSION}"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "HLS Browser"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$INSTDIR\HLS Browser.exe,0"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
!endif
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
