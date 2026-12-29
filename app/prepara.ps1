$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$base = Split-Path $PSScriptRoot -Parent
Get-ChildItem -LiteralPath $base -File | Unblock-File
Get-ChildItem -LiteralPath (Join-Path $base 'app') -Recurse -File | Unblock-File
$dir = Join-Path $base 'strumenti'
$zip = Join-Path $dir 'uv.zip'
$url = 'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip'
$sha = '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f'
foreach ($n in 1..5) {
  try {
    if ($n % 2) { Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip }
    else { & "$env:SystemRoot\System32\curl.exe" -fL --retry 3 -o $zip $url; if ($LASTEXITCODE) { throw "curl $LASTEXITCODE" } }
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $sha) { throw 'file incompleto' }
    Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force
    if (Test-Path (Join-Path $dir 'uv.exe')) { Remove-Item $zip; exit 0 }
    throw 'uv.exe sparito: forse lo ha tolto l''antivirus'
  } catch { Write-Host "Tentativo $n non riuscito: $_"; Start-Sleep (5 * $n) }
}
exit 1
