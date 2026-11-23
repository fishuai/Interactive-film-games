@echo off
setlocal
title Interactive-film-games Oracle DB
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto :no_node
node tools\db-start.mjs
if errorlevel 1 goto :failed
exit /b 0

:no_node
echo Node.js 18+ was not found.
pause
exit /b 1

:failed
echo.
echo Database start failed.
pause
exit /b 1
