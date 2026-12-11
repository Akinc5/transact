$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot 'backend')
if (-not (Test-Path '.venv\Scripts\python.exe')) {
    py -3.11 -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw 'Could not create Python environment. Install Python 3.11 first.' }
}
$python = Join-Path (Get-Location) '.venv\Scripts\python.exe'
& $python -c "import fastapi, uvicorn, sqlalchemy, cryptography, pydantic" 2>$null
if ($LASTEXITCODE -ne 0) {
    & $python -m pip install fastapi uvicorn sqlalchemy cryptography pydantic
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
}
$env:DATABASE_URL = 'sqlite:///./interview-demo.db'
$env:TRANSACT_KEY_PATH = 'interview-demo-key.pem'
Write-Host 'Open http://127.0.0.1:8000/demo in Chrome or Edge.'
& $python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
