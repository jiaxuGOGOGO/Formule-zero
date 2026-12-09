@echo off
cd /d "%~dp0"

echo === Q18 Playtest ===
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js not found. Install from https://nodejs.org/
    pause
    exit /b 1
)

echo Building...
call node tools\build.js
if errorlevel 1 (
    echo Build failed.
    pause
    exit /b 1
)
echo Build OK.
echo.
echo Starting server... Press Ctrl+C to stop.
echo.

call node tools\serve.js

echo.
echo Server stopped.
pause
