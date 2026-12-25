@echo off
chcp 65001 >nul
title WorkBuddy 国际版反代
where node >nul 2>nul || (echo 没装 Node.js，请先安装 Node 20+ & pause & exit /b 1)
if not exist "%USERPROFILE%\.wb-proxy\auth.json" (
  echo 还没有国际版登录态，先登录 ^(浏览器会打开 workbuddy.ai^)...
  node "%~dp0wb-proxy.mjs" login
  if errorlevel 1 (echo 登录没完成 & pause & exit /b 1)
)
echo 启动国际版反代：http://127.0.0.1:8377/v1
echo 关掉这个窗口就是停掉。
node "%~dp0wb-proxy.mjs" serve --port 8377
pause
