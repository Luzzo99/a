# Lascia entrare l'iPhone: solo dalla rete di casa e solo verso Studio Video.
# Va eseguito come amministratore: lo lancia il programma, e Windows chiede conferma.
$ErrorActionPreference = 'Stop'
$base = (Split-Path $PSScriptRoot -Parent) + '\'
Get-NetFirewallApplicationFilter | Where-Object {
  $_.Program -and [Environment]::ExpandEnvironmentVariables($_.Program).StartsWith($base, [StringComparison]::OrdinalIgnoreCase)
} | Get-NetFirewallRule | Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName 'Studio Video' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'Studio Video' -Direction Inbound -Action Allow -Protocol TCP -LocalPort '7860-7869','17860-17869' -Profile Any -RemoteAddress LocalSubnet | Out-Null
