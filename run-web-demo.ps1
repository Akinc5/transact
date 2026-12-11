$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot 'backend')

# Reuse a supported installed Python 3 runtime instead of requiring one version.
if (-not (Test-Path '.venv\Scripts\python.exe')) {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        py -3 -m venv .venv
    } else {
        python -m venv .venv
    }
    if ($LASTEXITCODE -ne 0) { throw 'Install Python 3.11 or newer, then rerun.' }
}
$python = Join-Path (Get-Location) '.venv\Scripts\python.exe'
# Pip is idempotent; no stderr import probe under Windows PowerShell 5.1.
& $python -m pip install -r requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
$env:DATABASE_URL = 'sqlite:///./interview-demo.db'
$env:TRANSACT_KEY_PATH = 'interview-demo-key.pem'
Write-Host 'Open http://127.0.0.1:8000/demo in Chrome or Edge.'
& $python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
