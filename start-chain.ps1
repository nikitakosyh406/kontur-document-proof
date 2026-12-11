$ErrorActionPreference = 'Stop'
$konturRoot = $PSScriptRoot
$konturData = Join-Path $konturRoot 'data'
$konturBlockchain = Join-Path $konturRoot 'blockchain'
$konturPython = Join-Path $konturRoot '.venv\Scripts\python.exe'
$konturNode = (Get-Command node.exe -ErrorAction Stop).Source
if (Get-NetTCPConnection -LocalPort 8545 -State Listen -ErrorAction SilentlyContinue) {
    Push-Location $konturRoot
    try {
        & $konturPython -c 'from pathlib import Path; from backend.blockchain import Blockchain; Blockchain(Path("data")).connect(); print("Existing local chain verified.")'
        if ($LASTEXITCODE -ne 0) { throw 'Port 8545 is occupied but the configured deployment cannot be verified. No changes were made to that chain.' }
    } finally { Pop-Location }
    return
}
New-Item -ItemType Directory -Path $konturData -Force | Out-Null
$konturChainProcess = Start-Process -FilePath $konturNode -ArgumentList @('node_modules/hardhat/internal/cli/cli.js', 'node', '--hostname', '127.0.0.1') -WorkingDirectory $konturBlockchain -WindowStyle Hidden -RedirectStandardOutput (Join-Path $konturData 'chain.log') -RedirectStandardError (Join-Path $konturData 'chain-error.log') -PassThru
@{ id = $konturChainProcess.Id; started = $konturChainProcess.StartTime.ToUniversalTime().ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $konturData 'chain-process.json') -Encoding utf8
$konturChainReady = $false
for ($konturAttempt = 0; $konturAttempt -lt 20; $konturAttempt++) {
    try {
        $konturRpc = Invoke-RestMethod -Uri 'http://127.0.0.1:8545' -Method Post -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' -TimeoutSec 2
        if ($konturRpc.result -eq '0x7a69') { $konturChainReady = $true; break }
    } catch { Start-Sleep -Milliseconds 300 }
}
if (-not $konturChainReady) { throw 'Local chain failed to start. See data/chain-error.log.' }
Push-Location $konturBlockchain
try {
    & npm.cmd run deploy
    if ($LASTEXITCODE -ne 0) { throw 'Contract deployment failed.' }
} finally { Pop-Location }
Write-Output 'New local chain deployed. Records from previous chain instances require registration again.'
