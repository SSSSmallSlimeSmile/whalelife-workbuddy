@echo off
chcp 65001 >nul
title WorkBuddy 每日签到
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0checkin.ps1"
echo.
pause
