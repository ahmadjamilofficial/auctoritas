# Registers auctoritas_agent.py to launch automatically when you sign into Windows
# so you can open your PC, clap, and talk immediately.

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AgentPath = Join-Path $ScriptDir "auctoritas_agent.py"
$PythonExe = (Get-Command python -ErrorAction Stop).Source

$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "auctoritas.lnk"

$WScriptShell = New-Object -ComObject WScript.Shell
$Shortcut = $WScriptShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $PythonExe
$Shortcut.Arguments = "`"$AgentPath`" --listen"
$Shortcut.WorkingDirectory = $ScriptDir
$Shortcut.WindowStyle = 7
$Shortcut.Description = "auctoritas desktop voice assistant"
$Shortcut.Save()

Write-Host "auctoritas added to Windows Startup: $ShortcutPath"
Write-Host "It will launch automatically on sign-in and listen for a clap."
