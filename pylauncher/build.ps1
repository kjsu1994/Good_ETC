param(
  [switch]$OneFile
)

$ErrorActionPreference = "Stop"

$LauncherDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $LauncherDir "..")).ProviderPath
$Launcher = Join-Path $LauncherDir "launcher.py"
$DistDir = Join-Path $LauncherDir "dist"
$BuildDir = Join-Path $LauncherDir "build"
$SpecDir = $LauncherDir
$PythonCache = Join-Path $RootDir "game\__pycache__"
$OldOneFileExe = Join-Path $DistDir "GoodETC_Launcher.exe"
$OneDirFolder = Join-Path $DistDir "GoodETC_Launcher"
$OutputExe = if ($OneFile) { $OldOneFileExe } else { Join-Path $OneDirFolder "GoodETC_Launcher.exe" }
$PortableZip = Join-Path $DistDir "GoodETC_Launcher_Portable.zip"

if (Test-Path $PythonCache) {
  Remove-Item -LiteralPath $PythonCache -Recurse -Force
}

if (Test-Path $OldOneFileExe) {
  Remove-Item -LiteralPath $OldOneFileExe -Force
}
if (Test-Path $OneDirFolder) {
  Remove-Item -LiteralPath $OneDirFolder -Recurse -Force
}
if (Test-Path $PortableZip) {
  Remove-Item -LiteralPath $PortableZip -Force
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
$ModeArg = if ($OneFile) { "--onefile" } else { "--onedir" }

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
  $ModeArg `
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

if (-not $OneFile -and (Test-Path $OneDirFolder)) {
  for ($attempt = 1; $attempt -le 4; $attempt++) {
    Start-Sleep -Seconds 2
    try {
      if (Test-Path $PortableZip) { Remove-Item -LiteralPath $PortableZip -Force }
      Compress-Archive -Path $OneDirFolder -DestinationPath $PortableZip -CompressionLevel Optimal -Force
      break
    } catch {
      if ($attempt -eq 4) { throw }
    }
  }
  Write-Host "Built Portable EXE: $OutputExe"
  Write-Host "Built Portable ZIP: $PortableZip"
} else {
  Write-Host "Built: $OutputExe"
}
