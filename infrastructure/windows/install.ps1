# JARVIS on a computer with Windows: installs it, updates it, takes it away.
#
#   irm https://raw.githubusercontent.com/luzzo99/a/claude/fervent-johnson-sb79s5/infrastructure/windows/install.ps1 | iex
#
# Only the program that works on this computer, for a JARVIS that lives elsewhere:
#
#   & ([scriptblock]::Create((irm https://jarvis.example.com/computer/install.ps1))) -Server https://jarvis.example.com -Code ABCD-EFGH
#
# The same line again updates it. It is written for the PowerShell of Windows, 5.1. What it does to the
# computer, and why, is in docs/DEPLOYMENT.md and docs/SECURITY.md.
param(
  # The branch, the tag or the commit of the repository to install.
  [string] $Ref = 'claude/fervent-johnson-sb79s5',
  # The repository as a .zip file already on this computer, or the server already prepared by scripts/pack.mjs.
  [string] $Source,
  [string] $Package,
  # Only the program that works on this computer.
  [string] $Server,
  [string] $Code,
  # Who answers: the Claude plan of the person, OpenAI, or nobody.
  [ValidateSet('claude', 'openai', 'demo')] [string] $Brain,
  # The first folder where JARVIS may work.
  [string] $Projects,
  # A Claude Code to use instead of the one that JARVIS brings.
  [string] $Claude,
  [switch] $PrivateGit,
  [switch] $NoTailscale,
  # Without questions: the answers are the ones proposed.
  [switch] $Yes,
  [switch] $Menu,
  [switch] $Uninstall,
  [switch] $DeleteData,
  # Added by the script itself: when it opens a window of its own, and when it reads itself again.
  [switch] $OwnWindow,
  [string] $From = $PSCommandPath
)

# Without a mark at its beginning, Windows PowerShell reads a file as if it had been written in the nineties.
if ('è'.Length -ne 1) {
  & ([scriptblock]::Create([IO.File]::ReadAllText($PSCommandPath))) @PSBoundParameters -From $PSCommandPath
  return
}

$given = $PSBoundParameters
& {
  Set-StrictMode -Version 3
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $global:LASTEXITCODE = 0
  # With `iex` this is the script that has called it, if there is one.
  if ($From -and [IO.Path]::GetFileName($From) -ne 'install.ps1') { $From = '' }
  # Another window starts from another folder.
  foreach ($name in 'Source', 'Package', 'Claude') {
    if (-not $given.ContainsKey($name)) { continue }
    $given[$name] = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($given[$name])
    Set-Variable $name $given[$name]
  }
  $Server = "$Server".TrimEnd('/')

  # What it brings ---------------------------------------------------------------------------------

  # Each one with the sum that its author declares: a file that is different is not used.
  $catalog = @{
    Node      = @{
      Version = '22.24.0'
      X64     = 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip',
      '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
      Arm64   = 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-arm64.zip',
      '05f458a6f16a9f035b1ee8e007416892b081fc3e3ce89f8f60feba99a8efae61'
    }
    Pnpm      = @{
      Version = '10.28.0'
      X64     = 'https://registry.npmjs.org/pnpm/-/pnpm-10.28.0.tgz',
      '9b0b04e6e79945566917f8411bb6f65fd2f3e1590426904e8500e1acc4b33561'
      Arm64   = 'https://registry.npmjs.org/pnpm/-/pnpm-10.28.0.tgz',
      '9b0b04e6e79945566917f8411bb6f65fd2f3e1590426904e8500e1acc4b33561'
    }
    Git       = @{
      Version = '2.56.1.2'
      X64     = 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/PortableGit-2.56.1.2-64-bit.7z.exe',
      '61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391'
      Arm64   = 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/PortableGit-2.56.1.2-arm64.7z.exe',
      '6f417e0941afd7fb2db81ffea2984bb77b8df23e595cb183bc38fb3b6d43e30e'
    }
    Claude    = @{
      Version = '2.1.358'
      X64     = 'https://registry.npmjs.org/@anthropic-ai/claude-code-win32-x64/-/claude-code-win32-x64-2.1.358.tgz',
      'd1c090f2df26b29a0c4995e74ebaf5b69296809abbe0eafcc6fd5e0e2cdbba22'
      Arm64   = 'https://registry.npmjs.org/@anthropic-ai/claude-code-win32-arm64/-/claude-code-win32-arm64-2.1.358.tgz',
      '33cc2ec90c64e6063f750a567094abf7ad1dc37d4267f21782ecad7024d2ef0a'
    }
    Tailscale = @{
      Version = '1.106.6'
      X64     = 'https://pkgs.tailscale.com/stable/tailscale-setup-1.106.6-amd64.msi',
      '9b7bef47bc3b6eb717118fc591413321eb0737c59b801c5347ec71dd25cab38b'
      Arm64   = 'https://pkgs.tailscale.com/stable/tailscale-setup-1.106.6-arm64.msi',
      'a1eee062b29e7cb4464e212d29aa7f2c7dad526ba2ac710d1d8070515e0b0e99'
    }
  }

  $repository = 'luzzo99/a'
  $root = "$env:ProgramFiles\JARVIS"
  $data = "$env:ProgramData\JARVIS"
  $places = @{
    Main     = "$root\server\apps\backend\dist\main.js"
    Computer = "$root\computer\jarvis-computer.mjs"
    Settings = "$data\server\jarvis.env"
    Log      = "$data\server\log\server.log"
    Notes    = "$data\installed.json"
    Work     = "$data\build"
  }
  $serverTask = 'JARVIS Server'
  $computerTask = 'JARVIS Computer'
  $cleanupTask = 'JARVIS Cleanup'
  $accountName = 'jarvis'
  # At most 48 letters. It is also how the account is recognised as the one made here.
  $accountNote = 'Lavora per JARVIS, solo dove gli è permesso'
  $localService = 'S-1-5-19'
  $firewallRule = 'JARVIS-Computer-LAN'
  $counter = @{ Done = 0; Total = 0 }
  # The commit of the server that has just been prepared.
  $fresh = @{ Commit = $null }

  # Speaking ---------------------------------------------------------------------------------------

  function Say([string] $Text = '', [string] $Color = 'Gray') { Write-Host "  $Text" -ForegroundColor $Color }
  function Step([string] $Text) {
    $counter.Done += 1
    Write-Host
    Write-Host "  $($counter.Done)/$($counter.Total)  $Text" -ForegroundColor Cyan
  }
  function Warn([string] $Text) { Say $Text 'Yellow' }

  # A person who has gone to do something else hears that it is their turn.
  function Call([string] $Text) {
    if (-not $Yes) { try { [Console]::Beep(880, 200) } catch { Write-Debug 'No sound here' } }
    Write-Host
    Say $Text 'White'
  }

  function Ask([string] $Question, [bool] $Proposed = $true) {
    if ($Yes) { return $Proposed }
    $answer = Read-Host "  $Question $(if ($Proposed) { '[S/n]' } else { '[s/N]' })"
    if (-not $answer.Trim()) { return $Proposed }
    return $answer.Trim() -match '^(s|y)'
  }

  # The first one is proposed.
  function Select-One([string] $Question, [Collections.Specialized.OrderedDictionary] $Choices) {
    $names = @($Choices.Keys)
    Say $Question 'White'
    for ($index = 0; $index -lt $names.Count; $index += 1) { Say "  $($index + 1). $($Choices[$index])" }
    if ($Yes) { return $names[0] }
    while ($true) {
      $answer = (Read-Host '  Scrivi il numero [1]').Trim()
      if (-not $answer) { return $names[0] }
      $number = 0
      if ([int]::TryParse($answer, [ref] $number) -and $number -ge 1 -and $number -le $names.Count) {
        return $names[$number - 1]
      }
    }
  }

  # Programs, files and addresses ------------------------------------------------------------------

  # Runs a program and returns what it writes. If it does not succeed, its last words say why.
  function Invoke-Program([string] $Program, [string[]] $Arguments = @(), [switch] $Show) {
    # In this version of PowerShell a line among the errors of a program would stop everything.
    $ErrorActionPreference = 'Continue'
    $lines = @(& $Program @Arguments 2>&1 | ForEach-Object {
        if ($Show) { Say "$_" }
        "$_"
      })
    if ($LASTEXITCODE -ne 0) {
      $name = [IO.Path]::GetFileName($Program)
      $why = ($lines | Select-Object -Last 30) -join "`n"
      # Those of JARVIS already say it in the words of a person.
      if ($why -and $name -eq 'node.exe') { throw $why }
      throw "$name si è fermato con il codice ${LASTEXITCODE}: $why"
    }
    return $lines
  }
  # The same, when it is normal that it does not succeed.
  function Get-Output([string] $Program, [string[]] $Arguments = @()) {
    try { return Invoke-Program $Program $Arguments } catch { return $null }
  }
  function Test-Program([string] $Program, [string[]] $Arguments = @()) {
    try { $null = Invoke-Program $Program $Arguments; return $true } catch { return $false }
  }
  function ConvertFrom-Output($Lines) {
    $json = $Lines | Where-Object { $_ -like '{*' } | Select-Object -Last 1
    if ($json) { return $json | ConvertFrom-Json }
  }

  # The value of the condition, or nothing when the time is over.
  function Wait-Until([int] $Seconds, [scriptblock] $Condition, [int] $PauseMs = 500) {
    $end = (Get-Date).AddSeconds($Seconds)
    while ($true) {
      $value = & $Condition
      if ($value) { return $value }
      if ((Get-Date) -ge $end) { return $null }
      Start-Sleep -Milliseconds $PauseMs
    }
  }

  function Invoke-Icacls([string[]] $Arguments) {
    Invoke-Program "$env:SystemRoot\System32\icacls.exe" ($Arguments + '/Q') | Out-Null
  }

  # Runs a program that speaks with the person, in this same window. Returns its exit code.
  function Invoke-Here([string] $Program, [string[]] $Arguments) {
    $quoted = $Arguments | ForEach-Object { if ($_ -match '\s') { "`"$_`"" } else { $_ } }
    $process = Start-Process $Program -ArgumentList $quoted -NoNewWindow -PassThru
    # Read now, or Windows forgets how it has ended.
    $null = $process.Handle
    $process.WaitForExit()
    return $process.ExitCode
  }

  # Runs something with other variables, and puts back those of before.
  function Invoke-With([hashtable] $Variables, [scriptblock] $Action) {
    $before = @{}
    foreach ($name in $Variables.Keys) {
      $before[$name] = [Environment]::GetEnvironmentVariable($name)
      [Environment]::SetEnvironmentVariable($name, $Variables[$name])
    }
    try { & $Action }
    finally {
      foreach ($name in $before.Keys) { [Environment]::SetEnvironmentVariable($name, $before[$name]) }
    }
  }

  function Write-Text([string] $Path, [string] $Text, [bool] $Mark = $false) {
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $Mark))
  }

  function New-Folder([string] $Path) { New-Item -ItemType Directory -Force $Path | Out-Null }

  # The one to use now: during an update the new one is not in its place yet.
  function Get-Node {
    return "$root\node.new\node.exe", "$root\node\node.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
  }

  # Also folders deeper than what the commands of Windows can reach.
  function Remove-Folder([string] $Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $node = Get-Node
    if ($node -and -not $node.StartsWith("$Path\")) {
      $remove = 'fs.rmSync(process.argv[1], { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })'
      Invoke-Program $node @('-e', $remove, $Path) | Out-Null
    }
    if (Test-Path -LiteralPath $Path) { Remove-Item -LiteralPath $Path -Recurse -Force }
  }

  # Somebody may still be looking inside it: the antivirus looks at everything that is new.
  function Move-Folder([string] $Old, [string] $New) {
    for ($attempt = 1; ; $attempt += 1) {
      try { return [IO.Directory]::Move($Old, $New) }
      catch {
        if ($attempt -ge 60) { throw }
        Start-Sleep -Milliseconds 500
      }
    }
  }

  # Puts the new folder in the place of the old one, which stays beside it until all is well.
  function Switch-Folder([string] $Place) {
    if (Test-Path $Place) { Move-Folder $Place "$Place.old" }
    Move-Folder "$Place.new" $Place
  }

  # A file from the network, only if it is exactly the one expected.
  function Get-Download([string] $Name) {
    $url, $sum = $catalog[$Name][$machine]
    New-Folder $places.Work
    $file = Join-Path $places.Work ([IO.Path]::GetFileName($url))
    for ($attempt = 1; $attempt -le 2; $attempt += 1) {
      if ((Test-Path $file) -and (Get-FileHash $file -Algorithm SHA256).Hash -eq $sum) { return $file }
      Remove-Item $file -Force -ErrorAction SilentlyContinue
      Get-File $url $file
    }
    throw "Il file $url non è quello che mi aspettavo: non lo uso. Riprova tra un po'."
  }
  function Get-File([string] $Url, [string] $File) {
    $options = @('--fail', '--location', '--retry', '5', '--retry-delay', '2', '--connect-timeout', '30')
    if ([Console]::IsErrorRedirected) { $options += '--silent', '--show-error' } else { $options += '--progress-bar' }
    if ((Invoke-Here "$env:SystemRoot\System32\curl.exe" ($options + '--output', $File, $Url)) -ne 0) {
      throw "Non riesco a scaricare $Url. Controlla la connessione e riprova."
    }
  }
  function Expand-File([string] $File, [string] $Folder, [string[]] $Options = @()) {
    Remove-Folder $Folder
    New-Folder $Folder
    Invoke-Program "$env:SystemRoot\System32\tar.exe" (@('-xf', $File, '-C', $Folder) + $Options) | Out-Null
  }

  # A folder where only those named can enter. It is never open, not even while it is being made.
  # In what is added, 0x1200a9 reads, 0x1301bf also writes, and 0x1200a8 only passes through.
  function Protect-Folder([string] $Folder, [string] $Others = '') {
    $security = New-Object Security.AccessControl.DirectorySecurity
    $security.SetSecurityDescriptorSddlForm("O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)$Others", 'Owner,Access')
    if (Test-Path -LiteralPath $Folder) { ([IO.DirectoryInfo] $Folder).SetAccessControl($security) }
    else { $null = [IO.Directory]::CreateDirectory($Folder, $security) }
  }

  function New-Random([int] $Length) {
    $bytes = New-Object byte[] $Length
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
    return [Convert]::ToBase64String($bytes)
  }

  # What was installed, and the answers of the person ----------------------------------------------

  function Read-Notes {
    if (-not (Test-Path $places.Notes)) { return @{} }
    $notes = @{}
    $saved = [IO.File]::ReadAllText($places.Notes) | ConvertFrom-Json
    foreach ($property in $saved.PSObject.Properties) { $notes[$property.Name] = $property.Value }
    return $notes
  }
  function Get-Note([string] $Name) { if ($notes.ContainsKey($Name)) { return $notes[$Name] } }
  function Set-Note([string] $Name, $Value) {
    $notes[$Name] = $Value
    Write-Text $places.Notes ($notes | ConvertTo-Json -Depth 5)
  }

  # As Node.js reads them: what is between quotes stays as it is.
  function Get-Setting([string] $Name) {
    if (-not (Test-Path $places.Settings)) { return $null }
    $text = [IO.File]::ReadAllText($places.Settings)
    if ($text -match "(?m)^$Name=(['`"``]?)(.*?)\1\s*$") { return $Matches[2] }
  }
  # The rest of the file, which the person may have written, stays as it is.
  function Set-Setting([string] $Name, [string] $Value) {
    $text = if (Test-Path $places.Settings) { [IO.File]::ReadAllText($places.Settings) } else { '' }
    $line = if ($Value.Contains("'")) { "$Name=``$Value``" } else { "$Name='$Value'" }
    $before = [regex]::Match($text, "(?m)^$Name=.*$")
    if ($before.Success) { $text = $text.Remove($before.Index, $before.Length).Insert($before.Index, $line) }
    else { $text = "$text$line`n" }
    Write-Text $places.Settings $text
  }

  # The computer -----------------------------------------------------------------------------------

  function Test-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    return ([Security.Principal.WindowsPrincipal] $identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  }

  function Get-Address {
    if ($Server) { return "$Server/computer/install.ps1" }
    return "https://raw.githubusercontent.com/$repository/$Ref/infrastructure/windows/install.ps1"
  }

  # The same script with the same options, as they are written for another PowerShell.
  function Get-OwnCommand {
    $options = foreach ($option in $given.GetEnumerator()) {
      if ($option.Key -eq 'From') { continue }
      if ($option.Value -is [switch]) { if ($option.Value) { "-$($option.Key)" } }
      else { "-$($option.Key) '$("$($option.Value)" -replace "'", "''" -replace '"', '')'" }
    }
    $script = if ($From) { "'$($From -replace "'", "''")'" }
    else { "([scriptblock]::Create((irm '$(Get-Address)')))" }
    return "-NoProfile -ExecutionPolicy Bypass -Command `"& $((@($script) + $options + '-OwnWindow') -join ' ')`""
  }
  # Opens the right PowerShell with the right permissions.
  function Open-OwnWindow {
    if ($OwnWindow) { throw 'Serve un account che possa amministrare questo computer.' }
    $windows = if ([Environment]::Is64BitProcess) { 'System32' } else { 'Sysnative' }
    $program = "$env:SystemRoot\$windows\WindowsPowerShell\v1.0\powershell.exe"
    try { Start-Process $program -Verb RunAs -ArgumentList (Get-OwnCommand) }
    catch { throw 'Serve il permesso di amministratore: rilancia la riga e rispondi Sì alla domanda di Windows.' }
    Say 'Continuo nella finestra che si è appena aperta.' 'White'
  }

  # The kind of processor, on a Windows that is good for JARVIS.
  function Get-Machine {
    $kind = "$([Runtime.InteropServices.RuntimeInformation]::OSArchitecture)"
    if ($kind -notin 'X64', 'Arm64') { throw 'JARVIS ha bisogno di Windows a 64 bit.' }
    if ([Environment]::OSVersion.Version.Build -lt 17763) {
      throw 'JARVIS ha bisogno di Windows 11, oppure di Windows 10 aggiornato (versione 1809 o successiva).'
    }
    if ("$($ExecutionContext.SessionState.LanguageMode)" -ne 'FullLanguage') {
      throw "Su questo computer PowerShell è limitato e l'installazione non può lavorare: lo ha deciso chi lo amministra, oppure è acceso il Controllo intelligente delle app (Smart App Control), che sta in Sicurezza di Windows."
    }
    return $kind
  }

  function Assert-OwnFolders {
    foreach ($folder in $root, $data) {
      if (-not (Test-Path $folder)) { continue }
      # Anybody can create a folder there: one made by others could hold a trap.
      $owner = (Get-Acl $folder).GetOwner([Security.Principal.SecurityIdentifier]).Value
      if ($owner -notin 'S-1-5-32-544', 'S-1-5-18') {
        throw "La cartella $folder esiste già e non l'ha creata JARVIS. Guarda che cosa contiene, spostala e riprova."
      }
    }
  }

  # Far from those that programmers use. Windows keeps some for itself: only trying says which.
  function Get-FreePort {
    $busy = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port
    foreach ($port in 4750..4849) {
      if ($port -in $busy) { continue }
      $listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), $port
      try { $listener.Start(); return $port }
      catch { continue }
      finally { $listener.Stop() }
    }
    throw 'Le porte da 4750 a 4849 di questo computer sono tutte occupate.'
  }

  function Get-DiskRoot {
    return [IO.DriveInfo]::GetDrives() |
      Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady -and $_.DriveFormat -in 'NTFS', 'ReFS' } |
      ForEach-Object { $_.RootDirectory.FullName }
  }

  # The programs -----------------------------------------------------------------------------------

  # Git for Windows, when the computer has one that everybody can use.
  function Get-SharedGit {
    if ($PrivateGit) { return }
    try { $folder = (Get-ItemPropertyValue 'HKLM:\SOFTWARE\GitForWindows' 'InstallPath').TrimEnd('\') } catch { return }
    if ($folder.StartsWith("$env:ProgramFiles\") -and (Test-Path "$folder\bin\bash.exe")) { return $folder }
  }
  function Get-Git {
    $shared = Get-SharedGit
    if ($shared) { return $shared } else { return "$root\git" }
  }
  function Get-Claude { if ($Claude) { return $Claude } else { return "$root\claude\claude.exe" } }

  function Test-Missing([string] $Name, [string] $File) {
    return (Get-Note $Name) -ne $catalog[$Name].Version -or -not (Test-Path "$root\$File")
  }

  # They are put beside those in use, which go on working in the meantime.
  function Get-Programs {
    # What a work that did not finish has left.
    foreach ($name in $folders) { Remove-Folder "$root\$name.new" }
    if (Test-Missing 'Node' 'node\node.exe') {
      Say "Node.js $($catalog.Node.Version)"
      Expand-File (Get-Download 'Node') "$root\node.new" @('--strip-components', '1')
    }
    if (-not $Claude -and (Test-Missing 'Claude' 'claude\claude.exe')) {
      Say "Claude Code $($catalog.Claude.Version)"
      Expand-File (Get-Download 'Claude') "$root\claude.new" @('--strip-components', '1')
    }
    $shared = Get-SharedGit
    if ($shared) { Say "Git: uso quello che c'è già, in $shared" }
    elseif (Test-Missing 'Git' 'git\bin\bash.exe') {
      Say "Git $($catalog.Git.Version)"
      # It opens without questions, and at the end it prepares itself. These are the only words it knows:
      # with any other one it would not read those that follow.
      $process = Start-Process (Get-Download 'Git') -ArgumentList '-y', "-o`"$root\git.new`"" -PassThru
      $process.WaitForExit()
      if (-not (Test-Path "$root\git.new\bin\bash.exe")) { throw 'Git non si è aperto: riprova.' }
    }
  }

  # The commit that a .zip of the repository comes from is written at its end.
  function Get-Commit([string] $Archive) {
    $file = [IO.File]::OpenRead($Archive)
    try {
      $bytes = New-Object byte[] 40
      $null = $file.Seek(-40, 'End')
      $null = $file.Read($bytes, 0, 40)
    }
    finally { $file.Dispose() }
    $commit = [Text.Encoding]::ASCII.GetString($bytes)
    if ($commit -match '^[0-9a-f]{40}$') { return $commit }
  }

  function New-Server {
    if ($Package) {
      $copy = 'fs.cpSync(process.argv[1], process.argv[2], { recursive: true })'
      Invoke-Program (Get-Node) @('-e', $copy, $Package, "$root\server.new") | Out-Null
      # Where it comes from is not written anywhere.
      $fresh.Commit = ''
      return
    }
    $work = $places.Work
    $archive = $Source
    if (-not $archive) {
      $archive = "$work\jarvis.zip"
      New-Folder $work
      Get-File "https://codeload.github.com/$repository/zip/$Ref" $archive
    }
    $commit = Get-Commit $archive
    if ($commit -and $commit -eq (Get-Note 'Commit') -and (Test-Path $places.Main)) { return Say "È già l'ultima versione." }
    if ((New-Object IO.DriveInfo $work).AvailableFreeSpace -lt 4GB) {
      throw 'Servono almeno 4 GB liberi: quasi tutti tornano liberi alla fine.'
    }
    Expand-File $archive "$work\source" @('--strip-components', '1')
    Expand-File (Get-Download 'Pnpm') "$work\pnpm" @('--strip-components', '1')
    Say 'Ci vogliono alcuni minuti.'
    foreach ($folder in 'home', 'temp') { New-Folder "$work\$folder" }
    # What it needs only now stays in the folder that is deleted at the end.
    $variables = @{
      JARVIS_PNPM = "$work\pnpm\bin\pnpm.cjs"; npm_config_store_dir = "$work\store"; npm_config_cache = "$work\cache"
      PATH = "$(Split-Path (Get-Node));$env:SystemRoot\System32;$env:SystemRoot"
      TEMP = "$work\temp"; TMP = "$work\temp"
    }
    foreach ($name in 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CACHE_HOME') { $variables[$name] = "$work\home" }
    Invoke-With $variables {
      Invoke-Program (Get-Node) @("$work\source\scripts\pack.mjs", '--from-scratch', "$root\server.new") -Show | Out-Null
    }
    $fresh.Commit = "$commit"
  }

  function New-ComputerProgram {
    New-Folder "$root\computer.new"
    $file = "$root\computer.new\jarvis-computer.mjs"
    if ($Server) { Get-File "$Server/computer/jarvis-computer.mjs" $file }
    else {
      $made = "$root\server.new", "$root\server" | Where-Object { Test-Path $_ } | Select-Object -First 1
      Copy-Item "$made\apps\backend\dist\computer\jarvis-computer.mjs" $file
    }
    # Better now than when the old one has already gone.
    Invoke-Program (Get-Node) @($file, 'version') | Out-Null
  }

  # Node.js is the last one: it is what takes away the others.
  $folders = 'git', 'claude', 'server', 'computer', 'node'

  # From here on the new programs are in use. Those of before wait beside them until all is well.
  function Switch-Program {
    foreach ($name in $folders) { Remove-Folder "$root\$name.old" }
    Stop-Jarvis
    foreach ($name in $folders) { if (Test-Path "$root\$name.new") { Switch-Folder "$root\$name" } }
  }
  function Undo-Switch {
    Stop-Jarvis
    foreach ($name in $folders) {
      if (-not (Test-Path "$root\$name.old")) { continue }
      Remove-Folder "$root\$name"
      Move-Folder "$root\$name.old" "$root\$name"
    }
    if (-not $Server) {
      try { Start-Server }
      catch {
        Warn 'Nemmeno la versione di prima risponde. Per tornare ai dati di allora, in un terminale aperto come amministratore scrivi:'
        Warn '  jarvis-server restore latest'
      }
    }
    Start-Task $computerTask
  }
  function Complete-Switch {
    foreach ($name in $folders) { Remove-Folder "$root\$name.old" }
    foreach ($name in 'Node', 'Git', 'Claude') { if (Test-Path "$root\$name") { Set-Note $name $catalog[$name].Version } }
    if ($null -ne $fresh.Commit) { Set-Note 'Commit' $fresh.Commit }
  }

  # What runs --------------------------------------------------------------------------------------

  function Invoke-Server([string[]] $Words) {
    return Invoke-Program (Get-Node) (@($places.Main, "--settings=$($places.Settings)") + $Words)
  }
  function Invoke-ComputerProgram([string[]] $Words, [switch] $Show) {
    return Invoke-Program (Get-Node) (@($places.Computer) + $Words) -Show:$Show
  }
  function Get-ServerStatus {
    try { return ConvertFrom-Output (Invoke-Server @('status', '--json')) } catch { return $null }
  }
  function Get-ComputerStatus {
    try { return ConvertFrom-Output (Invoke-ComputerProgram @('status', '--json')) } catch { return $null }
  }

  # Starts with Windows, before anybody has signed in, and again within a minute if it ends.
  function New-TaskXml([string] $Note, [string] $Who, [string] $Arguments) {
    $escape = { [Security.SecurityElement]::Escape($args[0]) }
    return @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>$(& $escape $Note)</Description></RegistrationInfo>
  <Triggers>
    <BootTrigger><Enabled>true</Enabled></BootTrigger>
    <TimeTrigger>
      <Repetition><Interval>PT1M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
      <StartBoundary>2026-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author">$Who<RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <Enabled>false</Enabled>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>$(& $escape "$root\node\node.exe")</Command>
      <Arguments>$(& $escape $Arguments)</Arguments>
      <WorkingDirectory>$(& $escape $root)</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@
  }

  function Get-Task([string[]] $Names = @($serverTask, $computerTask)) {
    return Get-ScheduledTask -TaskPath '\' -TaskName $Names -ErrorAction SilentlyContinue
  }

  function Stop-Jarvis {
    Get-Task | Disable-ScheduledTask | Out-Null
    # It finishes what it is saving.
    if ((Test-Path $places.Main) -and (Test-Path $places.Settings)) {
      try { $null = Invoke-Server @('stop') } catch { Write-Debug "$_" }
    }
    Get-Task | Stop-ScheduledTask
    Stop-Account
    $still = { -not (Get-CimInstance Win32_Process | Where-Object { "$($_.ExecutablePath)" -like "$root\*" }) }
    if (-not (Wait-Until 30 $still)) { throw 'I programmi di JARVIS non si sono fermati: riavvia il computer e riprova.' }
  }
  function Start-Task([string] $Name) {
    Get-Task $Name | ForEach-Object {
      $_ | Enable-ScheduledTask | Out-Null
      $_ | Start-ScheduledTask
    }
  }
  function Start-Server {
    Start-Task $serverTask
    if (Wait-Until 180 { Get-ServerStatus } 1000) { return }
    $log = Get-Content $places.Log -Tail 15 -Encoding UTF8 -ErrorAction SilentlyContinue
    throw "Il server non è partito. Le sue ultime parole:`n$($log -join "`n")"
  }

  # The account of JARVIS --------------------------------------------------------------------------

  function Get-Account { return Get-LocalUser -Name $accountName -ErrorAction SilentlyContinue }
  function Stop-Account {
    if (Get-Account) { $null = Get-Output "$env:SystemRoot\System32\taskkill.exe" @('/F', '/FI', "USERNAME eq $accountName") }
  }

  # Takes away the personal folder of an account. Windows can keep it open until the next start, also when no
  # program of that account is left.
  function Remove-Profile([string] $Sid) {
    $filter = "SID='$Sid'"
    $personal = Get-CimInstance Win32_UserProfile -Filter $filter
    if (-not $personal) { return }
    $folder = $personal.LocalPath
    $isGone = Wait-Until 10 {
      Get-CimInstance Win32_UserProfile -Filter $filter | Remove-CimInstance -ErrorAction SilentlyContinue
      -not (Test-Path -LiteralPath $folder) -and -not (Get-CimInstance Win32_UserProfile -Filter $filter)
    } 2000
    if (-not $isGone) { Register-Cleanup $Sid $folder }
  }
  # Has Windows do it as soon as it starts. The task goes away only once it has succeeded.
  function Register-Cleanup([string] $Sid, [string] $Folder) {
    $name = "$cleanupTask $($Sid.Split('-')[-1])"
    $path = $Folder.Replace("'", "''")
    # Not encoded: who finds it must be able to read what it does. It insists for ten minutes: with a file
    # that another program has open, Windows can forget the account and leave a part of its folder.
    $code = "foreach (`$time in 1..120) { " +
    "`$known = Get-CimInstance Win32_UserProfile | Where-Object SID -eq '$Sid'; " +
    "if (`$known) { `$known | Remove-CimInstance -ErrorAction SilentlyContinue } " +
    "elseif (Test-Path -LiteralPath '$path') { cmd.exe /c rd /s /q '$path' } " +
    "else { schtasks.exe /Delete /TN '$name' /F; exit }; Start-Sleep 5 }"
    $task = @{
      TaskName    = $name
      Description = 'Elimina la cartella personale di un account che non serve più, poi si toglie da sola.'
      Trigger     = New-ScheduledTaskTrigger -AtStartup
      Principal   = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
      Settings    = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
      Action      = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
        -Argument "-NoProfile -Command `"$code`""
    }
    Register-ScheduledTask @task -Force | Out-Null
  }

  # Windows has no command for the rights of an account.
  function Set-AccountRight([string] $Sid, [string[]] $Names, [bool] $Give) {
    if (-not ('JarvisRights' -as [type])) {
      Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Principal;

public static class JarvisRights {
  [StructLayout(LayoutKind.Sequential)]
  struct Text { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }

  [StructLayout(LayoutKind.Sequential)]
  struct Attributes {
    public int Length; public IntPtr RootDirectory; public IntPtr ObjectName;
    public int Flags; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService;
  }

  [DllImport("advapi32.dll")]
  static extern uint LsaOpenPolicy(IntPtr system, ref Attributes attributes, int access, out IntPtr policy);
  [DllImport("advapi32.dll")]
  static extern uint LsaAddAccountRights(IntPtr policy, byte[] account, Text[] rights, int count);
  [DllImport("advapi32.dll")]
  static extern uint LsaRemoveAccountRights(
    IntPtr policy, byte[] account, [MarshalAs(UnmanagedType.U1)] bool all, Text[] rights, int count);
  [DllImport("advapi32.dll")]
  static extern uint LsaClose(IntPtr policy);
  [DllImport("advapi32.dll")]
  static extern int LsaNtStatusToWinError(uint status);

  // The account may have none: then there is nothing to take away.
  const uint NothingThere = 0xC0000034;
  const int CreateAccountAndLookupNames = 0x810;

  static void Check(uint status) {
    if (status != 0 && status != NothingThere) throw new Win32Exception(LsaNtStatusToWinError(status));
  }

  public static void Set(string sid, string[] names, bool give) {
    var identifier = new SecurityIdentifier(sid);
    var account = new byte[identifier.BinaryLength];
    identifier.GetBinaryForm(account, 0);
    var attributes = new Attributes { Length = Marshal.SizeOf(typeof(Attributes)) };
    IntPtr policy;
    Check(LsaOpenPolicy(IntPtr.Zero, ref attributes, CreateAccountAndLookupNames, out policy));
    var rights = new Text[names.Length];
    try {
      for (var index = 0; index < names.Length; index += 1) {
        rights[index].Buffer = Marshal.StringToHGlobalUni(names[index]);
        rights[index].Length = (ushort)(names[index].Length * 2);
        rights[index].MaximumLength = (ushort)(names[index].Length * 2 + 2);
      }
      Check(give
        ? LsaAddAccountRights(policy, account, rights, rights.Length)
        : LsaRemoveAccountRights(policy, account, false, rights, rights.Length));
    } finally {
      foreach (var right in rights) if (right.Buffer != IntPtr.Zero) Marshal.FreeHGlobal(right.Buffer);
      LsaClose(policy);
    }
  }
}
'@
    }
    [JarvisRights]::Set($Sid, $Names, $Give)
  }
  # It works only for a task: nobody can sign in with it, neither here nor from the network.
  $accountRights = 'SeBatchLogonRight', 'SeDenyInteractiveLogonRight', 'SeDenyRemoteInteractiveLogonRight', 'SeDenyNetworkLogonRight'

  # Made only for JARVIS. Its password is new each time, nobody sees it and nobody needs it. It is in
  # no group: it has what everybody has, and Windows does not offer it to those who sign in.
  function Set-Account {
    $password = "$(New-Random 32)aA1!"
    $secret = ConvertTo-SecureString $password -AsPlainText -Force
    $account = Get-Account
    if ($account -and $account.Description -ne $accountNote) {
      throw "Su questo computer c'è già un account «$accountName» che non ho creato io. Cambiagli nome, poi riprova."
    }
    if ($account) {
      $account | Set-LocalUser -Password $secret
      $account | Enable-LocalUser
    }
    else {
      $account = New-LocalUser $accountName -Description $accountNote -FullName 'JARVIS' -Password $secret `
        -AccountNeverExpires -PasswordNeverExpires -UserMayNotChangePassword
    }
    Set-AccountRight $account.SID.Value $accountRights $true
    return @{ Sid = $account.SID.Value; Password = $password }
  }

  # In the folders of a disk everybody can usually read and write: not this account. Where JARVIS is
  # allowed to work a permission given there counts more than this one, which comes from above.
  function Close-Disk([string] $Sid) {
    foreach ($disk in Get-DiskRoot) {
      $isDone = @((Get-Acl $disk).GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]) |
          Where-Object { $_.IdentityReference.Value -eq $Sid -and "$($_.AccessControlType)" -eq 'Deny' }).Count -ge 2
      if ($isDone) { continue }
      Say "Chiudo il disco $disk a JARVIS: se è molto pieno ci vuole qualche minuto."
      # What is inside, and then new things in the disk itself.
      Invoke-Icacls @($disk, '/deny', "*${Sid}:(OI)(CI)(IO)(F)", "*${Sid}:(AD,WD)")
    }
    Invoke-Icacls @($env:PUBLIC, '/deny', "*${Sid}:(OI)(CI)(F)")
  }
  function Open-Disk([string] $Sid) {
    foreach ($folder in @(Get-DiskRoot) + $env:PUBLIC) { Invoke-Icacls @($folder, '/remove', "*$Sid") }
  }

  # The other devices of the house, the Tailscale ones and whatever else has a private address.
  $privateNetworks = '10.0.0.0-10.255.255.255', '100.64.0.0-100.127.255.255', '169.254.0.0-169.254.255.255',
  '172.16.0.0-172.31.255.255', '192.168.0.0-192.168.255.255'

  function ConvertTo-Number([string] $Address) {
    $bytes = ([Net.IPAddress] $Address).GetAddressBytes()
    [Array]::Reverse($bytes)
    return [int64] [BitConverter]::ToUInt32($bytes, 0)
  }
  function ConvertTo-Address([int64] $Number) {
    $bytes = [BitConverter]::GetBytes([uint32] $Number)
    [Array]::Reverse($bytes)
    return "$([Net.IPAddress] $bytes)"
  }
  # The same networks without one address.
  function Remove-Address([string[]] $Networks, [string] $Address) {
    $hole = ConvertTo-Number $Address
    foreach ($network in $Networks) {
      $first, $last = $network -split '-' | ForEach-Object { ConvertTo-Number $_ }
      if ($hole -lt $first -or $hole -gt $last) { $network; continue }
      if ($hole -gt $first) { "$(ConvertTo-Address $first)-$(ConvertTo-Address ($hole - 1))" }
      if ($hole -lt $last) { "$(ConvertTo-Address ($hole + 1))-$(ConvertTo-Address $last)" }
    }
  }

  function Set-Firewall([string] $Sid) {
    $networks = $privateNetworks
    # Only this one has to be reached, when it is in the house.
    if ($Server) {
      $addresses = [Net.Dns]::GetHostAddresses(([uri] $Server).DnsSafeHost) | Where-Object { $_.AddressFamily -eq 'InterNetwork' }
      foreach ($address in $addresses) { $networks = @(Remove-Address $networks "$address") }
    }
    Get-NetFirewallRule -Name $firewallRule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $firewallRule -DisplayName 'JARVIS: niente rete di casa' -Group 'JARVIS' `
      -Description "I lavori di JARVIS vanno su Internet, non sugli altri dispositivi della tua rete." `
      -Direction Outbound -Action Block -Profile Any -LocalUser "D:(A;;CC;;;$Sid)" `
      -RemoteAddress (@($networks) + 'fc00::/7' + 'fe80::/10') | Out-Null
    if (Get-NetFirewallProfile | Where-Object { "$($_.Enabled)" -ne 'True' }) {
      Warn 'Il firewall di Windows è spento, almeno in parte: finché resta così JARVIS può raggiungere la tua rete di casa.'
    }
  }

  # Commits are made in the name of the person, but without their credentials.
  function Set-GitIdentity {
    $file = "$data\computer\gitconfig"
    if (Test-Path $file) { return }
    $git = "$(Get-Git)\cmd\git.exe"
    $name = Get-Output $git @('config', '--global', 'user.name')
    $mail = Get-Output $git @('config', '--global', 'user.email')
    $values = [ordered] @{
      'user.name'         = $(if ($name) { $name } else { 'JARVIS' })
      'user.email'        = $(if ($mail) { $mail } else { 'jarvis@localhost' })
      # The files belong to the person, and it is the person who has chosen the folders.
      'safe.directory'    = '*'
      'core.longpaths'    = 'true'
      'core.autocrlf'     = 'true'
      'init.defaultBranch' = 'main'
    }
    foreach ($key in $values.Keys) { Invoke-Program $git @('config', '--file', $file, $key, $values[$key]) | Out-Null }
  }

  function Set-Isolation {
    $account = Set-Account
    $sid = $account.Sid
    Protect-Folder $data "(A;;0x1200a8;;;LS)(A;;0x1200a8;;;$sid)"
    Protect-Folder "$data\computer" "(A;OICI;0x1200a9;;;$sid)"
    foreach ($name in 'state', 'claude') { Protect-Folder "$data\computer\$name" "(A;OICI;0x1301bf;;;$sid)" }
    Close-Disk $sid
    Set-Firewall $sid
    Set-GitIdentity
    Invoke-ComputerProgram @('configure', '--account', $accountName, '--claude', (Get-Claude), '--claude-folder', "$data\computer\claude",
      '--path', "$(Get-Git)\cmd", '--path', "$root\node") | Out-Null
    $who = "<UserId>$env:COMPUTERNAME\$accountName</UserId><LogonType>Password</LogonType>"
    $xml = New-TaskXml 'Lavora sui tuoi progetti per JARVIS, solo nelle cartelle che hai scelto.' $who "`"$($places.Computer)`" run"
    Register-ScheduledTask $computerTask -Xml $xml -User "$env:COMPUTERNAME\$accountName" -Password $account.Password -Force | Out-Null
  }

  # The server -------------------------------------------------------------------------------------

  # The server reads its settings and cannot change them. It writes only where it has to.
  function Set-Server {
    Protect-Folder "$data\server" '(A;OICI;0x1200a9;;;LS)'
    foreach ($name in 'data', 'log', 'claude') { Protect-Folder "$data\server\$name" '(A;OICI;0x1301bf;;;LS)' }
    if (-not (Test-Path $places.Settings)) {
      $port = Get-FreePort
      Write-Text $places.Settings "# Le impostazioni di JARVIS su questo computer. Le altre sono in apps/backend/.env.example.`n"
      foreach ($pair in @(
          @('NODE_ENV', 'production'), @('HOST', '127.0.0.1'), @('PORT', $port), @('PUBLIC_URL', "http://localhost:$port"),
          @('TRUSTED_PROXIES', 'loopback'), @('MAX_ACCOUNTS', '1'), @('DATA_DIR', "$data\server\data"),
          @('LOG_FILE', $places.Log), @('JWT_SECRET', (New-Random 48)), @('ENCRYPTION_KEYS', "k1:$(New-Random 32)")
        )) { Set-Setting $pair[0] $pair[1] }
    }
    # These depend on where the programs are.
    Set-Setting 'WEB_DIR' "$root\server\web"
    Set-Setting 'CLAUDE_COMMAND' (Get-Claude)
    Set-Setting 'CLAUDE_CONFIG_DIR' "$data\server\claude"
    Set-Setting 'CLAUDE_CODE_GIT_BASH_PATH' "$(Get-Git)\bin\bash.exe"
    Set-Brain
    $xml = New-TaskXml 'Il server di JARVIS su questo computer.' "<UserId>$localService</UserId>" `
      "`"$($places.Main)`" `"--settings=$($places.Settings)`""
    Register-ScheduledTask $serverTask -Xml $xml -Force | Out-Null
  }

  function Set-Brain {
    if ($choices.Brain) { Set-Setting 'AI_PROVIDER' $choices.Brain }
    if ($choices.Key) { Set-Setting 'OPENAI_API_KEY' $choices.Key }
  }

  # The sign-in to Claude happens in the browser of the person: JARVIS never sees a password. It is
  # done once for who answers and once for who works on the projects, that must not share anything.
  function Connect-Claude([string] $Folder, [string] $Why) {
    $program = Get-Claude
    $words = @()
    if ($program -match '\.[cm]?js$') {
      $words = @($program)
      $program = Get-Node
    }
    $variables = @{
      CLAUDE_CONFIG_DIR = $Folder; CLAUDE_CODE_GIT_BASH_PATH = "$(Get-Git)\bin\bash.exe"; DISABLE_UPDATES = '1'
      ANTHROPIC_API_KEY = $null; ANTHROPIC_AUTH_TOKEN = $null; CLAUDE_CODE_OAUTH_TOKEN = $null
    }
    $later = 'Potrai farlo dopo, da «Gestisci JARVIS» nel menu Start.'
    Invoke-With $variables {
      while (-not (Test-Program $program ($words + 'auth' + 'status'))) {
        # Nobody is here to do it.
        if ($Yes) { return Warn "Manca l'accesso a Claude: $Why $later" }
        Call "Accedi a Claude con il tuo account: $Why"
        Say 'Si apre il browser. Se ti dà un codice, incollalo qui.'
        $null = Invoke-Here $program ($words + 'auth' + 'login')
        if (Test-Program $program ($words + 'auth' + 'status')) { return }
        Warn "L'accesso non è riuscito."
        if (-not (Ask 'Riprovo?')) { return Warn $later }
      }
    }
  }
  # Who answers needs it only when it is Claude, and who works only when the person has asked for it.
  function Connect-Brain {
    if (-not $Server -and (Get-Setting 'AI_PROVIDER') -eq 'claude') {
      Connect-Claude "$data\server\claude" 'serve per rispondere.'
    }
    if ($choices.Programmer) { Connect-Claude "$data\computer\claude" 'serve per lavorare sui tuoi progetti.' }
  }

  # The iPhone -------------------------------------------------------------------------------------

  $tailscale = "$env:ProgramFiles\Tailscale\tailscale.exe"
  function Get-TailscaleStatus {
    $lines = Get-Output $tailscale @('status', '--json')
    if ($lines) { return ($lines -join "`n") | ConvertFrom-Json }
  }
  function Get-TailscaleName {
    $status = Get-TailscaleStatus
    if ($status -and $status.BackendState -eq 'Running') { return $status.Self.DNSName.TrimEnd('.') }
  }

  # Opened by the desktop, and not by this window, which can do too much.
  function Open-Page([string] $Address) { Start-Process "$env:SystemRoot\explorer.exe" "`"$Address`"" }

  # Runs a program that may ask the person to open an address, and opens it for them.
  function Invoke-WithPage([string] $Program, [string[]] $Arguments, [string] $Why, [scriptblock] $IsDone) {
    $said = "$($places.Work)\said.txt"
    New-Folder $places.Work
    Set-Content $said ''
    $process = Start-Process $Program -ArgumentList $Arguments -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput $said -RedirectStandardError "$said.errors"
    $seen = @{ Page = ''; Ended = $null }
    try {
      $done = Wait-Until 900 {
        $text = (Get-Content $said, "$said.errors" -ErrorAction SilentlyContinue) -join "`n"
        if ($text -match 'https://login\.tailscale\.com/\S+' -and $Matches[0] -ne $seen.Page) {
          $seen.Page = $Matches[0]
          Call $Why
          Say "Si apre il browser su $($seen.Page)"
          if (-not $Yes) { Open-Page $seen.Page }
        }
        if (& $IsDone) { return 'done' }
        # What it was waiting for may need a moment more than the program itself.
        if ($process.HasExited -and -not $seen.Ended) { $seen.Ended = Get-Date }
        if ($seen.Ended -and ((Get-Date) - $seen.Ended).TotalSeconds -gt 10) { return 'ended' }
      }
      return $done -eq 'done'
    }
    finally {
      if (-not $process.HasExited) { $process.Kill() }
      Remove-Item $said, "$said.errors" -Force -ErrorAction SilentlyContinue
    }
  }

  # What Tailscale already gives to the other devices: where each port leads.
  function Get-Door([string] $Json) {
    $doors = @{}
    $served = ConvertFrom-Json $Json
    if ($served -and $served.PSObject.Properties['Web']) {
      foreach ($door in $served.Web.PSObject.Properties) {
        $doors[($door.Name -split ':')[-1]] = "$($door.Value | ConvertTo-Json -Depth 5 -Compress)"
      }
    }
    return $doors
  }

  # Encrypted, and only for the devices of the person: nothing is opened on the router.
  function Connect-Phone {
    if (-not (Test-Path $tailscale)) {
      Say "Tailscale $($catalog.Tailscale.Version)"
      $file = Get-Download 'Tailscale'
      $process = Start-Process "$env:SystemRoot\System32\msiexec.exe" -ArgumentList '/i', "`"$file`"", '/qn', '/norestart' -PassThru
      $null = $process.Handle
      $process.WaitForExit()
      # 3010 asks to restart the computer, which can wait.
      if ($process.ExitCode -notin 0, 3010) { throw "Tailscale non si è installato: codice $($process.ExitCode)" }
      Set-Note 'Tailscale' $true
    }
    $null = Wait-Until 60 { Get-TailscaleStatus }
    if (-not (Get-TailscaleName)) {
      # It goes on also when nobody has signed in on the computer.
      $isIn = Invoke-WithPage $tailscale @('up', '--unattended') `
        'Accedi a Tailscale, o crea un account gratuito: serve lo stesso anche sul telefono.' { Get-TailscaleName }
      if (-not $isIn) { throw "l'accesso a Tailscale non è stato completato" }
    }
    $null = Get-Output $tailscale @('set', '--unattended')
    $name = Get-TailscaleName
    $address = "http://127.0.0.1:$(Get-Setting 'PORT')"

    $doors = Get-Door ((Invoke-Program $tailscale @('serve', 'status', '--json')) -join "`n")
    # The one of before, if there is one. The others may belong to another program of the person.
    $port = $doors.Keys | Where-Object { $doors[$_].Contains($address) } | Select-Object -First 1
    if (-not $port) {
      $port = '443', '8443', '10000' | Where-Object { -not $doors.ContainsKey($_) } | Select-Object -First 1
      $isOpen = Invoke-WithPage $tailscale @('serve', '--bg', '--yes', "--https=$port", $address) `
        'Permetti a Tailscale di dare a JARVIS un indirizzo cifrato: serve una volta sola.' {
        ((Get-Output $tailscale @('serve', 'status', '--json')) -join '').Contains($address)
      }
      if (-not $isOpen) { throw "l'indirizzo cifrato non è stato attivato" }
      Set-Note 'TailscalePort' $port
    }
    Set-Setting 'PUBLIC_URL' "https://$name$(if ($port -ne '443') { ":$port" })"
  }

  # What can go wrong here must not stop the rest: the phone can wait.
  function Connect-PhoneOrLater {
    try { Connect-Phone }
    catch {
      Warn "Per ora JARVIS si apre solo da questo computer: $($_.Exception.Message)."
      Warn "Per l'iPhone riprova quando vuoi da «Gestisci JARVIS» nel menu Start."
    }
  }

  function Show-Phone {
    $address = Get-Setting 'PUBLIC_URL'
    if ($address -notlike 'https://*') { return }
    Say
    Say "Sull'iPhone:" 'White'
    Say '1. installa Tailscale dall''App Store e accedi con lo stesso account'
    Say '2. inquadra questo codice con la fotocamera'
    Say '3. in Safari tocca Condividi e poi «Aggiungi alla schermata Home»'
    Say
    Invoke-Server @('qr') | ForEach-Object { Write-Host "    $_" }
  }

  # The end of the work ----------------------------------------------------------------------------

  function Connect-Computer {
    $known = Get-ComputerStatus
    $isLinked = $known -and $known.server
    $address = $Server
    $ticket = $Code
    if (-not $Server) {
      $address = "http://127.0.0.1:$(Get-Setting 'PORT')"
      $status = Get-ServerStatus
      if (-not $status.account) {
        Call 'Crea il tuo account nella pagina che si apre: sarai la sola persona a poter usare questo JARVIS.'
        Say $status.address
        if (-not $Yes) { Open-Page $status.address }
        $status = Wait-Until 1800 { $now = Get-ServerStatus; if ($now -and $now.account) { $now } } 2000
        if (-not $status) { throw "L'account non è stato creato. Quando vuoi rilancia la stessa riga: manca solo questo." }
      }
      # The data may be those of another time, or of a copy.
      if (-not $isLinked -or $status.computers -eq 0) { $ticket = (ConvertFrom-Output (Invoke-Server @('code', '--json'))).code }
    }
    if ($ticket) {
      $words = @('link', '--server', $address, '--code', $ticket, '--name', $env:COMPUTERNAME)
      Invoke-ComputerProgram $words -Show | Out-Null
    }
    elseif (-not $isLinked) { throw 'Il computer non è collegato: serve un codice nuovo, che si legge nell''app in Altro > Computer.' }
    Start-Task $computerTask
    $found = Wait-Until 60 { $now = Get-ComputerStatus; if ($now -and $now.connected) { $now } } 1000
    if (-not $found) {
      $log = Get-Content "$data\computer\state\log.txt" -Tail 15 -Encoding UTF8 -ErrorAction SilentlyContinue
      throw "Il programma del computer non si collega. Le sue ultime parole:`n$($log -join "`n")"
    }
    if (-not $found.isolated) { throw "I lavori di JARVIS non usano l'account «$accountName»: non mi fido, e mi fermo." }
  }

  $power = [ordered] @{ standby = 'SUB_SLEEP STANDBYIDLE'; hibernate = 'SUB_SLEEP HIBERNATEIDLE'; lid = 'SUB_BUTTONS LIDACTION' }
  function Set-Power([string] $Name, [int64] $Value) {
    Invoke-Program "$env:SystemRoot\System32\powercfg.exe" (@('/setacvalueindex', 'SCHEME_CURRENT') + ($power[$Name] -split ' ') + "$Value") | Out-Null
  }
  # Only while it is plugged in. What it was before is written down, to be put back.
  function Set-Awake {
    $before = @{}
    foreach ($name in $power.Keys) {
      $lines = Get-Output "$env:SystemRoot\System32\powercfg.exe" (@('/query', 'SCHEME_CURRENT') + ($power[$name] -split ' '))
      # The last two numbers are those in use: plugged in, and on battery.
      $values = @([regex]::Matches(($lines -join "`n"), ':\s*0x([0-9a-f]+)\s*$', 'IgnoreCase, Multiline'))
      if ($values.Count -lt 2) { continue }
      $before[$name] = [Convert]::ToInt64($values[-2].Groups[1].Value, 16)
      Set-Power $name 0
    }
    Invoke-Program "$env:SystemRoot\System32\powercfg.exe" @('/setactive', 'SCHEME_CURRENT') | Out-Null
    if (-not (Get-Note 'Power')) { Set-Note 'Power' $before }
  }

  $uninstallKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\JARVIS'
  $startMenu = "$env:ProgramData\Microsoft\Windows\Start Menu\Programs"
  $pathKey = 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment'

  # The folders where Windows looks for the commands. The names of folders written with % stay so.
  function Set-CommandFolder([string] $Folder, [bool] $Add) {
    $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($pathKey, $true)
    try {
      $all = @("$($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames'))" -split ';' | Where-Object { $_ -and $_ -ne $Folder })
      if ($Add) { $all += $Folder }
      $key.SetValue('Path', ($all -join ';'), 'ExpandString')
    }
    finally { $key.Dispose() }
    # Tells the open programs that something has changed.
    [Environment]::SetEnvironmentVariable('JARVIS_INSTALLED', $null, 'Machine')
  }

  function Set-Shortcut {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut("$startMenu\Gestisci JARVIS.lnk")
    $link.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $link.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$root\install.ps1`" -Menu"
    $link.Description = 'Cartelle, accessi, copie e aggiornamenti di JARVIS'
    if (Test-Path "$root\server\web\favicon.ico") { $link.IconLocation = "$root\server\web\favicon.ico" }
    $link.Save()
    # This bit asks for the permissions of an administrator, which shortcuts cannot do otherwise.
    $bytes = [IO.File]::ReadAllBytes($link.FullName)
    $bytes[0x15] = $bytes[0x15] -bor 0x20
    [IO.File]::WriteAllBytes($link.FullName, $bytes)
    if ($Server) { return }
    Write-Text "$startMenu\JARVIS.url" "[InternetShortcut]`r`nURL=$(Get-Setting 'PUBLIC_URL')`r`nIconFile=$root\server\web\favicon.ico`r`nIconIndex=0`r`n"
  }

  function Set-Windows {
    # The one that came with what is installed. With a mark at the beginning: the PowerShell of
    # Windows will read it from a file.
    $text = if ($Server) { "$(Invoke-RestMethod (Get-Address))" }
    else { [IO.File]::ReadAllText("$root\server\apps\backend\dist\computer\install.ps1") }
    Write-Text "$root\install.ps1" $text.TrimStart([char] 0xFEFF) $true

    New-Folder "$root\bin"
    $node = "`"$root\node\node.exe`""
    Write-Text "$root\bin\jarvis-computer.cmd" "@$node `"$($places.Computer)`" %*`r`n"
    if (-not $Server) {
      Write-Text "$root\bin\jarvis-server.cmd" (@(
          '@echo off'
          'set "command=%*"'
          'if not defined command set "command=status"'
          "$node `"$($places.Main)`" `"--settings=$($places.Settings)`" %command%"
        ) -join "`r`n")
    }
    Set-CommandFolder "$root\bin" $true
    Set-Shortcut

    $powershell = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$root\install.ps1`""
    New-Item $uninstallKey -Force | Out-Null
    $values = @{
      DisplayName = 'JARVIS'; DisplayVersion = "$(Invoke-ComputerProgram @('version'))"; Publisher = 'JARVIS'; InstallLocation = $root
      DisplayIcon = "$root\server\web\favicon.ico"; UninstallString = "$powershell -Uninstall"
    }
    foreach ($name in $values.Keys) { Set-ItemProperty $uninstallKey $name $values[$name] }
    foreach ($name in 'NoModify', 'NoRepair') { Set-ItemProperty $uninstallKey $name 1 -Type DWord }
  }

  # The whole work ---------------------------------------------------------------------------------

  $choices = @{ Brain = $Brain; Key = $null; Projects = $Projects; Programmer = $true; Tailscale = $false; Awake = $false }

  function Read-Brain {
    $choices.Brain = Select-One 'Chi deve rispondere quando parli con JARVIS?' ([ordered] @{
        claude = 'Claude, con il tuo piano: niente altro da pagare'
        openai = 'OpenAI, con una tua chiave a consumo: in più, conversazioni in tempo reale'
        demo   = 'Nessuno, per ora: risposte finte, per provare'
      })
  }
  # It is written only among the settings of the server, that nobody else can read.
  function Read-Key {
    if ($choices.Brain -ne 'openai') { return }
    $hasOne = [bool] (Get-Setting 'OPENAI_API_KEY')
    if ($Yes -and $hasOne) { return }
    $question = if ($hasOne) { 'Incolla la chiave di OpenAI, oppure premi Invio per tenere quella di prima' }
    else { 'Incolla la chiave di OpenAI: resta su questo computer' }
    $secret = Read-Host "  $question" -AsSecureString
    $choices.Key = (New-Object Net.NetworkCredential '', $secret).Password.Trim()
    if (-not $choices.Key -and -not $hasOne) { throw 'Senza una chiave OpenAI non risponde.' }
  }

  # The whole path, or nothing when it is not a place for projects.
  function Get-ProjectFolder([string] $Text) {
    $folder = $Text.Trim().Trim('"')
    if ($folder -notmatch '^[a-z]:\\.') { return }
    try { $folder = [IO.Path]::GetFullPath($folder).TrimEnd('\') } catch { return }
    $wide = $env:USERPROFILE, (Split-Path $env:USERPROFILE), $env:SystemRoot, $env:ProgramFiles, $env:ProgramData
    if ($folder.Length -gt 3 -and $folder -notin $wide) { return $folder }
  }
  function Read-Project {
    $proposed = "$env:SystemDrive\Progetti"
    $why = 'Serve una cartella tutta per i progetti, scritta per intero. Per esempio C:\Progetti'
    if ($choices.Projects) {
      $choices.Projects = Get-ProjectFolder $choices.Projects
      if (-not $choices.Projects) { throw $why }
    }
    while (-not $choices.Projects) {
      $answer = if ($Yes) { '' } else { Read-Host "  In quale cartella può lavorare JARVIS? [$proposed]" }
      $choices.Projects = if ("$answer".Trim()) { Get-ProjectFolder $answer } else { $proposed }
      if (-not $choices.Projects) { Warn $why }
    }
  }

  function Read-Choice {
    $saved = Get-Note 'Choices'
    $again = $saved -and (Ask "L'altra volta l'installazione non è finita. Continuo con le stesse risposte?")
    if ($again) {
      foreach ($name in 'Brain', 'Projects') { if (-not $choices[$name]) { $choices[$name] = $saved.$name } }
      foreach ($name in 'Programmer', 'Tailscale', 'Awake') { $choices[$name] = $saved.$name }
    }
    if (-not $Server) {
      if (-not $choices.Brain) { Read-Brain }
      Read-Key
    }
    if ($again) { return }
    if (-not $Server) {
      if ($choices.Brain -ne 'claude') {
        $choices.Programmer = Ask 'Vuoi che programmi per te con Claude Code? Serve un piano Claude.'
      }
      $choices.Tailscale = -not $NoTailscale -and (Ask "Vuoi aprire JARVIS anche dall'iPhone, ovunque sei? Uso Tailscale, che è gratuito e cifra tutto.")
      $choices.Awake = Ask 'Quando è collegato alla corrente, tengo sveglio il computer? Se si sospende, JARVIS non risponde.'
    }
    Read-Project

    Say
    Say 'Ecco che cosa faccio su questo computer:' 'White'
    Say "- metto i programmi di JARVIS in $root, e ciò che deve ricordare in $data"
    Say '- con lui arrivano Node.js, Claude Code e, se manca, Git: copie sue, che non toccano quelle che hai'
    Say "- creo l'account Windows «$accountName», che fa i lavori: nessuno può usarlo per entrare nel computer"
    Say "- sui tuoi dischi quell'account può usare solo $($choices.Projects) e le cartelle che aggiungerai"
    Say '- una regola del firewall gli chiude gli altri dispositivi della tua rete'
    Say '- nelle tue impostazioni di Git scrivo che ti fidi dei progetti di quella cartella'
    if (-not $Server) { Say '- JARVIS parte da solo insieme al computer, e lo raggiungono solo i tuoi dispositivi' }
    if ($choices.Tailscale) { Say '- installo Tailscale, se non c''è' }
    if ($choices.Awake) { Say '- il computer non si sospende più quando è collegato alla corrente, nemmeno chiudendolo' }
    Say '- aggiungo JARVIS al menu Start e alle app installate, da dove si toglie tutto'
    Say
    if (-not (Ask 'Comincio?')) { throw 'Non ho cambiato nulla.' }
  }

  function Add-Project {
    if (-not $choices.Projects) { return }
    try { Invoke-ComputerProgram @('folders', 'add', $choices.Projects, '--create') | Out-Null }
    catch {
      Warn "JARVIS non può lavorare in $($choices.Projects). $($_.Exception.Message)"
      Warn 'Scegline un''altra da «Gestisci JARVIS» nel menu Start.'
    }
  }

  function Install-Jarvis {
    $isUpdate = [bool] (Get-Note 'Ready')
    if ($isUpdate) {
      Say 'JARVIS è già su questo computer: lo aggiorno. I tuoi dati restano.'
      $choices.Programmer = (Get-Note 'Choices').Programmer
      Read-Key
    }
    else { Read-Choice }
    $brain = if ($choices.Brain) { $choices.Brain } else { Get-Setting 'AI_PROVIDER' }
    $needsClaude = $choices.Programmer -or $brain -eq 'claude'
    $counter.Total = $(if ($Server) { 4 } else { 6 + [int] $choices.Tailscale }) + [int] $needsClaude

    Protect-Folder $root '(A;OICI;0x1200a9;;;BU)'
    if (-not (Test-Path $data)) { Protect-Folder $data }
    Protect-Folder $places.Work
    try { Start-Transcript "$data\install.log" -Append | Out-Null } catch { Write-Debug 'No transcript here' }
    if (-not $isUpdate) {
      $answers = @{}
      foreach ($name in 'Brain', 'Projects', 'Programmer', 'Tailscale', 'Awake') { $answers[$name] = $choices[$name] }
      Set-Note 'Choices' $answers
    }
    Set-Note 'Server' $Server
    Set-Note 'OtherClaude' $Claude
    Set-Note 'PrivateGit' ([bool] $PrivateGit)

    Step 'Prendo i programmi che servono'
    Get-Programs
    if (-not $Server) {
      Step 'Preparo il server di JARVIS'
      New-Server
    }
    New-ComputerProgram

    Step "Preparo l'account che lavora per JARVIS"
    try {
      Switch-Program
      # If it stops from here on, the next time it does not have to prepare them again.
      if (-not $isUpdate) { Complete-Switch }
      if (-not $Server) { Set-Server }
      Set-Isolation
      Add-Project

      if ($needsClaude) {
        Step 'Accesso a Claude'
        Connect-Brain
      }
      if (-not $Server) {
        if ($choices.Tailscale) {
          Step "Collegamento cifrato con l'iPhone"
          Connect-PhoneOrLater
        }
        Step 'Accendo JARVIS'
        Start-Server
      }
      Step 'Collego il computer a JARVIS'
      Connect-Computer
    }
    catch {
      $reason = $_
      if ($isUpdate) {
        Warn 'Qualcosa non va: torno alla versione di prima.'
        try { Undo-Switch } catch { Warn "$($_.Exception.Message)" }
      }
      throw $reason
    }

    Step 'Ultimi ritocchi'
    Complete-Switch
    Set-Note 'Ready' $true
    if ($choices.Awake) { Set-Awake }
    # Here JARVIS already works.
    try { Set-Windows } catch { Warn "Nel menu Start può mancare qualcosa. $($_.Exception.Message)" }
    Remove-Folder $places.Work

    Write-Host
    Say $(if ($isUpdate) { 'JARVIS è aggiornato.' } else { 'JARVIS è pronto.' }) 'Green'
    if ($Server) { Say 'Da ora puoi chiedergli di lavorare sui tuoi progetti.' }
    else {
      Say "Si apre da «JARVIS» nel menu Start, oppure da $(Get-Setting 'PUBLIC_URL')"
      if (-not $isUpdate) { Show-Phone }
    }
    Say
    Say 'Per cambiare qualcosa apri «Gestisci JARVIS» nel menu Start.'
  }

  function Uninstall-Jarvis {
    if (-not (Test-Path $root) -and -not (Get-Account)) { return Say 'JARVIS non è su questo computer.' }
    Say 'Tolgo JARVIS da questo computer: programmi, account, regole e collegamenti. I tuoi progetti restano dove sono.'
    if (-not (Ask 'Procedo?' $Yes)) { return Say 'Non ho cambiato nulla.' }
    $alsoData = $DeleteData -or
    (Ask 'Elimino anche i dati di JARVIS, cioè conversazioni, ricordi e copie? Non si può tornare indietro.' $false)
    # What is missing, or does not answer, must not keep the rest here.
    $try = {
      try { & $args[0] | Out-Null } catch { Warn "$($_.Exception.Message)" }
    }
    # While the server still runs, so that it knows.
    if (Test-Path $places.Computer) { & $try { Invoke-ComputerProgram @('retire') } }
    & $try { Stop-Jarvis }
    & $try { Get-Task | Unregister-ScheduledTask -Confirm:$false }
    & $try { Get-NetFirewallRule -Name $firewallRule -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
    $account = Get-Account
    if ($account -and $account.Description -eq $accountNote) {
      $sid = $account.SID.Value
      & $try { Open-Disk $sid }
      & $try { Set-AccountRight $sid $accountRights $false }
      & $try { Remove-Profile $sid }
      & $try { $account | Remove-LocalUser }
    }
    if (Get-Note 'TailscalePort') { & $try { Invoke-Program $tailscale @('serve', "--https=$(Get-Note 'TailscalePort')", 'off') } }
    $before = Get-Note 'Power'
    if ($before) {
      & $try {
        foreach ($name in $power.Keys) { if ($before.PSObject.Properties[$name]) { Set-Power $name $before.$name } }
        Invoke-Program "$env:SystemRoot\System32\powercfg.exe" @('/setactive', 'SCHEME_CURRENT')
      }
    }
    & $try { Set-CommandFolder "$root\bin" $false }
    & $try { Remove-Item "$startMenu\Gestisci JARVIS.lnk", "$startMenu\JARVIS.url" -Force -ErrorAction SilentlyContinue }
    & $try { Remove-Item $uninstallKey -Recurse -ErrorAction SilentlyContinue }
    if ($alsoData) { & $try { Remove-Folder $data } }
    else {
      # The sign-ins go away in any case. The next time it is a new installation, that finds the data.
      foreach ($name in 'computer', 'build', 'server\claude') { & $try { Remove-Folder "$data\$name" } }
      & $try { Remove-Item $places.Notes -Force -ErrorAction SilentlyContinue }
    }
    if (Test-Path $root) {
      # Node.js is the last one: it takes away the others.
      $parts = Get-ChildItem $root -Directory | Sort-Object { $_.Name -like 'node*' }
      foreach ($folder in $parts) { & $try { Remove-Folder $folder.FullName } }
      & $try { Remove-Folder $root }
    }
    Say 'Fatto.' 'Green'
    if (-not $alsoData -and (Test-Path "$data\server\data")) { Say "I dati sono ancora in $data." }
    if (Get-Note 'Tailscale') { Say 'Tailscale resta: se non lo usi per altro, si toglie da Impostazioni > App.' }
    if (Get-Task "$cleanupTask *") {
      Say "Windows tiene ancora aperta la cartella personale dell'account «$accountName»: la elimina da solo al prossimo riavvio."
    }
  }

  # What has changed in the settings counts from the next start.
  function Restart-Jarvis {
    Stop-Jarvis
    if (-not $Server) { Start-Server }
    Start-Task $computerTask
  }

  function Edit-Project {
    Invoke-ComputerProgram @('folders') -Show | Out-Null
    $folder = "$(Read-Host '  Scrivi una cartella da aggiungere o da togliere, oppure premi Invio')".Trim().Trim('"').TrimEnd('\')
    if (-not $folder) { return }
    $words = @('folders', 'add', $folder, '--create')
    if (@((Get-ComputerStatus).folders | ForEach-Object { $_.path }) -contains $folder) {
      if (-not (Ask "Tolgo a JARVIS il permesso di lavorare in ${folder}? I file restano.")) { return }
      $words = @('folders', 'remove', $folder)
    }
    elseif (-not (Ask 'Può anche modificarla?')) { $words += '--read' }
    Invoke-ComputerProgram $words -Show | Out-Null
  }

  function Show-Menu {
    $lines = [ordered] @{
      open = 'Apri JARVIS'; phone = "Mostra il codice per l'iPhone"; status = "Com'è la situazione"
      folders = 'Le cartelle dove può lavorare'; stop = 'Ferma subito tutti i lavori'; restart = 'Riavvia JARVIS'
      brain = 'Cambia chi risponde'; claude = 'Accedi di nuovo a Claude'; copy = 'Fai una copia dei dati'
      password = 'Scegli una nuova password'; factor = 'Spegni il secondo fattore'
      update = 'Aggiorna JARVIS'; remove = 'Togli JARVIS da questo computer'; exit = 'Esci'
    }
    if ($Server) { foreach ($name in 'open', 'phone', 'brain', 'copy', 'password', 'factor') { $lines.Remove($name) } }
    $choices.Programmer = (Get-Note 'Choices').Programmer
    while ($true) {
      Write-Host
      $chosen = Select-One 'Che cosa vuoi fare?' $lines
      Write-Host
      try {
        switch ($chosen) {
          'exit' { return }
          open { Open-Page (Get-Setting 'PUBLIC_URL') }
          phone {
            if ((Get-Setting 'PUBLIC_URL') -notlike 'https://*') {
              Connect-Phone
              Restart-Jarvis
              Set-Shortcut
            }
            Show-Phone
          }
          status {
            if (-not $Server) {
              try { Invoke-Server @('status') | ForEach-Object { Say $_ } } catch { Warn "$($_.Exception.Message)" }
              Say
            }
            Invoke-ComputerProgram @('status') | ForEach-Object { Say $_ }
          }
          folders { Edit-Project }
          stop { Invoke-ComputerProgram @('stop') -Show | Out-Null }
          restart {
            Restart-Jarvis
            Say 'Fatto.' 'Green'
          }
          brain {
            Read-Brain
            Read-Key
            Set-Brain
            Connect-Brain
            Restart-Jarvis
            Say 'Fatto.' 'Green'
          }
          claude {
            foreach ($name in 'server', 'computer') {
              Remove-Item "$data\$name\claude\.credentials.json" -Force -ErrorAction SilentlyContinue
            }
            $choices.Programmer = $true
            Connect-Brain
          }
          copy { Invoke-Server @('copy') | ForEach-Object { Say $_ } }
          password { Open-Page (ConvertFrom-Output (Invoke-Server @('password', '--json'))).link }
          factor {
            if (Ask 'Per accedere basterà di nuovo la password. Lo spengo?' $false) {
              Invoke-Server @('second-factor-off') | ForEach-Object { Say $_ }
            }
          }
          update {
            # What to install is written in the newest script, not in this one.
            $newest = [scriptblock]::Create("$(Invoke-RestMethod (Get-Address))")
            if ($Server) { & $newest -Server $Server -From '' } else { & $newest -From '' }
            return
          }
          remove { return Uninstall-Jarvis }
        }
      }
      catch { Warn "$($_.Exception.Message)" }
    }
  }

  # A complete JARVIS and the program alone, for one that lives elsewhere, do not go together.
  function Assert-SameKind {
    if (-not (Get-Note 'Ready')) { return }
    $known = "$(Get-Note 'Server')"
    $how = 'prima toglilo da «Gestisci JARVIS» nel menu Start.'
    if ($Server -and -not $known) { throw "Su questo computer c'è già un JARVIS completo. Per usare quello di $Server, $how" }
    if ($known -and -not $Server) { throw "Questo computer lavora già per il JARVIS di $known. Per averne uno qui, $how" }
  }

  function Start-Script {
    if ($Uninstall) { return Uninstall-Jarvis }
    if ($Menu) { return Show-Menu }
    Assert-SameKind
    if ($Server -and -not $Code -and -not (Get-Note 'Ready')) { throw 'Serve anche -Code: il codice si legge nell''app, in Altro > Computer.' }
    Install-Jarvis
  }

  Write-Host
  Write-Host '  J A R V I S' -ForegroundColor Cyan
  Write-Host
  $before = @{ Modules = $env:PSModulePath; Encoding = [Console]::OutputEncoding }
  $isRight = $false
  $failed = $false
  try {
    # Another PowerShell may have started this one, and left its own modules here.
    $env:PSModulePath = "$env:ProgramFiles\WindowsPowerShell\Modules;$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
    try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { Write-Debug 'No console here' }
    $machine = Get-Machine
    $isRight = "$($PSVersionTable.PSEdition)" -ne 'Core' -and [Environment]::Is64BitProcess -and (Test-Administrator)
    if ($isRight) {
      Assert-OwnFolders
      # Who is not an administrator cannot even read these.
      $notes = Read-Notes
      if ($Menu -or $Uninstall) { $Server = "$(Get-Note 'Server')" }
      if (-not $Claude -and (Get-Note 'OtherClaude') -and (Test-Path (Get-Note 'OtherClaude'))) { $Claude = Get-Note 'OtherClaude' }
      if (Get-Note 'PrivateGit') { $PrivateGit = $true }
      Start-Script
    }
    else { Open-OwnWindow }
  }
  catch {
    $failed = $true
    Write-Host
    Say "Mi sono fermato. $($_.Exception.Message)" 'Red'
    Write-Debug $_.ScriptStackTrace
    if ($isRight -and (Test-Path "$data\install.log")) { Say "I dettagli sono in $data\install.log" }
  }
  finally {
    try { Stop-Transcript | Out-Null } catch { Write-Debug 'No transcript here' }
    $env:PSModulePath = $before.Modules
    try { [Console]::OutputEncoding = $before.Encoding } catch { Write-Debug 'No console here' }
  }
  if ($OwnWindow -or $Menu) { if ($isRight -and -not $Yes) { $null = Read-Host '  Premi Invio per chiudere' } }
  elseif ($failed -and $From) { exit 1 }
}
