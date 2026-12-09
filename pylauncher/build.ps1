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

$RunningProcs = Get-Process -Name "GoodETC_Launcher" -ErrorAction SilentlyContinue
if ($RunningProcs) {
  Write-Host "Stopping running GoodETC_Launcher process(es) before rebuild..."
  $RunningProcs | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
}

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
$FfmpegExe = Join-Path $LauncherDir 'bin\ffmpeg.exe'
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

if (-not (Test-Path $FfmpegExe)) {
  & $PythonExe @PythonArgs -c "import imageio_ffmpeg, pathlib, shutil; src = pathlib.Path(imageio_ffmpeg.get_ffmpeg_exe()); dst = pathlib.Path(r'$FfmpegExe'); dst.parent.mkdir(parents=True, exist_ok=True); shutil.copy2(src, dst)" 2>$null
}
$HasEmbeddedFfmpeg = Test-Path $FfmpegExe
if ($HasEmbeddedFfmpeg) {
  $ExtraDataArgs += "--add-binary=$($FfmpegExe):bin"
  Write-Host "Bundling embedded ffmpeg: $FfmpegExe"
} else {
  Write-Warning "pylauncher\bin\ffmpeg.exe not found; building without embedded ffmpeg (MP4 single-stream fallback active)."
}

& $PythonExe @PythonArgs -m PyInstaller `
  --noconfirm `
  --clean `
  $ModeArg `
  --windowed `
  --name GoodETC_Launcher `
  @IconArgs `
  --paths "$RootDir" `
  --paths "$LauncherDir" `
  --hidden-import pylauncher.browser_host `
  --hidden-import pylauncher.security_audit `
  --hidden-import pylauncher.activeauto.target_crawler `
  --hidden-import pylauncher.activeauto.discovery `
  --hidden-import pylauncher.activeauto.auto_scanner `
  --hidden-import game.server `
  --hidden-import clr `
  --hidden-import webview `
  --hidden-import certifi `
  --collect-data certifi `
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

$ExeConfigContent = @"
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <runtime>
    <loadFromRemoteSources enabled="true" />
  </runtime>
</configuration>
"@
$ExeConfigPath = "$OutputExe.config"
[System.IO.File]::WriteAllText($ExeConfigPath, $ExeConfigContent, [System.Text.UTF8Encoding]::new($false))
Write-Host "Generated .NET config: $ExeConfigPath"

if (-not $OneFile -and (Test-Path $OneDirFolder)) {
  $InternalDir = Join-Path $OneDirFolder "_internal"
  $RequiredBundlePaths = @(
    (Join-Path $InternalDir "index.html"),
    (Join-Path $InternalDir "app"),
    (Join-Path $InternalDir "game\index.html"),
    (Join-Path $InternalDir "pylauncher\assets\inspector.html"),
    (Join-Path $InternalDir "pylauncher\assets\media_studio.html"),
    (Join-Path $InternalDir "webview\lib\Microsoft.Web.WebView2.Core.dll"),
    (Join-Path $InternalDir "webview\lib\Microsoft.Web.WebView2.WinForms.dll"),
    (Join-Path $InternalDir "webview\lib\runtimes\win-x64\native\WebView2Loader.dll"),
    (Join-Path $InternalDir "pythonnet\runtime\Python.Runtime.dll")
  )
  if ($HasEmbeddedFfmpeg) {
    $RequiredBundlePaths += (Join-Path $InternalDir "bin\ffmpeg.exe")
  }
  foreach ($reqPath in $RequiredBundlePaths) {
    if (-not (Test-Path $reqPath)) {
      throw "Build verification failed: missing bundled asset '$reqPath'"
    }
  }
  Write-Host "Verified bundled assets in: $InternalDir"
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
