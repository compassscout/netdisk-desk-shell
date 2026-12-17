@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo 使用国内镜像安装 Electron 运行时……
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/

where node >nul 2>nul
if errorlevel 1 (
  echo 没有检测到 Node.js，请先安装 Node.js 18 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

call npm install --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo 安装失败：检查网络后重试。
  pause
  exit /b 1
)

echo.
echo 依赖安装完成，双击「启动.bat」即可运行。
if /i not "%~1"=="/auto" pause