# Runs the Windows installer as a person would, takes a picture of each
# page, and uninstalls again (for the documentation; the workflow runs it on
# Windows runners, best effort, since it needs the runner's desktop).
#
#   scripts/desktop/nsis-screenshots.ps1 -Setup ClassAct-<v>-Windows-Setup.exe -Out screenshots
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hWnd, int id);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  public static IntPtr Find(string prefix) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var text = new StringBuilder(256);
      GetWindowText(h, text, 256);
      if (text.ToString().StartsWith(prefix)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Text(IntPtr hWnd) { var text = new StringBuilder(256); GetWindowText(hWnd, text, 256); return text.ToString(); }
}
'@
[Win]::SetProcessDPIAware() | Out-Null

function Wait-Window([string]$prefix, [int]$seconds = 60) {
  for ($i = 0; $i -lt $seconds * 4; $i++) {
    $h = [Win]::Find($prefix)
    if ($h -ne [IntPtr]::Zero) { return $h }
    Start-Sleep -Milliseconds 250
  }
  throw "No window titled '$prefix…' appeared"
}
function Save-Window([IntPtr]$h, [string]$name) {
  Start-Sleep -Milliseconds 700
  $r = New-Object Win+RECT
  [Win]::GetWindowRect($h, [ref]$r) | Out-Null
  $bitmap = New-Object System.Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $hdc = $graphics.GetHdc()
  [Win]::PrintWindow($h, $hdc, 2) | Out-Null   # PW_RENDERFULLCONTENT
  $graphics.ReleaseHdc($hdc)
  $bitmap.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose(); $bitmap.Dispose()
  Write-Host "  $name.png"
}
# The wizard's buttons: 1 Next/Install/Finish, 2 Cancel, 3 Back.
function Press([IntPtr]$h, [int]$id) { [Win]::PostMessage($h, 0x0111, [IntPtr]$id, [Win]::GetDlgItem($h, $id)) | Out-Null }
function Button-Text([IntPtr]$h, [int]$id) { [Win]::Text([Win]::GetDlgItem($h, $id)) }

$process = Start-Process -FilePath $Setup -PassThru
$wizard = Wait-Window 'ClassAct'
Save-Window $wizard '1-welcome'
Press $wizard 1
Save-Window $wizard '2-shortcuts'
Press $wizard 1
Start-Sleep -Milliseconds 400
Save-Window $wizard '3-installing'
for ($i = 0; $i -lt 240 -and (Button-Text $wizard 1) -notmatch 'Finish'; $i++) { Start-Sleep -Milliseconds 500 }
Save-Window $wizard '4-finished'
# Untick "Open ClassAct now" (the Modern UI finish page's checkbox, id 1203), then Finish.
$page = [Win]::GetDlgItem($wizard, 1018)
if ($page -ne [IntPtr]::Zero) { [Win]::PostMessage([Win]::GetDlgItem($page, 1203), 0x00F1, [IntPtr]0, [IntPtr]::Zero) | Out-Null }
Press $wizard 1
$process.WaitForExit(30000) | Out-Null
Get-Process ClassAct -ErrorAction SilentlyContinue | Stop-Process -Force

$uninstaller = Get-ChildItem "$env:LOCALAPPDATA\Programs\ClassAct" -Filter 'Uninstall*.exe' | Select-Object -First 1
Start-Process -FilePath $uninstaller.FullName | Out-Null
$remover = Wait-Window 'ClassAct'
Save-Window $remover '5-uninstall'
Press $remover 2
Start-Sleep -Seconds 2
Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait
Write-Host 'Installer pages captured; ClassAct uninstalled again.'
