@echo off
setlocal
set "DBEAVER=%LOCALAPPDATA%\Programs\DBeaverPortable\dbeaver\dbeaver.exe"
if not exist "%DBEAVER%" (
  echo DBeaver not found: "%DBEAVER%"
  pause
  exit /b 1
)
start "" "%DBEAVER%"
