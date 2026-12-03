param(
    [Parameter(Mandatory)][string]$EngineDir,
    [Parameter(Mandatory)][string]$OutputDir,
    [ValidateSet("Development", "Shipping")][string]$Configuration = "Shipping"
)
$ErrorActionPreference = 'Stop'
$engine = (Resolve-Path -LiteralPath $EngineDir).Path
# UBT discovers additional project modules in Intermediate/Source. Mirror the
# desktop analyzer there so both frontends compile the same implementation.
$source = (Resolve-Path "$PSScriptRoot/../PakAnalyzer").Path
$moduleDir = Join-Path $PSScriptRoot 'Intermediate/Source/PakAnalyzer'
# /MIR can remove stale staged source. Refuse junctions or symlinks in its target.
foreach ($part in 'Intermediate', 'Intermediate/Source', 'Intermediate/Source/PakAnalyzer') {
    $item = Get-Item -LiteralPath (Join-Path $PSScriptRoot $part) -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Unsafe module staging path: $item" }
}
if ([IO.Path]::GetFullPath($moduleDir) -ne [IO.Path]::Combine($PSScriptRoot, 'Intermediate', 'Source', 'PakAnalyzer')) {
    throw "Unexpected module staging path: $moduleDir"
}
& robocopy $source $moduleDir /MIR /NFL /NDL /NJH /NJS /NP
if ($LASTEXITCODE -ge 8) { throw "Could not stage PakAnalyzer ($LASTEXITCODE)" }
& "$engine/Build/BatchFiles/Build.bat" PakViewerWeb Wasm $Configuration "-Project=$PSScriptRoot/PakViewerHost.uproject" -WaitMutex -NoUBA
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$null = New-Item -ItemType Directory -Force -Path $OutputDir
$base = if ($Configuration -eq 'Shipping') { 'PakViewerWeb-Wasm-Shipping' } else { 'PakViewerWeb' }
foreach ($extension in 'js', 'wasm') {
    Copy-Item -LiteralPath "$PSScriptRoot/Binaries/Wasm/$base.$extension" -Destination (Join-Path $OutputDir "PakViewerWeb.$extension")
}
Get-ChildItem -File -LiteralPath "$PSScriptRoot/Site" | Copy-Item -Destination $OutputDir
