param([switch]$DebugBuild)
. (Join-Path $PSScriptRoot 'rust-env.ps1')
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
$target = Join-Path $root 'core/target'
$profile = if ($DebugBuild) { 'debug' } else { 'release' }
$flags = @()
if (!$DebugBuild) { $flags += '--release' }
& cargo build --manifest-path (Join-Path $root 'core/Cargo.toml') --target-dir $target --locked @flags
if ($LASTEXITCODE -ne 0) { throw 'Rust backend module build failed.' }
$artifact = Join-Path $target "$profile/unique_launcher_core.dll"
$destination = Join-Path $root 'lib/launcher-core.node'
if (!(Test-Path -LiteralPath $destination) -or (Get-FileHash $artifact).Hash -ne (Get-FileHash $destination).Hash) {
    Copy-Item -LiteralPath $artifact -Destination $destination -Force
}
