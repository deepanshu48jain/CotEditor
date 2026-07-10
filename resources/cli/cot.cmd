@echo off
setlocal
rem cot - CotEditor command-line launcher.
rem Installed layout: <app>\resources\resources\cli\cot.cmd with the app exe
rem three levels up; the packaged app runs cot.js in Node mode. A dev
rem checkout (or a missing exe) falls back to a system Node.
set "APP=%~dp0..\..\..\CotEditor.exe"
if exist "%APP%" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%APP%" "%~dp0cot.js" %*
) else (
  node "%~dp0cot.js" %*
)
endlocal
