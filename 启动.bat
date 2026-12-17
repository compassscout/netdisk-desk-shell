@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo 首次启动，正在安装依赖，大约 100 MB，只需一次……
  call "%~dp0安装依赖.bat" /auto
  if not exist "node_modules\electron\dist\electron.exe" (
    echo.
    echo 依赖还没装好，请联网后重新双击本文件。
    pause
    exit /b 1
  )
)

start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
exit /b 0