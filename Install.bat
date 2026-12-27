@echo off
title CastBox360 - install
cd /d "%~dp0"
set "PY=Python is missing. Get it from https://www.python.org/downloads/ and tick "Add python.exe to PATH"."
set "GO=Installing, this takes a minute or two..."
set "NET=The install failed, check your internet connection."
set "BAD=Something went wrong, see the message above."
for /f %%l in ('powershell -NoProfile -Command "(Get-UICulture).TwoLetterISOLanguageName"') do if "%%l"=="fr" (
  set "PY=Python manque. Prends-le sur https://www.python.org/downloads/ et coche "Add python.exe to PATH"."
  set "GO=Installation, une minute ou deux..."
  set "NET=L'installation a rate, regarde ta connexion internet."
  set "BAD=Il y a eu un probleme, lis le message au-dessus."
)
python --version >nul 2>&1 || (echo %PY% & pause & exit /b 1)
echo %GO%
python -m pip install -q -r pc\requirements.txt ziglang pillow cryptography || (echo %NET% & pause & exit /b 1)
python xbox\build.py --copy || (echo %BAD% & pause & exit /b 1)
pause
