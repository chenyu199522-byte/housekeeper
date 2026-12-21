@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
set "NODE_OPTIONS="
set "NODE_PATH="
"%~dp0..\Housekeeper.exe" "%~dp0scripts\install-housekeeper-skill.cjs" %*
set "result=%errorlevel%"
if /i not "%~1"=="--quiet" pause
exit /b %result%
