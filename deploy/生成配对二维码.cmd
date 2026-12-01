@echo off
chcp 65001 >nul
set NODE=node
"%NODE%" ".\tools\pair-qr.mjs" %*
if errorlevel 1 pause
