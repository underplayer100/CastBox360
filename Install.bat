@echo off
title CastBox360 - install
cd /d "%~dp0"
python --version >nul 2>&1 || (echo Python is missing. Get it from https://www.python.org/downloads/ and tick "Add python.exe to PATH". & pause & exit /b 1)
python -m pip install -r pc\requirements.txt ziglang pillow || (echo The install failed, check your internet connection. & pause & exit /b 1)
python xbox\build.py || (echo The Xbox program could not be built. & pause & exit /b 1)
echo.
echo All good. Now copy the folder xbox\Cast to your Xbox 360.
pause
