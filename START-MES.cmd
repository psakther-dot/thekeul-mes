@echo off
cd /d "%~dp0"
call npm ci
if errorlevel 1 goto fail
call npm run dev
if errorlevel 1 goto fail
exit /b 0
:fail
pause
exit /b 1
