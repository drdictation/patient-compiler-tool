<#
.SYNOPSIS
  Compact always-on-top Windows floating bar for pasting queued Patient Compiler letters into Genie (Red Quill) on ASHM-TS-01.
.DESCRIPTION
  Reads queued JSON letters from \\TSCLIENT\GenieExports\OutgoingLetters\pending\
  1. Copy Surname   -> puts patient surname on clipboard for quick Genie patient lookup
  2. Copy EDI       -> puts referring GP HealthLink EDI on clipboard
  3. Paste into Genie -> builds UTF-8 byte-accurate CF_HTML + UnicodeText clipboard, focuses Genie, sends Ctrl+V, marks sent
  4. Mark Sent/Skip -> moves item from pending\ to sent\ without pasting
#>
param(
    [string]$QueueDir = "\\TSCLIENT\GenieExports\OutgoingLetters"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ("Win32FocusHelper" -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class Win32FocusHelper {
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);
}
"@
}

$PendingDir = Join-Path $QueueDir "pending"
$SentDir = Join-Path $QueueDir "sent"

function Ensure-QueueDirs {
    if (-not (Test-Path -LiteralPath $PendingDir)) {
        New-Item -ItemType Directory -Path $PendingDir -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $SentDir)) {
        New-Item -ItemType Directory -Path $SentDir -Force | Out-Null
    }
}

function Build-CfHtml {
    param([Parameter(Mandatory = $true)][string]$HtmlFragment)

    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $prefix = "<!DOCTYPE html><html><head><meta charset=`"utf-8`"></head><body><!--StartFragment-->"
    $suffix = "<!--EndFragment--></body></html>"
    $headerTemplate = "Version:0.9`r`nStartHTML:{0:D10}`r`nEndHTML:{1:D10}`r`nStartFragment:{2:D10}`r`nEndFragment:{3:D10}`r`n"

    $dummyHeader = $headerTemplate -f 0, 0, 0, 0
    $startHtml = $utf8.GetByteCount($dummyHeader)
    $startFragment = $startHtml + $utf8.GetByteCount($prefix)
    $fragmentBytes = $utf8.GetByteCount($HtmlFragment)
    $endFragment = $startFragment + $fragmentBytes
    $endHtml = $endFragment + $utf8.GetByteCount($suffix)

    $header = $headerTemplate -f $startHtml, $endHtml, $startFragment, $endFragment
    return $header + $prefix + $HtmlFragment + $suffix
}

function Set-RichClipboard {
    param(
        [Parameter(Mandatory = $true)][string]$Html,
        [Parameter(Mandatory = $true)][string]$Plain
    )

    $cfHtml = Build-CfHtml -HtmlFragment $Html
    $dataObj = New-Object System.Windows.Forms.DataObject
    $dataObj.SetData([System.Windows.Forms.DataFormats]::Html, $cfHtml)
    $dataObj.SetData([System.Windows.Forms.DataFormats]::UnicodeText, $Plain)
    $dataObj.SetData([System.Windows.Forms.DataFormats]::Text, $Plain)
    [System.Windows.Forms.Clipboard]::SetDataObject($dataObj, $true)
}

function Format-QueueLabel {
    param($Item)
    $name = if ($Item.patientName) { [string]$Item.patientName } else { "Unknown" }
    $dob = if ($Item.dob) { [string]$Item.dob } else { "no DOB" }
    $gp = if ($Item.referringDoctor) { [string]$Item.referringDoctor } else { "no GP" }
    $edi = if ($Item.gpEdi) { [string]$Item.gpEdi } else { "NO EDI" }
    return "$name  |  $dob  |  $gp ($edi)"
}

function Move-ItemToSent {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)]$Item
    )
    Ensure-QueueDirs
    $fileName = Split-Path -Path $FilePath -Leaf
    $destPath = Join-Path $SentDir $fileName
    $tmpPath = Join-Path $SentDir (".tmp_" + [Guid]::NewGuid().ToString("N") + "_" + $fileName)

    $Item | Add-Member -NotePropertyName "status" -NotePropertyValue "sent" -Force
    $Item | Add-Member -NotePropertyName "sentAt" -NotePropertyValue (Get-Date).ToUniversalTime().ToString("o") -Force

    $json = $Item | ConvertTo-Json -Depth 8
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($tmpPath, $json, $utf8NoBom)
    Move-Item -LiteralPath $tmpPath -Destination $destPath -Force
    if (Test-Path -LiteralPath $FilePath) {
        Remove-Item -LiteralPath $FilePath -Force
    }
}

function Focus-GenieWindow {
    $candidates = Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne [IntPtr]::Zero -and (
            $_.ProcessName -match "Genie|4D" -or $_.MainWindowTitle -match "Genie"
        )
    } | Select-Object -First 1

    if (-not $candidates) {
        return $false
    }

    $hwnd = $candidates.MainWindowHandle
    if ([Win32FocusHelper]::IsIconic($hwnd)) {
        [void][Win32FocusHelper]::ShowWindowAsync($hwnd, 9) # SW_RESTORE
    }
    return [Win32FocusHelper]::SetForegroundWindow($hwnd)
}

# Build UI
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = "Genie Letter Bar"
$form.Size = New-Object System.Drawing.Size(440, 300)
$form.MinimumSize = New-Object System.Drawing.Size(380, 240)
$form.TopMost = $true
$form.StartPosition = "Manual"
$workingArea = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location = New-Object System.Drawing.Point(($workingArea.Right - 456), ($workingArea.Top + 40))
$form.BackColor = [System.Drawing.Color]::FromArgb(248, 250, 252)
$form.Font = New-Object System.Drawing.Font("Segoe UI", 9)

$headerLbl = New-Object System.Windows.Forms.Label
$headerLbl.Text = "Queued Letters (Patient Compiler)"
$headerLbl.Font = New-Object System.Drawing.Font("Segoe UI", 9.5, [System.Drawing.FontStyle]::Bold)
$headerLbl.ForeColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$headerLbl.Location = New-Object System.Drawing.Point(10, 8)
$headerLbl.Size = New-Object System.Drawing.Size(310, 20)
$form.Controls.Add($headerLbl)

$countLbl = New-Object System.Windows.Forms.Label
$countLbl.Text = "0 pending"
$countLbl.TextAlign = "MiddleRight"
$countLbl.ForeColor = [System.Drawing.Color]::FromArgb(100, 116, 139)
$countLbl.Location = New-Object System.Drawing.Point(320, 8)
$countLbl.Size = New-Object System.Drawing.Size(94, 20)
$countLbl.Anchor = "Top,Right"
$form.Controls.Add($countLbl)

$listBox = New-Object System.Windows.Forms.ListBox
$listBox.Location = New-Object System.Drawing.Point(10, 32)
$listBox.Size = New-Object System.Drawing.Size(404, 128)
$listBox.Anchor = "Top,Bottom,Left,Right"
$listBox.IntegralHeight = $false
$listBox.Font = New-Object System.Drawing.Font("Segoe UI", 8.75)
$form.Controls.Add($listBox)

$infoLbl = New-Object System.Windows.Forms.Label
$infoLbl.Text = "Watching: $PendingDir"
$infoLbl.ForeColor = [System.Drawing.Color]::FromArgb(71, 85, 105)
$infoLbl.Font = New-Object System.Drawing.Font("Segoe UI", 8)
$infoLbl.Location = New-Object System.Drawing.Point(10, 166)
$infoLbl.Size = New-Object System.Drawing.Size(404, 18)
$infoLbl.Anchor = "Bottom,Left,Right"
$form.Controls.Add($infoLbl)

$btnSurname = New-Object System.Windows.Forms.Button
$btnSurname.Text = "1. Copy Surname"
$btnSurname.Location = New-Object System.Drawing.Point(10, 190)
$btnSurname.Size = New-Object System.Drawing.Size(124, 30)
$btnSurname.Anchor = "Bottom,Left"
$btnSurname.Enabled = $false
$form.Controls.Add($btnSurname)

$btnEdi = New-Object System.Windows.Forms.Button
$btnEdi.Text = "Copy EDI"
$btnEdi.Location = New-Object System.Drawing.Point(140, 190)
$btnEdi.Size = New-Object System.Drawing.Size(94, 30)
$btnEdi.Anchor = "Bottom,Left"
$btnEdi.Enabled = $false
$form.Controls.Add($btnEdi)

$btnPaste = New-Object System.Windows.Forms.Button
$btnPaste.Text = "2. Paste into Genie"
$btnPaste.Location = New-Object System.Drawing.Point(240, 190)
$btnPaste.Size = New-Object System.Drawing.Size(174, 30)
$btnPaste.Anchor = "Bottom,Left,Right"
$btnPaste.BackColor = [System.Drawing.Color]::FromArgb(5, 150, 105)
$btnPaste.ForeColor = [System.Drawing.Color]::White
$btnPaste.FlatStyle = "Flat"
$btnPaste.Font = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)
$btnPaste.Enabled = $false
$form.Controls.Add($btnPaste)

$btnSkip = New-Object System.Windows.Forms.Button
$btnSkip.Text = "Mark Sent / Skip"
$btnSkip.Location = New-Object System.Drawing.Point(10, 226)
$btnSkip.Size = New-Object System.Drawing.Size(124, 26)
$btnSkip.Anchor = "Bottom,Left"
$btnSkip.Enabled = $false
$form.Controls.Add($btnSkip)

$btnRefresh = New-Object System.Windows.Forms.Button
$btnRefresh.Text = "Refresh"
$btnRefresh.Location = New-Object System.Drawing.Point(340, 226)
$btnRefresh.Size = New-Object System.Drawing.Size(74, 26)
$btnRefresh.Anchor = "Bottom,Right"
$form.Controls.Add($btnRefresh)

$script:Entries = @()
$script:LastSignature = ""

function Update-ButtonStates {
    $idx = $listBox.SelectedIndex
    $hasSel = ($idx -ge 0 -and $idx -lt $script:Entries.Count)
    $btnSurname.Enabled = $hasSel
    $btnPaste.Enabled = $hasSel
    $btnSkip.Enabled = $hasSel
    if ($hasSel) {
        $item = $script:Entries[$idx].Item
        $hasEdi = -not [string]::IsNullOrWhiteSpace([string]$item.gpEdi)
        $btnEdi.Enabled = $hasEdi
        $ediText = if ($hasEdi) { "EDI: $($item.gpEdi)" } else { "NO EDI cached" }
        $urnText = if ($item.urn) { " | URN: $($item.urn)" } else { "" }
        $infoLbl.Text = "$($item.title)$urnText | $ediText"
    } else {
        $btnEdi.Enabled = $false
    }
}

function Refresh-Queue {
    param([switch]$Force)
    try {
        Ensure-QueueDirs
        $files = @(Get-ChildItem -LiteralPath $PendingDir -Filter "*.json" -File -ErrorAction Stop |
            Where-Object { -not $_.Name.StartsWith(".") } |
            Sort-Object Name)
        $sig = ($files | ForEach-Object { "$($_.Name):$($_.LastWriteTimeUtc.Ticks)" }) -join "|"
        if (-not $Force -and $sig -eq $script:LastSignature) {
            return
        }
        $script:LastSignature = $sig

        $prevId = $null
        if ($listBox.SelectedIndex -ge 0 -and $listBox.SelectedIndex -lt $script:Entries.Count) {
            $prevId = [string]$script:Entries[$listBox.SelectedIndex].Item.id
        }

        $newEntries = @()
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        foreach ($f in $files) {
            try {
                $raw = [System.IO.File]::ReadAllText($f.FullName, $utf8NoBom)
                $item = $raw | ConvertFrom-Json
                if ($null -ne $item -and $item.id) {
                    $newEntries += [PSCustomObject]@{
                        FilePath = $f.FullName
                        Item     = $item
                        Label    = (Format-QueueLabel -Item $item)
                    }
                }
            } catch {
                # Skip partially written file; will retry next poll
            }
        }

        $script:Entries = $newEntries
        $listBox.BeginUpdate()
        try {
            $listBox.Items.Clear()
            foreach ($e in $script:Entries) {
                [void]$listBox.Items.Add($e.Label)
            }
        } finally {
            $listBox.EndUpdate()
        }

        $countLbl.Text = "$($script:Entries.Count) pending"
        if ($script:Entries.Count -gt 0) {
            $reselect = 0
            if ($prevId) {
                for ($i = 0; $i -lt $script:Entries.Count; $i++) {
                    if ([string]$script:Entries[$i].Item.id -eq $prevId) {
                        $reselect = $i
                        break
                    }
                }
            }
            $listBox.SelectedIndex = $reselect
        } else {
            $infoLbl.Text = "Queue empty. Watching $PendingDir"
        }
        Update-ButtonStates
    } catch {
        $infoLbl.Text = "Cannot reach $PendingDir (is RDP drive redirected?)"
        $countLbl.Text = "offline"
    }
}

$listBox.Add_SelectedIndexChanged({ Update-ButtonStates })

$btnRefresh.Add_Click({ Refresh-Queue -Force })

$btnSurname.Add_Click({
    $idx = $listBox.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:Entries.Count) { return }
    $surname = [string]$script:Entries[$idx].Item.surname
    if (-not [string]::IsNullOrWhiteSpace($surname)) {
        [System.Windows.Forms.Clipboard]::SetText($surname)
        $infoLbl.Text = "Copied surname: $surname"
    }
})

$btnEdi.Add_Click({
    $idx = $listBox.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:Entries.Count) { return }
    $edi = [string]$script:Entries[$idx].Item.gpEdi
    if (-not [string]::IsNullOrWhiteSpace($edi)) {
        [System.Windows.Forms.Clipboard]::SetText($edi)
        $infoLbl.Text = "Copied EDI: $edi"
    }
})

$btnPaste.Add_Click({
    $idx = $listBox.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:Entries.Count) { return }
    $entry = $script:Entries[$idx]
    $item = $entry.Item
    try {
        Set-RichClipboard -Html ([string]$item.html) -Plain ([string]$item.plain)
        $focused = Focus-GenieWindow
        if ($focused) {
            Start-Sleep -Milliseconds 250
            [System.Windows.Forms.SendKeys]::SendWait("^v")
            Move-ItemToSent -FilePath $entry.FilePath -Item $item
            $infoLbl.Text = "Pasted & marked sent: $($item.patientName)"
            Refresh-Queue -Force
        } else {
            $infoLbl.Text = "Formatted HTML copied! Genie window not found — press Ctrl+V in Red Quill."
        }
    } catch {
        $infoLbl.Text = "Paste failed: $($_.Exception.Message)"
    }
})

$btnSkip.Add_Click({
    $idx = $listBox.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:Entries.Count) { return }
    $entry = $script:Entries[$idx]
    try {
        Move-ItemToSent -FilePath $entry.FilePath -Item $entry.Item
        $infoLbl.Text = "Moved to sent: $($entry.Item.patientName)"
        Refresh-Queue -Force
    } catch {
        $infoLbl.Text = "Skip failed: $($_.Exception.Message)"
    }
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.Add_Tick({ Refresh-Queue })

$form.Add_Shown({
    Refresh-Queue -Force
    $timer.Start()
})

$form.Add_FormClosing({
    $timer.Stop()
    $timer.Dispose()
})

[void]$form.ShowDialog()
