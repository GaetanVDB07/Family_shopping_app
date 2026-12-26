# Start the app for manual testing (Windows) against local Supabase.
# Usage: .\scripts\start-dev.ps1   (requires Docker and "npx supabase start")

Set-Location (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if (-not (Test-Path ".env.development")) {
    Write-Host "Missing .env.development. See docs/DATABASE_SETUP.md."
    exit 1
}

# Never run development against the live database.
$localUrl = 'postgres(ql)?://[^@]+@(127\.0\.0\.1|localhost):'
$localDatabase = Select-String -Path ".env.development" -Quiet -Pattern ('^DATABASE_URL="?' + $localUrl)
if (-not $localDatabase) {
    Write-Host "DATABASE_URL in .env.development is not a local database. Refusing to start."
    exit 1
}
# A value already set in this PowerShell window wins over .env.development.
if ($env:DATABASE_URL -and $env:DATABASE_URL -notmatch ('^' + $localUrl)) {
    Write-Host "DATABASE_URL is set in this PowerShell window and is not a local database. Refusing to start."
    Write-Host "Clear it first with: Remove-Item Env:DATABASE_URL"
    exit 1
}

$env:NODE_ENV = "development"
Write-Host "Starting http://localhost:5000 ..."
npx tsx server/index.ts
