@echo off
setlocal
title Interactive-film-games DB Setup
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto :no_node

echo.
echo WARNING: this drops and recreates all FMV_* tables.
echo Run it only on a new local database.
echo.
set /p CONFIRM=Type YES to continue: 
if /I not "%CONFIRM%"=="YES" (
  echo Cancelled.
  pause
  exit /b 0
)

node tools\db-setup.mjs
if errorlevel 1 goto :failed
exit /b 0

:no_node
echo Node.js 18+ was not found.
pause
exit /b 1

:failed
echo.
echo Schema setup failed.
pause
exit /b 1
