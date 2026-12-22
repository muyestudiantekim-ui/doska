Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!include LogicLib.nsh
Var Update ; 1, если установщик запустила сама Доска (ключ /UPDATE)
Name "Доска"
OutFile "dist\Doska-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Doska"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Doska"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Doska.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Открыть Доску"
!define MUI_FINISHPAGE_TEXT "Ярлык уже на рабочем столе.$\r$\n$\r$\nЧтобы закрепить Доску внизу экрана, откройте её, щёлкните правой кнопкой по значку на панели задач и выберите «Закрепить на панели задач» (Anclar a la barra de tareas)."
!insertmacro MUI_PAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_PRE skipOnUpdate
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Function .onInit
  StrCpy $Update 0
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  ${IfNot} ${Errors}
    StrCpy $Update 1
    SetAutoClose true
  ${EndIf}
FunctionEnd
Function skipOnUpdate
  ${If} $Update == 1
    Abort
  ${EndIf}
FunctionEnd
Function .onInstSuccess
  ${If} $Update == 1
    Exec '"$INSTDIR\Doska.exe" --after-update'
  ${EndIf}
FunctionEnd

; Пока программа открыта, Windows не даёт заменить её файл.
!macro WaitClosed UN
Function ${UN}waitClosed
  StrCpy $1 0
  retry:
  IfFileExists "$INSTDIR\Doska.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\Doska.exe" a
  IfErrors 0 free
  ; Сначала ждём сами до 20 секунд: при обновлении Доска как раз закрывается.
  IntOp $1 $1 + 1
  ${If} $1 <= 40
    Sleep 500
    Goto retry
  ${EndIf}
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Закройте программу «Доска» и нажмите «Повтор»." /SD IDCANCEL IDRETRY retry
  Abort
  free:
  FileClose $0
  done:
FunctionEnd
!macroend
!insertmacro WaitClosed ""
!insertmacro WaitClosed "un."

Section
  Call waitClosed
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "dist\Doska-win32-x64\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${If} $Update == 0 ; при обновлении не возвращаем ярлык, если его убрали
    CreateShortcut "$DESKTOP\Доска.lnk" "$INSTDIR\Doska.exe"
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\Доска.lnk" "$INSTDIR\Doska.exe"
  CreateShortcut "$SMPROGRAMS\Удалить Доску.lnk" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "Доска"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\Doska.exe"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" "$0"
SectionEnd

Section Uninstall
  Call un.waitClosed
  Delete "$DESKTOP\Доска.lnk"
  Delete "$SMPROGRAMS\Доска.lnk"
  Delete "$SMPROGRAMS\Удалить Доску.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  IfFileExists "$APPDATA\Доска\*.*" 0 keep
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Стереть также закладки Доски, историю и прошлые вкладки?$\r$\n$\r$\nЕсли собираетесь поставить программу снова, нажмите «Нет». Закладки в Google Chrome и скачанные файлы останутся в любом случае." /SD IDNO IDNO keep
  RMDir /r "$APPDATA\Доска"
  keep:
SectionEnd
