$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $root 'work\stats-test\stage4'
$runtime = Join-Path $stage 'python'
$archive = Join-Path $stage 'python-3.12.10-embed-amd64.zip'
$expected = '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'
New-Item -ItemType Directory -Force -Path $stage | Out-Null
if (-not (Test-Path -LiteralPath $runtime)) {
    if (-not (Test-Path -LiteralPath $archive)) {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' -OutFile $archive
    }
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) {
        throw "Unexpected Python archive checksum. Check $archive."
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $runtime
}
$python = Join-Path $runtime 'python.exe'
if (-not (Test-Path -LiteralPath $python)) { throw "Incomplete runtime at $runtime." }
if (-not (Test-Path "$runtime\httpx") -or -not (Test-Path "$runtime\tzdata")) {
    py -3.12 -m pip install --only-binary=:all: --target $runtime --no-compile 'httpx==0.28.1' tzdata
    if ($LASTEXITCODE -ne 0) { throw 'Failed to install report dependencies.' }
}
& $python -B -c 'import httpx, tzdata; print(httpx.__version__)'
if ($LASTEXITCODE -ne 0) { throw 'Report runtime check failed.' }
