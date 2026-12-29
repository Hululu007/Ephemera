; 根目录的启动器：打开 release\win-unpacked 里真正的程序。
; 如果旁边有一份 release\win-unpacked.new（新版本），先把它换上再打开；
; 旧版本还在运行的时候换不了，这次照旧打开旧版本，等它关掉以后下次再换。
; 编译：在 build 目录里执行 makensis launcher.nsi（NSIS 3），
; 把生成的 launcher.exe 改名为「浮生缀影录.exe」放到项目根目录。
Unicode true
Name "浮生缀影录"
OutFile "launcher.exe"
Icon "icon.ico"
RequestExecutionLevel user
SilentInstall silent
SetCompress off
VIProductVersion "1.0.0.0"
VIAddVersionKey "ProductName" "浮生缀影录"
VIAddVersionKey "FileDescription" "浮生缀影录"
VIAddVersionKey "FileVersion" "1.0.0"
VIAddVersionKey "LegalCopyright" "AGPL-3.0-only"

!define APP_DIR "release\win-unpacked"
!define APP_EXE "Ephemera.exe"
!define NEW_DIR "release\win-unpacked.new"
!define OLD_DIR "release\win-unpacked.old"

!include "FileFunc.nsh"

Section
  ; 启动器收到的命令行参数原样转给程序
  ${GetParameters} $R0

  ; 上次换下来的旧版本，能删就删掉
  IfFileExists "$EXEDIR\${OLD_DIR}\*.*" 0 +2
    RMDir /r "$EXEDIR\${OLD_DIR}"

  IfFileExists "$EXEDIR\${NEW_DIR}\${APP_EXE}" 0 launch
    IfFileExists "$EXEDIR\${OLD_DIR}\*.*" launch          ; 旧文件夹还删不掉，先不换
    IfFileExists "$EXEDIR\${APP_DIR}\*.*" 0 swap
      ClearErrors
      Rename "$EXEDIR\${APP_DIR}" "$EXEDIR\${OLD_DIR}"
      IfErrors launch                                      ; 程序还开着，文件夹被占用
    swap:
      ClearErrors
      Rename "$EXEDIR\${NEW_DIR}" "$EXEDIR\${APP_DIR}"
      IfErrors 0 +2
        Rename "$EXEDIR\${OLD_DIR}" "$EXEDIR\${APP_DIR}"   ; 没换成，把旧的放回去
      RMDir /r "$EXEDIR\${OLD_DIR}"

  launch:
  IfFileExists "$EXEDIR\${APP_DIR}\${APP_EXE}" found
    MessageBox MB_ICONEXCLAMATION "找不到 ${APP_DIR}\${APP_EXE}。$\n$\n请把它和这个启动器放在一起，或者在这个文件夹里执行 npm run dist:win 重新生成。"
    Quit
  found:
  SetOutPath "$EXEDIR\${APP_DIR}"
  Exec '"$EXEDIR\${APP_DIR}\${APP_EXE}" $R0'
SectionEnd
