param([switch]$Build, [switch]$WithoutBlockchain)
$ErrorActionPreference = 'Stop'
$konturRoot = $PSScriptRoot
$konturPython = Join-Path $konturRoot '.venv\Scripts\python.exe'
$konturFrontend = Join-Path $konturRoot 'frontend'
$konturData = Join-Path $konturRoot 'data'
if (-not (Test-Path -LiteralPath $konturPython)) { throw 'Create .venv and install requirements first. See README.md.' }
foreach ($konturPort in @(3100, 8100)) {
    if (Get-NetTCPConnection -LocalPort $konturPort -State Listen -ErrorAction SilentlyContinue) { throw "Port $konturPort is in use. Stop the previous instance before starting." }
}
if ($Build) {
    Push-Location $konturFrontend
    try { & npm.cmd run build; if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' } }
    finally { Pop-Location }
}
if (-not (Test-Path -LiteralPath (Join-Path $konturFrontend '.next\BUILD_ID'))) { throw 'Build frontend first: .\start.ps1 -Build' }
if (-not $WithoutBlockchain) { & (Join-Path $konturRoot 'start-chain.ps1') }
New-Item -ItemType Directory -Path $konturData -Force | Out-Null
$konturBackendProcess = Start-Process -FilePath $konturPython -ArgumentList @('-m', 'uvicorn', 'backend.main:create_app', '--factory', '--host', '127.0.0.1', '--port', '8100') -WorkingDirectory $konturRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $konturData 'backend.log') -RedirectStandardError (Join-Path $konturData 'backend-error.log') -PassThru
$konturNode = (Get-Command node.exe -ErrorAction Stop).Source
try {
    $konturUiProcess = Start-Process -FilePath $konturNode -ArgumentList @('node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3100') -WorkingDirectory $konturFrontend -WindowStyle Hidden -RedirectStandardOutput (Join-Path $konturData 'frontend.log') -RedirectStandardError (Join-Path $konturData 'frontend-error.log') -PassThru
} catch { Stop-Process -Id $konturBackendProcess.Id -ErrorAction SilentlyContinue; throw }
@(
    @{ id = $konturBackendProcess.Id; started = $konturBackendProcess.StartTime.ToUniversalTime().ToString('o') },
    @{ id = $konturUiProcess.Id; started = $konturUiProcess.StartTime.ToUniversalTime().ToString('o') }
) | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $konturData 'processes.json') -Encoding utf8
$konturReady = $false
for ($konturAttempt = 0; $konturAttempt -lt 20; $konturAttempt++) {
    try {
        $konturResponse = Invoke-WebRequest -Uri 'http://127.0.0.1:3100/api/registry/documents' -UseBasicParsing -TimeoutSec 2
        if ($konturResponse.StatusCode -eq 200) { $konturReady = $true; break }
    } catch { Start-Sleep -Milliseconds 500 }
}
if (-not $konturReady) { throw 'Servers did not become ready. See data/*-error.log; use .\stop.ps1 to stop this instance.' }
Write-Output 'Kontur is ready: http://127.0.0.1:3100'
Write-Output 'Stop this instance with .\stop.ps1'
