@echo off
chcp 65001 >nul
title WL Buddy 积分插件 一键安装
where node >nul 2>nul || (echo 没装 Node.js，请先安装 Node 20 或更高版本 & pause & exit /b 1)
where wb >nul 2>nul || (echo 正在安装 waygate-workbuddy... & call npm i -g waygate-workbuddy)
if not exist "%USERPROFILE%\.waygate\wb\credential.json" (
  echo.
  echo 接下来会打开浏览器让你登录 WorkBuddy 账号。
  call wb login
) else (
  echo 已有登录态，跳过 wb login。
)
echo.
node "%~dp0setup.mjs" %*
echo.
pause
