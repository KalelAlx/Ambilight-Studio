@echo off
"%~dp0Ambilight Studio.exe" --hardware-test
if errorlevel 1 echo Test failed or cancelled.
pause
