<#
.SYNOPSIS
  1-hotkey (F9) always-on-top Genie Red Quill letter macro + guided 30-second calibrator for ASHM-TS-01.
.DESCRIPTION
  Reads queued JSON letters from \\TSCLIENT\GenieExports\OutgoingLetters\pending\
  - Global F9 hotkey (polled via GetAsyncKeyState):
      1. Opens Red Quill (if Letter: window not already open)
      2. Verifies open "Letter: <Patient>" title matches a queued letter's surname (HARD SAFETY STOP if not)
      3. Selects your calibrated template (e.g. CHAMARA LETTER V1.1)
      4. Pastes UTF-8 byte-accurate CF_HTML (Arial 10pt) + UnicodeText via Ctrl+V
      5. Ticks Send via 3rd party, Ready to Send, Reviewed
      6. If Auto-Save is ticked: clicks Save & moves queued letter to sent\
  - 30-second guided calibrator saves relative coordinates to genie-macro-calibration.json
#>
param(
    [string]$QueueDir = "\\TSCLIENT\GenieExports\OutgoingLetters"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ("Win32Macro" -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Win32Macro {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern IntPtr WindowFromPoint(POINT pt);

    [DllImport("user32.dll")]
    public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint GA_ROOT = 2;
    public const int SW_RESTORE = 9;

    public const int VK_ESCAPE = 0x1B;
    public const int VK_SPACE = 0x20;
    public const int VK_F9 = 0x78;

    public static void LeftClick(int x, int y) {
        SetCursorPos(x, y);
        System.Threading.Thread.Sleep(40);
        mouse_event(MOUSEEVENTF_LEFTDOWN, x, y, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(35);
        mouse_event(MOUSEEVENTF_LEFTUP, x, y, 0, UIntPtr.Zero);
    }

    public static string GetTitle(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return "";
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return "";
        StringBuilder sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public static IntPtr GetTopLevelWindowAtCursor(out POINT pt, out RECT rect, out string title) {
        GetCursorPos(out pt);
        IntPtr h = WindowFromPoint(pt);
        IntPtr root = h != IntPtr.Zero ? GetAncestor(h, GA_ROOT) : IntPtr.Zero;
        if (root == IntPtr.Zero) root = GetForegroundWindow();
        GetWindowRect(root, out rect);
        title = GetTitle(root);
        return root;
    }

    public static IntPtr FindVisibleWindowByTitlePrefix(string prefix, IntPtr excludeHwnd) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((hWnd, lParam) => {
            if (hWnd == excludeHwnd) return true;
            if (!IsWindowVisible(hWnd)) return true;
            string t = GetTitle(hWnd);
            if (t.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) {
                found = hWnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static IntPtr FindGenieMainWindow(IntPtr excludeHwnd) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((hWnd, lParam) => {
            if (hWnd == excludeHwnd) return true;
            if (!IsWindowVisible(hWnd)) return true;
            string t = GetTitle(hWnd);
            if (string.IsNullOrEmpty(t)) return true;
            if (t.StartsWith("Letter:", StringComparison.OrdinalIgnoreCase)) return true;
            if (t.IndexOf("Genie Letter Bar", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            if (t.IndexOf("Genie", StringComparison.OrdinalIgnoreCase) >= 0) {
                found = hWnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static bool FocusWindow(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        if (IsIconic(hWnd)) {
            ShowWindowAsync(hWnd, SW_RESTORE);
            System.Threading.Thread.Sleep(120);
        }
        return SetForegroundWindow(hWnd);
    }

    public static bool IsKeyDown(int vKey) {
        return (GetAsyncKeyState(vKey) & 0x8000) != 0;
    }
}
"@
}

$PendingDir = Join-Path $QueueDir "pending"
$SentDir = Join-Path $QueueDir "sent"
$CalibrationPath = Join-Path $QueueDir "genie-macro-calibration.json"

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

function Load-Calibration {
    try {
        if (-not (Test-Path -LiteralPath $CalibrationPath)) { return $null }
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        $raw = [System.IO.File]::ReadAllText($CalibrationPath, $utf8NoBom)
        $cal = $raw | ConvertFrom-Json
        $required = @("redQuill", "templateDropdown", "templateItem", "chkSend3rdParty", "chkReadyToSend", "chkReviewed", "btnSave")
        foreach ($k in $required) {
            if ($null -eq $cal.$k) { return $null }
        }
        return $cal
    } catch {
        return $null
    }
}

function Save-Calibration {
    param([Parameter(Mandatory = $true)]$Cal)
    Ensure-QueueDirs
    $tmpPath = $CalibrationPath + ".tmp"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $json = $Cal | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($tmpPath, $json, $utf8NoBom)
    Move-Item -LiteralPath $tmpPath -Destination $CalibrationPath -Force
}

function Test-SurnameInTitle {
    param(
        [string]$Surname,
        [string]$WindowPatientName
    )
    if ([string]::IsNullOrWhiteSpace($Surname) -or [string]::IsNullOrWhiteSpace($WindowPatientName)) {
        return $false
    }
    $cleanSurname = $Surname.Trim()
    $escaped = [Regex]::Escape($cleanSurname)
    return [Regex]::IsMatch($WindowPatientName, "(?<![A-Za-z])$escaped(?![A-Za-z])", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

# Calibration steps metadata
$CalibrationSteps = @(
    @{ Key = "redQuill";         Anchor = "left";  Prompt = "1/7: Hover over RED QUILL icon in Genie and press SPACE (Esc cancels)" },
    @{ Key = "templateDropdown"; Anchor = "left";  Prompt = "2/7: Open any Letter window, hover over TEMPLATE dropdown and press SPACE" },
    @{ Key = "templateItem";     Anchor = "left";  Prompt = "3/7: Click Template dropdown open, hover over CHAMARA LETTER V1.1 & press SPACE" },
    @{ Key = "chkSend3rdParty";  Anchor = "left";  Prompt = "4/7: Hover over 'Send via 3rd party' checkbox and press SPACE" },
    @{ Key = "chkReadyToSend";   Anchor = "left";  Prompt = "5/7: Hover over 'Ready to Send' checkbox and press SPACE" },
    @{ Key = "chkReviewed";      Anchor = "left";  Prompt = "6/7: Hover over 'Reviewed' checkbox and press SPACE" },
    @{ Key = "btnSave";          Anchor = "right"; Prompt = "7/7: Hover over 'Save' button and press SPACE" }
)

# Build UI
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = "Genie Letter Bar (F9 Macro)"
$form.Size = New-Object System.Drawing.Size(470, 345)
$form.MinimumSize = New-Object System.Drawing.Size(420, 290)
$form.TopMost = $true
$form.StartPosition = "Manual"
$workingArea = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location = New-Object System.Drawing.Point(($workingArea.Right - 486), ($workingArea.Top + 40))
$form.BackColor = [System.Drawing.Color]::FromArgb(248, 250, 252)
$form.Font = New-Object System.Drawing.Font("Segoe UI", 9)

$headerLbl = New-Object System.Windows.Forms.Label
$headerLbl.Text = "Genie Letter Macro (Press F9 in Genie)"
$headerLbl.Font = New-Object System.Drawing.Font("Segoe UI", 9.5, [System.Drawing.FontStyle]::Bold)
$headerLbl.ForeColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$headerLbl.Location = New-Object System.Drawing.Point(10, 8)
$headerLbl.Size = New-Object System.Drawing.Size(330, 20)
$form.Controls.Add($headerLbl)

$countLbl = New-Object System.Windows.Forms.Label
$countLbl.Text = "0 pending"
$countLbl.TextAlign = "MiddleRight"
$countLbl.ForeColor = [System.Drawing.Color]::FromArgb(100, 116, 139)
$countLbl.Location = New-Object System.Drawing.Point(344, 8)
$countLbl.Size = New-Object System.Drawing.Size(100, 20)
$countLbl.Anchor = "Top,Right"
$form.Controls.Add($countLbl)

$listBox = New-Object System.Windows.Forms.ListBox
$listBox.Location = New-Object System.Drawing.Point(10, 32)
$listBox.Size = New-Object System.Drawing.Size(434, 128)
$listBox.Anchor = "Top,Bottom,Left,Right"
$listBox.IntegralHeight = $false
$listBox.Font = New-Object System.Drawing.Font("Segoe UI", 8.75)
$form.Controls.Add($listBox)

$infoLbl = New-Object System.Windows.Forms.Label
$infoLbl.Text = "Watching: $PendingDir"
$infoLbl.ForeColor = [System.Drawing.Color]::FromArgb(30, 41, 59)
$infoLbl.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$infoLbl.BorderStyle = "FixedSingle"
$infoLbl.Font = New-Object System.Drawing.Font("Segoe UI", 8.5)
$infoLbl.Location = New-Object System.Drawing.Point(10, 166)
$infoLbl.Size = New-Object System.Drawing.Size(434, 38)
$infoLbl.Anchor = "Bottom,Left,Right"
$infoLbl.Padding = New-Object System.Windows.Forms.Padding(4, 2, 4, 2)
$form.Controls.Add($infoLbl)

$btnRunMacro = New-Object System.Windows.Forms.Button
$btnRunMacro.Text = "Run Macro (F9)"
$btnRunMacro.Location = New-Object System.Drawing.Point(10, 212)
$btnRunMacro.Size = New-Object System.Drawing.Size(180, 36)
$btnRunMacro.Anchor = "Bottom,Left"
$btnRunMacro.BackColor = [System.Drawing.Color]::FromArgb(5, 150, 105)
$btnRunMacro.ForeColor = [System.Drawing.Color]::White
$btnRunMacro.FlatStyle = "Flat"
$btnRunMacro.Font = New-Object System.Drawing.Font("Segoe UI", 9.5, [System.Drawing.FontStyle]::Bold)
$btnRunMacro.Enabled = $false
$form.Controls.Add($btnRunMacro)

$chkAutoSave = New-Object System.Windows.Forms.CheckBox
$chkAutoSave.Text = "Auto-Save"
$chkAutoSave.Checked = $false
$chkAutoSave.Location = New-Object System.Drawing.Point(200, 218)
$chkAutoSave.Size = New-Object System.Drawing.Size(92, 24)
$chkAutoSave.Anchor = "Bottom,Left"
$chkAutoSave.Font = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)
$form.Controls.Add($chkAutoSave)

$btnCalibrate = New-Object System.Windows.Forms.Button
$btnCalibrate.Text = "Calibrate (30s)"
$btnCalibrate.Location = New-Object System.Drawing.Point(300, 212)
$btnCalibrate.Size = New-Object System.Drawing.Size(144, 36)
$btnCalibrate.Anchor = "Bottom,Right"
$btnCalibrate.FlatStyle = "Flat"
$btnCalibrate.Font = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)
$form.Controls.Add($btnCalibrate)

$btnEdi = New-Object System.Windows.Forms.Button
$btnEdi.Text = "Copy EDI"
$btnEdi.Location = New-Object System.Drawing.Point(10, 256)
$btnEdi.Size = New-Object System.Drawing.Size(100, 28)
$btnEdi.Anchor = "Bottom,Left"
$btnEdi.Enabled = $false
$form.Controls.Add($btnEdi)

$btnSkip = New-Object System.Windows.Forms.Button
$btnSkip.Text = "Mark Sent"
$btnSkip.Location = New-Object System.Drawing.Point(116, 256)
$btnSkip.Size = New-Object System.Drawing.Size(100, 28)
$btnSkip.Anchor = "Bottom,Left"
$btnSkip.Enabled = $false
$form.Controls.Add($btnSkip)

$btnRefresh = New-Object System.Windows.Forms.Button
$btnRefresh.Text = "Refresh"
$btnRefresh.Location = New-Object System.Drawing.Point(364, 256)
$btnRefresh.Size = New-Object System.Drawing.Size(80, 28)
$btnRefresh.Anchor = "Bottom,Right"
$form.Controls.Add($btnRefresh)

$script:Entries = @()
$script:LastSignature = ""
$script:Calibration = Load-Calibration
$script:Calibrating = $false
$script:CalibStep = 0
$script:CalibData = @{}
$script:SpaceWasDown = $false
$script:EscWasDown = $false
$script:F9WasDown = $false
$script:MacroRunning = $false

function Set-Status {
    param(
        [string]$Message,
        [string]$Tone = "normal"
    )
    $infoLbl.Text = $Message
    switch ($Tone) {
        "ok"    { $infoLbl.BackColor = [System.Drawing.Color]::FromArgb(220, 252, 231); $infoLbl.ForeColor = [System.Drawing.Color]::FromArgb(22, 101, 52) }
        "warn"  { $infoLbl.BackColor = [System.Drawing.Color]::FromArgb(254, 243, 199); $infoLbl.ForeColor = [System.Drawing.Color]::FromArgb(146, 64, 14) }
        "error" { $infoLbl.BackColor = [System.Drawing.Color]::FromArgb(254, 226, 226); $infoLbl.ForeColor = [System.Drawing.Color]::FromArgb(153, 27, 27) }
        "calib" { $infoLbl.BackColor = [System.Drawing.Color]::FromArgb(219, 234, 254); $infoLbl.ForeColor = [System.Drawing.Color]::FromArgb(30, 64, 175) }
        default { $infoLbl.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249); $infoLbl.ForeColor = [System.Drawing.Color]::FromArgb(30, 41, 59) }
    }
    [System.Windows.Forms.Application]::DoEvents()
}

function Update-CalibrationBadge {
    if ($null -ne $script:Calibration) {
        $btnCalibrate.Text = "Calibrated ✓"
        $btnCalibrate.BackColor = [System.Drawing.Color]::FromArgb(220, 252, 231)
        $btnCalibrate.ForeColor = [System.Drawing.Color]::FromArgb(22, 101, 52)
    } else {
        $btnCalibrate.Text = "Calibrate (30s)"
        $btnCalibrate.BackColor = [System.Drawing.Color]::FromArgb(254, 215, 170)
        $btnCalibrate.ForeColor = [System.Drawing.Color]::FromArgb(154, 52, 18)
    }
}

function Update-ButtonStates {
    $idx = $listBox.SelectedIndex
    $hasSel = ($idx -ge 0 -and $idx -lt $script:Entries.Count)
    $hasCal = ($null -ne $script:Calibration)
    $btnRunMacro.Enabled = ($hasSel -and $hasCal -and -not $script:Calibrating -and -not $script:MacroRunning)
    $btnSkip.Enabled = ($hasSel -and -not $script:Calibrating)
    if ($hasSel) {
        $item = $script:Entries[$idx].Item
        $hasEdi = -not [string]::IsNullOrWhiteSpace([string]$item.gpEdi)
        $btnEdi.Enabled = $hasEdi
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
        }
        Update-ButtonStates
    } catch {
        Set-Status -Message "Cannot reach $PendingDir (check RDP redirected folder)" -Tone "error"
        $countLbl.Text = "offline"
    }
}

function Run-GenieMacro {
    if ($script:MacroRunning -or $script:Calibrating) { return }
    if ($null -eq $script:Calibration) {
        Set-Status -Message "Click 'Calibrate (30s)' once before running F9 macro." -Tone "warn"
        return
    }
    if ($script:Entries.Count -eq 0) {
        Set-Status -Message "No queued letters in pending\." -Tone "warn"
        return
    }

    $script:MacroRunning = $true
    Update-ButtonStates
    try {
        $selfHwnd = $form.Handle
        $cal = $script:Calibration

        # 1. Find existing Letter: window, or click calibrated Red Quill to open it
        $letterHwnd = [Win32Macro]::FindVisibleWindowByTitlePrefix("Letter:", $selfHwnd)
        if ($letterHwnd -eq [IntPtr]::Zero) {
            $genieHwnd = [Win32Macro]::FindGenieMainWindow($selfHwnd)
            if ($genieHwnd -eq [IntPtr]::Zero) {
                Set-Status -Message "Genie main window not found." -Tone "error"
                return
            }
            Set-Status -Message "Opening Red Quill in Genie..." -Tone "calib"
            [void][Win32Macro]::FocusWindow($genieHwnd)
            Start-Sleep -Milliseconds 180
            $gRect = New-Object Win32Macro+RECT
            [void][Win32Macro]::GetWindowRect($genieHwnd, [ref]$gRect)
            $rqX = $gRect.Left + [int]$cal.redQuill.dx
            $rqY = $gRect.Top + [int]$cal.redQuill.dy
            [Win32Macro]::LeftClick($rqX, $rqY)

            # Wait up to 4 seconds for Letter: window
            $deadline = (Get-Date).AddMilliseconds(4000)
            while ((Get-Date) -lt $deadline) {
                Start-Sleep -Milliseconds 150
                [System.Windows.Forms.Application]::DoEvents()
                $letterHwnd = [Win32Macro]::FindVisibleWindowByTitlePrefix("Letter:", $selfHwnd)
                if ($letterHwnd -ne [IntPtr]::Zero) { break }
            }
            if ($letterHwnd -eq [IntPtr]::Zero) {
                Set-Status -Message "Letter window did not open within 4s. Check Red Quill calibration or select a patient." -Tone "error"
                return
            }
            Start-Sleep -Milliseconds 250
        }

        # 2. HARD SAFETY GATE: verify Letter: <Patient Name> matches a queued letter's surname
        $title = [Win32Macro]::GetTitle($letterHwnd)
        $windowPatientName = ($title -replace '^Letter:\s*', '').Trim()

        $matchedIdx = -1
        $selIdx = $listBox.SelectedIndex
        if ($selIdx -ge 0 -and $selIdx -lt $script:Entries.Count) {
            if (Test-SurnameInTitle -Surname ([string]$script:Entries[$selIdx].Item.surname) -WindowPatientName $windowPatientName) {
                $matchedIdx = $selIdx
            }
        }
        if ($matchedIdx -lt 0) {
            $allMatches = @()
            for ($i = 0; $i -lt $script:Entries.Count; $i++) {
                if (Test-SurnameInTitle -Surname ([string]$script:Entries[$i].Item.surname) -WindowPatientName $windowPatientName) {
                    $allMatches += $i
                }
            }
            if ($allMatches.Count -eq 1) {
                $matchedIdx = $allMatches[0]
                $listBox.SelectedIndex = $matchedIdx
            } elseif ($allMatches.Count -gt 1) {
                Set-Status -Message "SAFETY STOP: Multiple queued letters match '$windowPatientName'. Select the exact row and press F9." -Tone "error"
                return
            } else {
                Set-Status -Message "SAFETY STOP: Open letter is '$windowPatientName', no matching queued letter!" -Tone "error"
                return
            }
        }

        $entry = $script:Entries[$matchedIdx]
        $item = $entry.Item

        # 3. Focus verified Letter: window & grab live RECT
        [void][Win32Macro]::FocusWindow($letterHwnd)
        Start-Sleep -Milliseconds 180
        $lRect = New-Object Win32Macro+RECT
        [void][Win32Macro]::GetWindowRect($letterHwnd, [ref]$lRect)

        Set-Status -Message "Filling letter for $($item.patientName)..." -Tone "calib"

        # 4. Template dropdown -> CHAMARA LETTER V1.1 (cursor automatically lands in body!)
        [Win32Macro]::LeftClick(($lRect.Left + [int]$cal.templateDropdown.dx), ($lRect.Top + [int]$cal.templateDropdown.dy))
        Start-Sleep -Milliseconds 350
        [Win32Macro]::LeftClick(($lRect.Left + [int]$cal.templateItem.dx), ($lRect.Top + [int]$cal.templateItem.dy))
        Start-Sleep -Milliseconds 600

        # 5. UTF-8 byte-accurate CF_HTML + UnicodeText -> Ctrl+V
        Set-RichClipboard -Html ([string]$item.html) -Plain ([string]$item.plain)
        Start-Sleep -Milliseconds 100
        [System.Windows.Forms.SendKeys]::SendWait("^v")
        Start-Sleep -Milliseconds 350

        # 6. Tick 3 boxes: Send via 3rd party, Ready to Send, Reviewed
        [Win32Macro]::LeftClick(($lRect.Left + [int]$cal.chkSend3rdParty.dx), ($lRect.Top + [int]$cal.chkSend3rdParty.dy))
        Start-Sleep -Milliseconds 120
        [Win32Macro]::LeftClick(($lRect.Left + [int]$cal.chkReadyToSend.dx), ($lRect.Top + [int]$cal.chkReadyToSend.dy))
        Start-Sleep -Milliseconds 120
        [Win32Macro]::LeftClick(($lRect.Left + [int]$cal.chkReviewed.dx), ($lRect.Top + [int]$cal.chkReviewed.dy))
        Start-Sleep -Milliseconds 120

        # 7. Auto-Save (only if toggled ON)
        if ($chkAutoSave.Checked) {
            [Win32Macro]::LeftClick(($lRect.Right - [int]$cal.btnSave.dxFromRight), ($lRect.Top + [int]$cal.btnSave.dy))
            Start-Sleep -Milliseconds 300
            Move-ItemToSent -FilePath $entry.FilePath -Item $item
            Set-Status -Message "SAVED & SENT: $($item.patientName)" -Tone "ok"
            Refresh-Queue -Force
        } else {
            Set-Status -Message "Filled '$($item.patientName)'! Review & click Save in Genie (tick Auto-Save once happy)." -Tone "ok"
        }
    } catch {
        Set-Status -Message "Macro error: $($_.Exception.Message)" -Tone "error"
    } finally {
        $script:MacroRunning = $false
        Update-ButtonStates
    }
}

$listBox.Add_SelectedIndexChanged({ Update-ButtonStates })
$btnRefresh.Add_Click({ Refresh-Queue -Force })
$btnRunMacro.Add_Click({ Run-GenieMacro })

$btnCalibrate.Add_Click({
    if ($script:Calibrating) {
        $script:Calibrating = $false
        Set-Status -Message "Calibration cancelled." -Tone "warn"
        Update-ButtonStates
        return
    }
    $script:Calibrating = $true
    $script:CalibStep = 0
    $script:CalibData = @{}
    $script:SpaceWasDown = [Win32Macro]::IsKeyDown([Win32Macro]::VK_SPACE)
    $script:EscWasDown = [Win32Macro]::IsKeyDown([Win32Macro]::VK_ESCAPE)
    $btnCalibrate.Text = "Cancel Calib"
    Set-Status -Message $CalibrationSteps[0].Prompt -Tone "calib"
    Update-ButtonStates
})

$btnEdi.Add_Click({
    $idx = $listBox.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:Entries.Count) { return }
    $edi = [string]$script:Entries[$idx].Item.gpEdi
    if (-not [string]::IsNullOrWhiteSpace($edi)) {
        [System.Windows.Forms.Clipboard]::SetText($edi)
        Set-Status -Message "Copied EDI: $edi" -Tone "ok"
    }
})

$btnSkip.Add_Click({
    $idx = $listBox.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:Entries.Count) { return }
    $entry = $script:Entries[$idx]
    try {
        Move-ItemToSent -FilePath $entry.FilePath -Item $entry.Item
        Set-Status -Message "Marked sent: $($entry.Item.patientName)" -Tone "ok"
        Refresh-Queue -Force
    } catch {
        Set-Status -Message "Mark sent failed: $($_.Exception.Message)" -Tone "error"
    }
})

# Poll queue every 2s
$queueTimer = New-Object System.Windows.Forms.Timer
$queueTimer.Interval = 2000
$queueTimer.Add_Tick({ Refresh-Queue })

# Poll hotkeys (F9 macro, SPACE/ESC during calibration) every 80ms
$keyTimer = New-Object System.Windows.Forms.Timer
$keyTimer.Interval = 80
$keyTimer.Add_Tick({
    if ($script:Calibrating) {
        $escDown = [Win32Macro]::IsKeyDown([Win32Macro]::VK_ESCAPE)
        $spaceDown = [Win32Macro]::IsKeyDown([Win32Macro]::VK_SPACE)

        if ($escDown -and -not $script:EscWasDown) {
            $script:Calibrating = $false
            Update-CalibrationBadge
            Update-ButtonStates
            Set-Status -Message "Calibration cancelled." -Tone "warn"
        } elseif ($spaceDown -and -not $script:SpaceWasDown) {
            $step = $CalibrationSteps[$script:CalibStep]
            $pt = New-Object Win32Macro+POINT
            $rect = New-Object Win32Macro+RECT
            $winTitle = ""
            $targetHwnd = [Win32Macro]::GetTopLevelWindowAtCursor([ref]$pt, [ref]$rect, [ref]$winTitle)
            if ($targetHwnd -eq $form.Handle) {
                Set-Status -Message "Move mouse over GENIE (not this bar!), then press SPACE." -Tone "warn"
            } else {
                if ($step.Anchor -eq "right") {
                    $script:CalibData[$step.Key] = [ordered]@{
                        dxFromRight = ($rect.Right - $pt.X)
                        dy          = ($pt.Y - $rect.Top)
                    }
                } else {
                    $script:CalibData[$step.Key] = [ordered]@{
                        dx = ($pt.X - $rect.Left)
                        dy = ($pt.Y - $rect.Top)
                    }
                }
                $script:CalibStep++
                if ($script:CalibStep -ge $CalibrationSteps.Count) {
                    $script:Calibrating = $false
                    $calObj = [PSCustomObject]$script:CalibData
                    Save-Calibration -Cal $calObj
                    $script:Calibration = $calObj
                    Update-CalibrationBadge
                    Update-ButtonStates
                    Set-Status -Message "Calibration saved! Select a patient in Genie and press F9." -Tone "ok"
                } else {
                    Set-Status -Message $CalibrationSteps[$script:CalibStep].Prompt -Tone "calib"
                }
            }
        }
        $script:EscWasDown = $escDown
        $script:SpaceWasDown = $spaceDown
        return
    }

    $f9Down = [Win32Macro]::IsKeyDown([Win32Macro]::VK_F9)
    if ($f9Down -and -not $script:F9WasDown) {
        Run-GenieMacro
    }
    $script:F9WasDown = $f9Down
})

$form.Add_Shown({
    Update-CalibrationBadge
    Refresh-Queue -Force
    if ($null -eq $script:Calibration) {
        Set-Status -Message "First time: click 'Calibrate (30s)' once to teach Genie button positions." -Tone "warn"
    } else {
        Set-Status -Message "Ready! Select a patient in Genie and press F9." -Tone "ok"
    }
    $queueTimer.Start()
    $keyTimer.Start()
})

$form.Add_FormClosing({
    $queueTimer.Stop()
    $queueTimer.Dispose()
    $keyTimer.Stop()
    $keyTimer.Dispose()
})

[void]$form.ShowDialog()
