@echo off
rem laRoute — запуск локального сервера (порт 8765)
powershell -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port 8765
pause
