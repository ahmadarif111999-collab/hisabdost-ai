@echo off
setlocal
chcp 65001 >nul
title FRIDAY - Local assistant
"%LOCALAPPDATA%\Programs\Python\Python313\python.exe" -I -B -X utf8 "%~dp0Friday.py"
if errorlevel 1 pause
endlocal
