# Why does the personal folder of an account stay in use after all its programs have ended?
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
New-Folder "$root\node"
Copy-Item (Get-Command node).Source "$root\node\node.exe"
$tools = "$env:TEMP\handle"
New-Folder $tools
& "$env:SystemRoot\System32\curl.exe" -sSL -o "$tools\handle.zip" https://download.sysinternals.com/files/Handle.zip
Expand-Archive "$tools\handle.zip" $tools -Force
$handle = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { "$tools\handle64a.exe" } else { "$tools\handle64.exe" }

function Find-Profile([string] $Sid) { return Get-CimInstance Win32_UserProfile -Filter "SID='$Sid'" }
function Look([string] $Sid) {
  $personal = Find-Profile $Sid
  if (-not $personal) { return '  no profile' }
  $hives = @([Microsoft.Win32.Registry]::Users.GetSubKeyNames() | Where-Object { $_ -like "$Sid*" })
  $owned = @(Get-CimInstance Win32_Process | Where-Object {
      try { (Invoke-CimMethod $_ GetOwner).User -eq $accountName } catch { $false }
    } | ForEach-Object { "$($_.Name) $($_.ProcessId)" })
  return "  $($personal.LocalPath) loaded=$($personal.Loaded) references=$($personal.RefCount) status=$($personal.Status) hives=$($hives.Count) programs=[$($owned -join ', ')]"
}

$works = [ordered] @{
  'node alone'      = 'setInterval(() => {}, 1000)'
  'with PowerShell' = "child_process.spawn('powershell', ['-NoProfile', '-Command', 'whoami; Start-Sleep 600'], { stdio: 'ignore' }); setInterval(() => {}, 1000)"
}
foreach ($name in $works.Keys) {
  Write-Host "`n=== $name"
  $account = Set-Account
  $sid = $account.Sid
  if ($name -eq 'with PowerShell') {
    foreach ($disk in Get-DiskRoot) {
      $spent = Measure-Command { Invoke-Icacls @($disk, '/deny', "*${sid}:(OI)(CI)(IO)(F)", "*${sid}:(AD,WD)") }
      Write-Host "closing $disk takes $([int] $spent.TotalSeconds) s"
    }
  }
  $who = "<UserId>$env:COMPUTERNAME\$accountName</UserId><LogonType>Password</LogonType>"
  $xml = New-TaskXml 'Prova' $who "-e `"$($works[$name])`""
  Register-ScheduledTask $computerTask -Xml $xml -User "$env:COMPUTERNAME\$accountName" -Password $account.Password -Force | Out-Null
  Start-Task $computerTask
  if (-not (Wait-Until 60 { Find-Profile $sid })) { Write-Host 'it has not started' }
  Start-Sleep 10
  Write-Host 'running'
  Write-Host (Look $sid)
  $stopped = Get-Date
  Get-Task | Disable-ScheduledTask | Out-Null
  Get-Task | Stop-ScheduledTask
  Stop-Account
  for ($turn = 0; $turn -lt 16; $turn += 1) {
    Write-Host "$([int] ((Get-Date) - $stopped).TotalSeconds) s after the end"
    Write-Host (Look $sid)
    $personal = Find-Profile $sid
    if (-not $personal) { break }
    try { $personal | Remove-CimInstance -ErrorAction Stop; Write-Host '  removed' }
    catch { Write-Host "  $($_.Exception.Message) [$($_.FullyQualifiedErrorId)]" }
    if ($turn -in 1, 8) {
      Write-Host '  who holds it:'
      & $handle -accepteula -nobanner -a $sid 2>&1 | Select-Object -First 30 | ForEach-Object { Write-Host "    $_" }
      & $handle -accepteula -nobanner -a 'C:\Users\jarvis' 2>&1 | Select-Object -First 30 | ForEach-Object { Write-Host "    $_" }
    }
    if ($turn -eq 10) {
      Write-Host '  without the task'
      Get-Task | Unregister-ScheduledTask -Confirm:$false
    }
    Start-Sleep 4
  }
  Get-Task | Unregister-ScheduledTask -Confirm:$false
  Get-LocalUser $accountName | Remove-LocalUser
}
