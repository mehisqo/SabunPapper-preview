@echo off
setlocal EnableExtensions

set "APP_DIR=%~dp0"
rem All sabunPepper launchers share this dedicated profile root.
rem Existing profiles are not migrated or deleted automatically.
set "PROFILE_FOLDER=sabunPepper"
if not defined LOCALAPPDATA goto :profile_error
set "PROFILE_ROOT=%LOCALAPPDATA%\%PROFILE_FOLDER%"
set "PROFILE_DIR=%PROFILE_ROOT%\ChromeProfile"
set "BROWSER="

rem This file intentionally contains ASCII only for cmd.exe compatibility.

set "CANDIDATE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if exist "%CANDIDATE%" set "BROWSER=%CANDIDATE%"
if defined BROWSER goto :launch

set "CANDIDATE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if exist "%CANDIDATE%" set "BROWSER=%CANDIDATE%"
if defined BROWSER goto :launch

set "PROFILE_DIR=%PROFILE_ROOT%\EdgeProfile"
set "CANDIDATE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%CANDIDATE%" set "BROWSER=%CANDIDATE%"
if defined BROWSER goto :launch

set "CANDIDATE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if exist "%CANDIDATE%" set "BROWSER=%CANDIDATE%"
if defined BROWSER goto :launch

echo Chrome or Microsoft Edge was not found.
pause
exit /b 1

:launch
if not exist "%PROFILE_DIR%\" mkdir "%PROFILE_DIR%"
if not exist "%PROFILE_DIR%\" goto :profile_error
start "sabunPepper Editor" "%BROWSER%" --allow-file-access-from-files --disable-background-mode --user-data-dir="%PROFILE_DIR%" "%APP_DIR%editor\index.html"
exit /b 0

:profile_error
echo Cannot create the browser profile under LOCALAPPDATA.
echo Check the folder path and write permissions.
pause
exit /b 1
