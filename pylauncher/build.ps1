$ErrorActionPreference = "Stop"

$LauncherDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $LauncherDir "..")).ProviderPath
$Launcher = Join-Path $LauncherDir "launcher.py"
$DistDir = Join-Path $LauncherDir "dist"
$BuildDir = Join-Path $LauncherDir "build"
$SpecDir = $LauncherDir
$PythonCache = Join-Path $RootDir "game\__pycache__"
$OutputExe = Join-Path $DistDir "GoodETC_Launcher.exe"

if (Test-Path $PythonCache) {
  Remove-Item -LiteralPath $PythonCache -Recurse -Force
}

if (Test-Path $OutputExe) {
  Remove-Item -LiteralPath $OutputExe -Force
}

$HomeData = "--add-data=$((Join-Path $RootDir 'index.html')):."
$AppData = "--add-data=$((Join-Path $RootDir 'app')):app"
$GameData = "--add-data=$((Join-Path $RootDir 'game')):game"
$ScreensaverDir = Join-Path $RootDir 'screensaver'
$AssetsDir = Join-Path $LauncherDir 'assets'
$IconFile = Join-Path $AssetsDir 'good_etc_icon.ico'
$ExtraDataArgs = @()
if (Test-Path $ScreensaverDir) {
  $ExtraDataArgs += "--add-data=$($ScreensaverDir):screensaver"
}
if (Test-Path $AssetsDir) {
  $ExtraDataArgs += "--add-data=$($AssetsDir):pylauncher/assets"
}
$IconArgs = @()
if (Test-Path $IconFile) {
  $IconArgs += "--icon"
  $IconArgs += $IconFile
}

$PythonExe = "py"
$PythonArgs = @("-3")

cmd /d /c "py -3 --version >nul 2>nul"
if ($LASTEXITCODE -ne 0) {
  $PythonExe = "python"
  $PythonArgs = @()
  cmd /d /c "python --version >nul 2>nul"
  if ($LASTEXITCODE -ne 0) {
    throw "No Python 3 interpreter found. Install Python 3 or add python.exe to PATH."
  }
}

& $PythonExe @PythonArgs -m PyInstaller `
  --noconfirm `
  --clean `
  --onefile `
  --windowed `
  --name GoodETC_Launcher `
  @IconArgs `
  --paths "$RootDir" `
  $HomeData `
  $AppData `
  $GameData `
  @ExtraDataArgs `
  --distpath "$DistDir" `
  --workpath "$BuildDir" `
  --specpath "$SpecDir" `
  "$Launcher"

if ($LASTEXITCODE -ne 0) {
  throw "PyInstaller failed with exit code $LASTEXITCODE"
}

Write-Host "Built: $OutputExe"
