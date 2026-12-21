@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
set "NODE_OPTIONS="
set "NODE_PATH="
"%~dp0..\Housekeeper.exe" "%~dp0scripts\housekeeper.cjs" %*
exit /b %errorlevel%
