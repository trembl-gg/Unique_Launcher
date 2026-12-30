# Disposable hosted runner only. NSIS writes the runner's own HKCU and shortcuts.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) {
  throw 'Only run on a disposable GitHub-hosted Windows worker'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -ne '1.3.0') { throw 'Unexpected release candidate version' }
$setup = (Resolve-Path "dist/UNIQUE-Launcher-Setup-$version.exe").Path
if ((Get-Item $setup).VersionInfo.FileVersion -ne $version) { throw 'NSIS version mismatch' }
$base = Join-Path $env:RUNNER_TEMP ('unique-rc-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $base | Out-Null
$previous = Join-Path $base 'previous.exe'
Invoke-WebRequest 'https://github.com/trembl-gg/Unique_Launcher/releases/download/1.2.0/UNIQUE-Launcher-Setup-1.2.0.exe' -OutFile $previous
if ((Get-FileHash $previous).Hash -ne 'f9f50f1e18e128b9cf223ea8368e5db19dd5286754e2ea70a6a4f8a9b995d21b') { throw 'Previous setup digest mismatch' }
$webview = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
if (!(Test-Path "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$webview") -and !(Test-Path "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$webview")) {
  $bootstrap=(Resolve-Path build/cache/MicrosoftEdgeWebview2Setup.exe).Path
  if ((Get-AuthenticodeSignature $bootstrap).Status -ne 'Valid') { throw 'WebView2 signature' }
  Start-Process $bootstrap -ArgumentList '/silent /install' -Wait
}
function Invoke-SetupCheck($Installer,$Folder,[switch]$ExpectFailure,[switch]$Update) {
  $flags = if ($Update) { '/S /UPDATE' } else { '/S' }
  $proc = Start-Process -FilePath $Installer -ArgumentList "$flags /D=$Folder" -PassThru
  if (!$proc.WaitForExit(180000)) { throw 'NSIS timeout' }
  Write-Host "Installer exit=$($proc.ExitCode) expectedFailure=$ExpectFailure"
  if (($proc.ExitCode -ne 0) -ne [bool]$ExpectFailure) { throw 'Unexpected installer result' }
}
function Assert-SetupCheck($Folder,$Expected) {
  $reg=Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\UniqueLauncherWebView2'
  if ($reg.DisplayVersion -ne $Expected -or $reg.InstallLocation -ne $Folder) { throw 'Registration mismatch' }
  $pkg=Get-Content (Join-Path $Folder 'package.json') -Raw | ConvertFrom-Json
  if ($pkg.version -ne $Expected -or (Test-Path (Join-Path $Folder 'horizon'))) { throw 'Unexpected payload' }
  $shell=New-Object -ComObject WScript.Shell
  foreach ($location in 'Desktop','Programs') {
    $dir=$shell.SpecialFolders.Item($location)
    if ($location -eq 'Programs') { $dir=Join-Path $dir 'UNIQUE LAUNCHER' }
    $link=Join-Path $dir 'UNIQUE LAUNCHER.lnk'
    if (!(Test-Path $link) -or $shell.CreateShortcut($link).TargetPath -ne (Join-Path $Folder 'UNIQUE LAUNCHER.exe')) { throw "Shortcut mismatch: $location" }
  }
  Write-Host "PASS NSIS $Expected registry, payload and shortcuts"
}
function Assert-GuestCheck($Folder,$Mode) {
  & (Join-Path $Folder 'node/node.exe') scripts/check-rc-guest.js $Folder $Mode
  if ($LASTEXITCODE) { throw 'Installed guest contract failed' }
}
function Find-LauncherWindow($Folder) {
  $exe=Join-Path $Folder 'UNIQUE LAUNCHER.exe'
  for ($i=0;$i -lt 80;$i++) {
    $app=Get-Process -Name 'UNIQUE LAUNCHER' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe -and $_.MainWindowTitle -eq 'UNIQUE LAUNCHER' } | Select-Object -First 1
    if ($app) {
      Start-Sleep -Seconds 4
      $app.Refresh()
      if ($app.HasExited -or !$app.Responding) { throw 'Host stopped or did not respond' }
      $node=Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id)" | Where-Object { $_.ExecutablePath -eq (Join-Path $Folder 'node\node.exe') }
      if (!$node) { throw 'Missing bundled backend process' }
      Write-Host 'PASS installed native window and bundled Node child'
      return $app
    }
    Start-Sleep -Milliseconds 500
  }
  throw 'No installed window'
}
$clean=Join-Path $base 'clean install'
$upgrade=Join-Path $base 'previous install'
Invoke-SetupCheck $setup $clean
Assert-SetupCheck $clean $version
Invoke-SetupCheck $previous $upgrade
Assert-SetupCheck $upgrade '1.2.0'
$env:APPDATA=Join-Path $base 'roaming'
$env:UNIQUE_DISCORD_CLIENT_ID='0'
Assert-GuestCheck $upgrade create
$world=Join-Path $upgrade 'game-data\saves\Sentinel\level.dat'
New-Item -ItemType Directory -Path (Split-Path $world) -Force | Out-Null
Set-Content $world 'fixture'
$original=(Get-FileHash (Join-Path $upgrade 'UNIQUE LAUNCHER.exe')).Hash
$lock=[IO.File]::OpenRead((Join-Path $upgrade 'renderer\renderer.js'))
try { Invoke-SetupCheck $setup $upgrade -ExpectFailure } finally { $lock.Dispose() }
Assert-SetupCheck $upgrade '1.2.0'
if ((Get-FileHash (Join-Path $upgrade 'UNIQUE LAUNCHER.exe')).Hash -ne $original) { throw 'Rollback hash mismatch' }
Assert-GuestCheck $upgrade restore
Write-Host 'PASS locked-file rollback'
Start-Process -FilePath (Join-Path $upgrade 'UNIQUE LAUNCHER.exe') -WorkingDirectory $upgrade
$app=Find-LauncherWindow $upgrade
Invoke-SetupCheck $setup $upgrade -ExpectFailure
if ($app.HasExited) { throw 'Running host was forcibly closed' }
if (!$app.CloseMainWindow() -or !$app.WaitForExit(30000)) { throw 'Graceful close failed' }
Invoke-SetupCheck $setup $upgrade -Update
$app=Find-LauncherWindow $upgrade
if (!$app.CloseMainWindow() -or !$app.WaitForExit(30000)) { throw 'Updated host did not close' }
Assert-SetupCheck $upgrade $version
Assert-GuestCheck $upgrade restore
if ((Get-Content $world -Raw).Trim() -ne 'fixture') { throw 'Save sentinel changed' }
Write-Host 'PASS 1.2.0 -> 1.3.0 upgrade, automatic restart and synthetic save'
