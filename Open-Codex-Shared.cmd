@echo off
setlocal
set "ROOT=%~dp0."
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -File "%ROOT%\pc\open-shared-codex.ps1"
if errorlevel 1 (
 echo.
 echo Startup failed. Press a key to close.
 pause
)
