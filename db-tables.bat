@echo off
setlocal
title Interactive-film-games DB Tables
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto :no_node
node tools\db.mjs tables
echo.
pause
exit /b 0

:no_node
echo Node.js 18+ was not found.
pause
exit /b 1
