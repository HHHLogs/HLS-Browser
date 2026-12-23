@echo off
rem ASCII only: Russian text lives in UTF-8 files next to the scripts.
setlocal
title HLS Browser
cd /d "%~dp0"
chcp 65001 >nul
node -e "const [a,b]=process.versions.node.split('.');process.exit(a>22||(a==22&&b>=13)?0:1)" >nul 2>nul
if errorlevel 1 goto nonode
node "scripts\menu.mjs"
if errorlevel 1 goto stopped
exit /b 0

:nonode
type "scripts\no-node.txt"
pause
exit /b 1

:stopped
pause
exit /b 1
