@echo off
chcp 65001 >nul
title WorkBuddy 国际版签到
node "%~dp0wb-intl-checkin.mjs" %*
echo.
pause
