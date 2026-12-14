param([string]$OutputPath='Intervallo-Studio.exe')
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
$target = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot $OutputPath))
$stage = Join-Path ([IO.Path]::GetDirectoryName($target)) ([guid]::NewGuid().ToString()+'.exe')
try {
    go build -trimpath -ldflags '-s -w -H=windowsgui' -o $stage .
    if ($LASTEXITCODE -ne 0) { throw 'Compilazione Go non riuscita.' }
    python checks/windows_resources.py $stage $target
    if ($LASTEXITCODE -ne 0) { throw 'Impossibile pubblicare la build Windows. Verifica che il file di destinazione sia chiuso.' }
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage }
    Pop-Location
}
