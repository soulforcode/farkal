# FarkAl installer. Puts what is inside "files" into the folder you choose.
# It checks every file first and backs up the old ones. If anything goes wrong, it undoes its changes.
# It does not connect to the internet and does not delete your files.
param([string]$Folder, [switch]$Yes)
$ErrorActionPreference = 'Stop'

# On-screen messages, in the language chosen on the site.
$text = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'texts.json')) | ConvertFrom-Json

function Stop-Install([string]$message) {
    Write-Host ''
    Write-Host $message -ForegroundColor Red
    Write-Host $text.untouched
    exit 1
}

# Not Get-FileHash: Windows PowerShell cannot find it when started from a PowerShell 7 window.
$sha256 = [Security.Cryptography.SHA256]::Create()
function Get-Sha256([string]$path) {
    $stream = [IO.File]::OpenRead($path)
    try { [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() } finally { $stream.Close() }
}

# --- Choose the folder ---
if (-not $Folder) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = $text.pick
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog() -ne 'OK') { Stop-Install $text.notPicked }
    $Folder = $dialog.SelectedPath
}
if (-not (Test-Path -LiteralPath $Folder -PathType Container)) { Stop-Install ($text.notFound -f $Folder) }
$root = [IO.Path]::GetFullPath($Folder).TrimEnd('\') + '\'
$sourceRoot = Join-Path $PSScriptRoot 'files'

# --- Read the list: hash <tab> old size or "-" <tab> path ---
$plan = foreach ($line in [IO.File]::ReadAllLines((Join-Path $PSScriptRoot 'files.txt'))) {
    if (-not $line) { continue }
    $hash, $oldSize, $path = $line -split "`t", 3
    $path = $path.Replace('/', '\')
    $target = [IO.Path]::GetFullPath($root + $path)
    if (-not $target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { Stop-Install ($text.outside -f $path) }
    [pscustomobject]@{
        Path = $path; Source = (Join-Path $sourceRoot $path); Target = $target; Hash = $hash
        OldSize = $oldSize; Exists = [IO.File]::Exists($target)
    }
}
$plan = @($plan)
$old = @($plan | Where-Object { $_.Exists })

# --- Is this the right folder? ---
$expected = @($plan | Where-Object { $_.OldSize -ne '-' })
if ($expected.Count -and -not @($expected | Where-Object { $_.Exists }).Count) { Stop-Install ($text.different -f $root) }
$changed = @($expected | Where-Object { -not $_.Exists -or (Get-Item -LiteralPath $_.Target -Force).Length -ne [long]$_.OldSize })

# --- Are the downloaded files intact? ---
Write-Host ($text.verifying -f $plan.Count)
foreach ($item in $plan) {
    if (-not [IO.File]::Exists($item.Source)) { Stop-Install ($text.missing -f $item.Path) }
    if ((Get-Sha256 $item.Source) -ne $item.Hash) { Stop-Install ($text.corrupt -f $item.Path) }
}

# --- Can the folder be written to? ---
try {
    $probe = $root + '_farkal-' + [guid]::NewGuid() + '.tmp'
    [IO.File]::WriteAllText($probe, '')
    [IO.File]::Delete($probe)
} catch {
    Stop-Install $text.noPermission
}
$locked = @(foreach ($item in $old) {
    if ((Get-Item -LiteralPath $item.Target -Force).IsReadOnly) { "$($item.Path) ($($text.readOnly))"; continue }
    try { [IO.File]::Open($item.Target, 'Open', 'ReadWrite', 'None').Close() } catch { "$($item.Path) ($($text.inUse))" }
})
if ($locked.Count) { Stop-Install ($text.locked + "`n  " + ($locked -join "`n  ") + "`n" + $text.closeProgram) }

# --- Confirm ---
$stamp = Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'
$backupRoot = $root + '_farkal-backup\' + $stamp + '\'
Write-Host ''
Write-Host ($text.folder -f $root)
Write-Host ('  ' + ($text.overwrite -f $old.Count))
Write-Host ('  ' + ($text.add -f ($plan.Count - $old.Count)))
if ($old.Count) { Write-Host ('  ' + ($text.backup -f $backupRoot)) }
if ($changed.Count) { Write-Host ('  ' + ($text.changed -f $changed.Count)) -ForegroundColor Yellow }
Write-Host ''
if (-not $Yes) {
    $answer = Read-Host $text.confirm
    if ($answer -notmatch ('^\s*[' + $text.yes + ']')) { Stop-Install $text.cancelled }
}

# --- Back everything up first, then put the new files in place ---
$done = New-Object System.Collections.ArrayList
try {
    foreach ($item in $old) {
        $backup = $backupRoot + $item.Path
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup))
        [IO.File]::Copy($item.Target, $backup, $false)
    }
    foreach ($item in $plan) {
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.Target))
        [void]$done.Add($item)
        [IO.File]::Copy($item.Source, $item.Target, $true)
        if ((Get-Sha256 $item.Target) -ne $item.Hash) { throw ($text.unverified -f $item.Path) }
    }
} catch {
    $reason = $_.Exception.Message
    # Undo: old files come back from the backup, files added by this script are removed.
    $stuck = @(foreach ($item in $done) {
        try {
            if ($item.Exists) { [IO.File]::Copy($backupRoot + $item.Path, $item.Target, $true) }
            elseif ([IO.File]::Exists($item.Target)) { [IO.File]::Delete($item.Target) }
        } catch { $item.Path }
    })
    if ($stuck.Count) {
        Write-Host ($text.half -f $reason) -ForegroundColor Red
        Write-Host (($text.byHand -f $backupRoot) + "`n  " + ($stuck -join "`n  "))
        exit 2
    }
    Stop-Install ($text.rolledBack -f $reason)
}

Write-Host ''
Write-Host ($text.done -f $plan.Count) -ForegroundColor Green
if ($old.Count) { Write-Host ($text.backup -f $backupRoot) }
