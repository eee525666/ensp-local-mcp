@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-elevated-helper.ps1"
set "HELPER_START_RESULT=%ERRORLEVEL%"
if not "%HELPER_START_RESULT%"=="0" (
  echo.
  echo Failed to start the elevated eNSP Local MCP helper.
  pause
)
exit /b %HELPER_START_RESULT%
