# How is the personal folder of an account taken away, when Windows keeps its registry open?
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version 3
$tree = [Management.Automation.Language.Parser]::ParseInput(
  [IO.File]::ReadAllText("$PSScriptRoot\..\..\infrastructure\windows\install.ps1"), [ref] $null, [ref] $null)
foreach ($function in $tree.FindAll({ $args[0] -is [Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
  . ([scriptblock]::Create($function.Extent.Text))
}
$accountName = 'jarvis'
$accountNote = 'Prova'
$accountRights = 'SeBatchLogonRight', 'SeDenyInteractiveLogonRight', 'SeDenyRemoteInteractiveLogonRight', 'SeDenyNetworkLogonRight'
$serverTask = 'JARVIS Server'
$computerTask = 'JARVIS Computer'
$root = "$env:ProgramFiles\JARVIS"
$list = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList'
New-Folder "$root\node"
Copy-Item (Get-Command node).Source "$root\node\node.exe"

function Find-Profile([string] $Sid) { return Get-CimInstance Win32_UserProfile -Filter "SID='$Sid'" }
function Look([string] $Sid) {
  $personal = Find-Profile $Sid
  if (-not $personal) { return '  no profile' }
  $hives = @([Microsoft.Win32.Registry]::Users.GetSubKeyNames() | Where-Object { $_ -like "$Sid*" })
  $key = Get-ItemProperty "$list\$Sid" -ErrorAction SilentlyContinue
  $counts = if ($key) { ($key.PSObject.Properties | Where-Object { $_.Name -match 'Ref|State' } | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ' }
  $sessions = @(Get-CimInstance Win32_LoggedOnUser | Where-Object { $_.Antecedent.Name -eq $accountName } | ForEach-Object { $_.Dependent.LogonId })
  return "  $($personal.LocalPath) loaded=$($personal.Loaded) hives=$($hives.Count) $counts sessions=[$($sessions -join ', ')]"
}
function Show-Program {
  & "$env:SystemRoot\System32\tasklist.exe" /FI "USERNAME eq $accountName" 2>&1 | ForEach-Object { Write-Host "    $_" }
  Get-Process -IncludeUserName | Where-Object { "$($_.UserName)" -like "*\$accountName" } | ForEach-Object { Write-Host "    $($_.Name) $($_.Id) $($_.UserName)" }
}
function Begin([string] $Note) {
  Write-Host "`n=== $Note"
  $account = Set-Account
  $who = "<UserId>$env:COMPUTERNAME\$accountName</UserId><LogonType>Password</LogonType>"
  $code = 'setInterval(() => {}, 1000)'
  $xml = New-TaskXml 'Prova' $who "-e `"$code`""
  Register-ScheduledTask $computerTask -Xml $xml -User "$env:COMPUTERNAME\$accountName" -Password $account.Password -Force | Out-Null
  Start-Task $computerTask
  $null = Wait-Until 90 { Get-Process -IncludeUserName -Name node -ErrorAction SilentlyContinue | Where-Object { "$($_.UserName)" -like "*\$accountName" } }
  Start-Sleep 5
  Write-Host 'running'
  Write-Host (Look $account.Sid)
  Show-Program
  Get-Task | Disable-ScheduledTask | Out-Null
  Get-Task | Stop-ScheduledTask
  Stop-Account
  Get-Task | Unregister-ScheduledTask -Confirm:$false
  Write-Host 'stopped'
  Start-Sleep 2
  Write-Host (Look $account.Sid)
  Show-Program
  return $account.Sid
}
function Remove-Personal([string] $Sid) {
  try { Find-Profile $Sid | Remove-CimInstance -ErrorAction Stop; Write-Host '  removed' }
  catch { Write-Host "  $($_.Exception.Message) [$($_.FullyQualifiedErrorId)]" }
}
function Unload([string] $Sid) {
  foreach ($name in "${Sid}_Classes", $Sid) {
    $ErrorActionPreference = 'Continue'
    $said = & "$env:SystemRoot\System32\reg.exe" unload "HKU\$name" 2>&1
    Write-Host "  unload ${name}: $LASTEXITCODE $said"
  }
}

$sid = Begin 'closing the registry'
for ($turn = 0; $turn -lt 4; $turn += 1) {
  Unload $sid
  Write-Host (Look $sid)
  Remove-Personal $sid
  if (-not (Find-Profile $sid)) { break }
  Start-Sleep 5
}
Write-Host (Look $sid)
Write-Host "  folder: $(Test-Path C:\Users\jarvis)"
Get-LocalUser $accountName | Remove-LocalUser

$sid = Begin 'waiting'
for ($turn = 0; $turn -lt 20; $turn += 1) {
  Start-Sleep 20
  Write-Host "$(($turn + 1) * 20) s"
  Write-Host (Look $sid)
  if ((Find-Profile $sid) -and -not (Find-Profile $sid).Loaded) { break }
}
Remove-Personal $sid
Write-Host (Look $sid)
if (Find-Profile $sid) { Unload $sid; Remove-Personal $sid; Write-Host (Look $sid) }
Get-LocalUser $accountName | Remove-LocalUser

# The account goes away first.
$sid = Begin 'without the account'
Get-LocalUser $accountName | Remove-LocalUser
Start-Sleep 5
Write-Host (Look $sid)
Remove-Personal $sid
Unload $sid
Remove-Personal $sid
Write-Host (Look $sid)
