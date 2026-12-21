@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
set "NODE_OPTIONS="
set "NODE_PATH="
start "" "%~dp0Housekeeper.exe" "%~dp0assistant\scripts\portable-demo.cjs"
