@echo off
chcp 65001 >nul
title FeatTree
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  [!] 未检测到 Node.js。
  echo      请先安装 Node.js 20 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

echo.
echo  正在启动FeatTree...
echo  关闭本窗口即停止服务。
echo.

node server.js --open

echo.
echo  服务已停止。
pause
