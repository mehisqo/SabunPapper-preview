@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem ASCII only for cmd.exe compatibility. See tests/mode-switch.md.
set "MODE_ROOT=%~dp0"
set "MODE="
call :validate viewer
if errorlevel 1 goto :invalid
set "VIEWER_MODE=%MODE%"
call :validate editor
if errorlevel 1 goto :invalid
if not "%VIEWER_MODE%"=="%MODE%" (
    echo ERROR: Viewer and editor modes do not match. No files changed.
    goto :invalid
)

set "SOURCE_NAME=bundled-mode.txt"
set "TARGET_NAME=no-bundled-mode.txt"
set "NEXT_MODE=Folder selection"
if "%MODE%"=="directory" (
    set "SOURCE_NAME=no-bundled-mode.txt"
    set "TARGET_NAME=bundled-mode.txt"
    set "NEXT_MODE=Bundled"
)
echo Close ALL viewer and editor windows before continuing.
echo Browser data is separate between modes. This does not reset data.
echo Next mode: %NEXT_MODE%
choice /c YN /n /m "Switch both apps? [Y/N] "
if errorlevel 2 exit /b 0
if errorlevel 1 goto :switch
exit /b 1

:switch
rem Recheck after confirmation, before changing either marker.
call :validate viewer
if errorlevel 1 goto :invalid
if not "%MODE%"=="%VIEWER_MODE%" goto :invalid
call :validate editor
if errorlevel 1 goto :invalid
if not "%MODE%"=="%VIEWER_MODE%" goto :invalid
ren "%MODE_ROOT%viewer\%SOURCE_NAME%" "%TARGET_NAME%"
if errorlevel 1 goto :rename_failed
ren "%MODE_ROOT%editor\%SOURCE_NAME%" "%TARGET_NAME%"
if errorlevel 1 goto :rollback
echo Done. Both apps are now in %NEXT_MODE% mode.
pause
exit /b 0

:rollback
echo ERROR: Editor rename failed. Restoring the viewer marker.
ren "%MODE_ROOT%viewer\%TARGET_NAME%" "%SOURCE_NAME%"
if errorlevel 1 (
    echo ERROR: Rollback failed. Check BOTH marker filenames manually.
    echo Expected original filename: %SOURCE_NAME%
) else (
    echo Viewer restored. Mode switch was not completed.
)
pause
exit /b 1

:rename_failed
echo ERROR: Viewer rename failed. Editor was not changed.
pause
exit /b 1

:invalid
echo Stopped. Check editor and viewer marker files.
echo Each folder must contain exactly ONE of:
echo   bundled-mode.txt
echo   no-bundled-mode.txt
echo Both apps must have the same marker filename.
echo If missing, create the appropriate file manually.
echo A legacy nobundled-mode.txt must be renamed manually.
pause
exit /b 1

:validate
set "MODE="
if not exist "%MODE_ROOT%%~1\" exit /b 1
if exist "%MODE_ROOT%%~1\nobundled-mode.txt" (
    echo ERROR: %~1 has legacy nobundled-mode.txt.
    exit /b 1
)
if exist "%MODE_ROOT%%~1\bundled-mode.txt\" exit /b 1
if exist "%MODE_ROOT%%~1\no-bundled-mode.txt\" exit /b 1
if exist "%MODE_ROOT%%~1\bundled-mode.txt" (
    if exist "%MODE_ROOT%%~1\no-bundled-mode.txt" (
        echo ERROR: %~1 has both marker files.
        exit /b 1
    )
    set "MODE=bundled"
    exit /b 0
)
if exist "%MODE_ROOT%%~1\no-bundled-mode.txt" (
    set "MODE=directory"
    exit /b 0
)
echo ERROR: %~1 has no marker file.
exit /b 1
