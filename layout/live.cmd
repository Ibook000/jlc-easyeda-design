@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || (echo Please install Node.js 20 or newer first. & pause & exit /b 1)
node cli.js sessions
if errorlevel 1 goto fail
set "JLC_LAYOUT_SESSION="
set /p "JLC_LAYOUT_SESSION=Enter the session ID of the open PCB (read-only): "
if not defined JLC_LAYOUT_SESSION exit /b 1
set "DEST=runs\live-%RANDOM%-%RANDOM%"
node cli.js live --out "%DEST%"
if errorlevel 1 goto fail
start "" "%CD%\%DEST%\preview.html"
pause
exit /b 0
:fail
echo Layout preview stopped. See the errors above.
pause
exit /b 1
