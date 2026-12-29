$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$dir = Join-Path (Split-Path $PSScriptRoot -Parent) 'strumenti'
$zip = Join-Path $dir 'uv.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip' -OutFile $zip
Expand-Archive -Path $zip -DestinationPath $dir -Force
Remove-Item $zip
if (-not (Test-Path (Join-Path $dir 'uv.exe'))) { throw 'uv.exe non trovato' }
