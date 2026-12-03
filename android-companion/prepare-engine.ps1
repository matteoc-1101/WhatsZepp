$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot 'engine')
try {
    $env:NODE_USE_SYSTEM_CA = '1'
    npm.cmd ci --no-fund --no-audit
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    node build.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Engine bundling failed' }
} finally {
    Pop-Location
}
