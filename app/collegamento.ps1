# Crea l'icona sul Desktop (funziona anche se il Desktop e' dentro OneDrive)
$base = Split-Path $PSScriptRoot -Parent
$file = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Studio Video.lnk'
$l = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
$l.TargetPath = Join-Path $base 'AVVIA.bat'
$l.WorkingDirectory = $base
$l.Description = 'Studio Video'
$icona = Join-Path $base 'app\static\icona.ico'
if (Test-Path $icona) { $l.IconLocation = $icona }
$l.Save()
