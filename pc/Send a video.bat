@echo off
title CastBox360 - send a video
cd /d "%~dp0"
python send_video.py %1
pause
