@echo off
title CastBox360 - install
cd /d "%~dp0"
python --version >nul 2>&1 || (echo Python is missing. Get it from https://www.python.org/downloads/ and tick "Add python.exe to PATH". & pause & exit /b 1)
echo Installing, this takes a minute or two...
python -m pip install -q -r pc\requirements.txt ziglang pillow || (echo The install failed, check your internet connection. & pause & exit /b 1)
python xbox\build.py --copy || (echo Something went wrong, see the message above. & pause & exit /b 1)
pause
