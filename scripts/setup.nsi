Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
Name "Lunaria"
OutFile "${OUTPUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Lunaria"
SetCompressor /FINAL zlib
ShowInstDetails nevershow
ShowUninstDetails nevershow
BrandingText "Lunaria ${VERSION} | 音乐与日常"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "Lunaria"
VIAddVersionKey /LANG=2052 "FileDescription" "Lunaria 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "Lunaria"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_WELCOMEPAGE_TITLE "欢迎使用 Lunaria"
!define MUI_WELCOMEPAGE_TEXT "音乐、歌单、番茄钟和今天的安排，放在同一个温暖的小角落。$\r$\n$\r$\n将为当前用户安装桌面版和网页版入口。已内置音视频组件，无需另装运行环境。$\r$\n$\r$\n如果已打开 Lunaria，请先关闭它。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Lunaria.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开 Lunaria"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "Lunaria 需要 64 位 Windows。"
    Abort
  ${EndIf}
FunctionEnd

Section "Lunaria"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ; A packaging-only extraction mode for running the tests without user registry writes.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/TESTONLY" $1
  IfErrors installShortcuts
    Goto done
  installShortcuts:
    CreateDirectory "$SMPROGRAMS\Lunaria"
    CreateShortcut "$SMPROGRAMS\Lunaria\Lunaria.lnk" "$INSTDIR\Lunaria.exe"
    CreateShortcut "$SMPROGRAMS\Lunaria\Lunaria 网页版.lnk" "$INSTDIR\Lunaria.exe" "--http"
    CreateShortcut "$DESKTOP\Lunaria.lnk" "$INSTDIR\Lunaria.exe"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria" "DisplayName" "Lunaria"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria" "DisplayIcon" "$INSTDIR\Lunaria.exe"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria" "NoModify" 1
    WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria" "NoRepair" 1
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Lunaria\Lunaria.lnk"
  Delete "$SMPROGRAMS\Lunaria\Lunaria 网页版.lnk"
  RMDir "$SMPROGRAMS\Lunaria"
  Delete "$DESKTOP\Lunaria.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lunaria"
  !include "${REMOVE}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
