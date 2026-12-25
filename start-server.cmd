@echo off
if not exist "%~dp0pulsewatch\frontend\dist\index.html" (
  call npm.cmd --prefix "%~dp0pulsewatch" run build
  if errorlevel 1 exit /b 1
)
npm.cmd --prefix "%~dp0pulsewatch" start
