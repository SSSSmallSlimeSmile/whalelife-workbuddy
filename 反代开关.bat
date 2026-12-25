@echo off
chcp 65001 >nul
title WorkBuddy 反代开关
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0反代开关.ps1" %*
echo.
pause
