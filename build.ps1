$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$drive = "X:"
if (-not (Test-Path "$drive\")) {
    subst $drive $root
}
$env:Path = "$env:USERPROFILE\.cargo\bin;C:\MinGW64\bin;$env:Path"
Push-Location "$drive\"
try {
    cargo build --release --jobs ([Environment]::ProcessorCount)
    if ($LASTEXITCODE -ne 0) { throw "Release build failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
Write-Host "Built: $root\target\release\musichub.exe"
