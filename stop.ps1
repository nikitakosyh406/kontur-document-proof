param([switch]$IncludeChain)
$ErrorActionPreference = 'Stop'
$konturPidFile = Join-Path $PSScriptRoot 'data\processes.json'
$konturRecorded = @()
if (Test-Path -LiteralPath $konturPidFile) { $konturRecorded += @(Get-Content -LiteralPath $konturPidFile -Raw | ConvertFrom-Json) }
if ($IncludeChain) {
    $konturChainFile = Join-Path $PSScriptRoot 'data\chain-process.json'
    if (Test-Path -LiteralPath $konturChainFile) { $konturRecorded += @(Get-Content -LiteralPath $konturChainFile -Raw | ConvertFrom-Json) }
}
foreach ($konturEntry in $konturRecorded) {
    $konturProcess = Get-Process -Id $konturEntry.id -ErrorAction SilentlyContinue
    if ($konturProcess -and $konturProcess.StartTime.ToUniversalTime().Ticks -eq ([datetime]$konturEntry.started).ToUniversalTime().Ticks) {
        Stop-Process -Id $konturProcess.Id
        Write-Output "Stopped project process $($konturProcess.Id)."
    }
}
if (-not $IncludeChain) { Write-Output 'Local blockchain kept running. Use -IncludeChain to stop it; its in-memory state will be lost.' }
