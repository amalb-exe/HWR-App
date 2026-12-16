@echo off
setlocal

for %%I in ("%~dp0..") do set "ROOT=%%~fI"

set "CSC=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
    echo [Fehler] C#-Compiler csc.exe fuer .NET Framework 4.x wurde nicht gefunden. 1>&2
    exit /b 1
)

set "OUT=%ROOT%\updater\HWR-App-Updater.exe"

"%CSC%" /nologo /optimize+ /target:winexe /platform:anycpu /codepage:65001 /utf8output ^
  /win32icon:"%ROOT%\src-tauri\icons\icon.ico" ^
  /win32manifest:"%ROOT%\updater\app.manifest" ^
  /r:System.dll ^
  /r:System.Core.dll ^
  /r:System.Drawing.dll ^
  /r:System.Windows.Forms.dll ^
  /r:System.Net.Http.dll ^
  /r:System.Web.Extensions.dll ^
  /out:"%OUT%" ^
  "%ROOT%\updater\HwrAppUpdater.cs"

set "ERR=%ERRORLEVEL%"
if not "%ERR%"=="0" (
    echo [Fehler] Kompilierung fehlgeschlagen - Exit-Code %ERR%. 1>&2
    exit /b %ERR%
)

for %%F in ("%OUT%") do echo Gebaut: %%~fF (%%~zF Bytes)
exit /b 0
