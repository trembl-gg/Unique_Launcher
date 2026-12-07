. (Join-Path $PSScriptRoot 'rust-env.ps1')
& (Join-Path $PSScriptRoot 'build-core.ps1')
Push-Location $root
try {
    & cargo test --release --locked --manifest-path core/Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw 'Rust backend tests failed.' }
    & cargo test --locked
    if ($LASTEXITCODE -ne 0) { throw 'Rust tests failed.' }
} finally { Pop-Location }
