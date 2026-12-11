param(
    [switch]$Build,
    [switch]$Check,
    [switch]$StatusOnly,
    [string]$Platform = 'C:\Program Files (x86)\1cv8\8.3.27.1936\bin\1cv8.exe'
)
$ErrorActionPreference = 'Stop'
$konturRoot = $PSScriptRoot
$konturPython = Join-Path $konturRoot '.venv\Scripts\python.exe'
$konturOps = Join-Path $konturRoot '.venv\Scripts\onec-ops.exe'
$konturBase = Join-Path $konturRoot 'data\onec\kontur-ib'
$konturSource = Join-Path $konturRoot 'onec\src'
$konturSettingsPath = Join-Path $konturRoot 'data\onec\client-settings.json'
$konturReportPath = Join-Path $konturRoot 'data\onec\smoke-result.json'
if (-not (Test-Path -LiteralPath $Platform)) { throw 'Set -Platform to the installed thick client 1cv8.exe.' }
if (-not (Test-Path -LiteralPath $konturOps)) { throw 'Install requirements-onec.txt in .venv first.' }
if (-not (Test-Path -LiteralPath (Join-Path $konturRoot 'data\onec-api-key.txt'))) { throw 'Start the Python API with .\start.ps1 first.' }
$env:PYTHONIOENCODING = 'utf-8'
function Invoke-KonturOneC {
    param([string[]]$OperationArgs)
    & $konturOps --platform $Platform --timeout 45 @OperationArgs
    if ($LASTEXITCODE -ne 0) { throw '1C command failed. Read the platform diagnostics above.' }
}
Push-Location $konturRoot
try {
    $konturNew = -not (Test-Path -LiteralPath (Join-Path $konturBase '1Cv8.1CD'))
    if ($konturNew) { Invoke-KonturOneC -OperationArgs @('create-ib','--type','file','--path',$konturBase) }
    if ($Build -or $konturNew) {
        Invoke-KonturOneC -OperationArgs @('--ib',$konturBase,'load-config','--from',$konturSource,'--update-db-cfg')
        Invoke-KonturOneC -OperationArgs @('--ib',$konturBase,'check-modules')
        Invoke-KonturOneC -OperationArgs @('--ib',$konturBase,'check-config')
    }
    $konturAction = if ($StatusOnly) { 'status' } else { 'send' }
    & $konturPython (Join-Path $konturRoot 'tools\onec_settings.py') $konturAction
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare private 1C settings.' }
    if ($Check -or $StatusOnly) {
        Invoke-KonturOneC -OperationArgs @('--ib',$konturBase,'open-enterprise','--c',"kontur-check=$konturSettingsPath")
        if (-not (Test-Path -LiteralPath $konturReportPath)) { throw '1C produced no test report.' }
        $konturSettings = Get-Content -LiteralPath $konturSettingsPath -Raw | ConvertFrom-Json
        $konturReport = Get-Content -LiteralPath $konturReportPath -Raw | ConvertFrom-Json
        if ($konturReport.run_id -ne $konturSettings.run_id) { throw 'No report for the current 1C run. Check startup messages.' }
        if (-not $konturReport.ok) { throw $konturReport.error }
        Write-Output "1C exchange passed. Document: $($konturReport.document_id). Status: $($konturReport.status)."
    } else {
        Invoke-KonturOneC -OperationArgs @('--ib',$konturBase,'open-enterprise','--no-wait','--c',"kontur-setup=$konturSettingsPath")
    }
} finally { Pop-Location }
