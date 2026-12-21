@echo off
setlocal
chcp 65001 >nul
title Pocket - Codex
set "NODE=%~dp0runtime\node.exe"
if not exist "%NODE%" set "NODE=node.exe"
"%NODE%" "%~dp0pc\start.js" %*
if errorlevel 1 pause
