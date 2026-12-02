param(
    [Parameter(Mandatory)][string]$EngineDir,
    [Parameter(Mandatory)][string]$OutputDir
)
$ErrorActionPreference = 'Stop'
$engine = (Resolve-Path -LiteralPath $EngineDir).Path
& "$engine/Build/BatchFiles/Build.bat" PakViewerWeb Wasm Development "-Project=$PSScriptRoot/PakViewerHost.uproject" -WaitMutex -NoUBA
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$null = New-Item -ItemType Directory -Force -Path $OutputDir
foreach ($name in 'PakViewerWeb.js', 'PakViewerWeb.wasm') {
    Copy-Item -LiteralPath "$PSScriptRoot/Binaries/Wasm/$name" -Destination $OutputDir
}
Get-ChildItem -File -LiteralPath "$PSScriptRoot/Site" | Copy-Item -Destination $OutputDir
