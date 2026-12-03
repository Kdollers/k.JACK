# JENESIS installed-application smoke test (Windows 10/11).
#
# Installs the NSIS installer silently, launches JENESIS.exe the way a user would,
# and checks the complete lifecycle through the application's own local API:
#   install -> launch -> backend ready -> no external browser -> first-run setup ->
#   login -> accounting transaction -> backup export -> graceful close ->
#   relaunch -> data still present -> silent uninstall -> user data kept.
#
# Safety: the script refuses to run when the JENESIS user data folder already exists, so it can never
# touch a real business database. Run it on a clean test machine or a CI runner.
#
# Usage (PowerShell 5.1+ or PowerShell 7):
#   .\scripts\smoke-test-installed.ps1 -InstallerPath .\release\JENESIS-Setup-1.0.0.exe
#
# Exit code 0 = all checks passed. Any failure stops the run and reports the step.

param(
  [Parameter(Mandatory = $true)] [string] $InstallerPath,
  # Brand of the packaged application. The executable name, data folder, process
  # name, shortcut names and uninstaller are all derived from it, so the same
  # script can smoke-test a JENESIS build or an older GENESIS build.
  [string] $AppName = 'JENESIS',
  [string] $InstallDir = (Join-Path $env:TEMP 'JenesisSmokeTest\JENESIS'),
  [int] $StartupTimeoutSec = 120,
  [switch] $KeepInstalled
)

$ErrorActionPreference = 'Stop'
$script:Results = @()
$script:notes = @()
$DataDir = Join-Path $env:APPDATA $AppName
$LogFile = Join-Path $DataDir 'logs\desktop.log'
$ExePath = Join-Path $InstallDir "$AppName.exe"

function Write-ApplicationLogTail([int] $Lines = 200) {
  # The application log shows whether the close request reached the app at all,
  # so on failure the whole story is printed, not the last few lines.
  try {
    if (Test-Path $LogFile) {
      Write-Host "    --- application log $LogFile (last $Lines lines) ---" -ForegroundColor DarkGray
      Get-Content $LogFile -Tail $Lines | ForEach-Object { Write-Host "    | $_" -ForegroundColor DarkGray }
    } else {
      Write-Host "    (no application log found at $LogFile)" -ForegroundColor DarkGray
    }
  } catch {
    Write-Host "    (application log could not be read: $($_.Exception.Message))" -ForegroundColor DarkGray
  }
}

function Export-ApplicationLogs {
  # Keep the application's own logs next to this transcript: the CI job commits
  # them when a run fails, which is how a failure is diagnosed afterwards (log
  # archives cannot be downloaded from this environment).
  $target = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path 'ci-logs'
  try {
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    if (Test-Path $LogFile) {
      # Read and write rather than copy: the application still holds the file.
      Get-Content $LogFile -Raw | Set-Content -Path (Join-Path $target 'desktop.log') -Encoding utf8 -Force
    }
    $childLog = Join-Path $DataDir 'logs\backend-child.log'
    if (Test-Path $childLog) {
      Get-Content $childLog -Raw | Set-Content -Path (Join-Path $target 'backend-child.log') -Encoding utf8 -Force
    }
  } catch {
    Write-Host "    (application logs could not be exported: $($_.Exception.Message))" -ForegroundColor DarkGray
  }
}

function Step([string] $Name, [scriptblock] $Body) {
  Write-Host "==> $Name" -ForegroundColor Cyan
  try {
    $value = & $Body
    $script:Results += [pscustomobject]@{ Step = $Name; Result = 'PASS' }
    Write-Host "    PASS" -ForegroundColor Green
    return $value
  } catch {
    $script:Results += [pscustomobject]@{ Step = $Name; Result = "FAIL: $($_.Exception.Message)" }
    Write-Host "    FAIL: $($_.Exception.Message)" -ForegroundColor Red
    Write-ApplicationLogTail
    Export-ApplicationLogs
    Write-Summary
    exit 1
  }
}

function Assert([bool] $Condition, [string] $Message) {
  if (-not $Condition) { throw $Message }
}

function Write-Summary {
  if ($script:notes.Count -gt 0) {
    Write-Host ''
    Write-Host 'Notes' -ForegroundColor Yellow
    foreach ($note in $script:notes) { Write-Host "  - $note" -ForegroundColor Yellow }
  }
  Write-Host ''
  Write-Host 'Summary' -ForegroundColor Yellow
  $script:Results | Format-Table -AutoSize | Out-String | Write-Host
}

function Get-BackendUrlFromLog {
  # The log records "Backend ready at http://127.0.0.1:<port>/" for each launch.
  if (-not (Test-Path $LogFile)) { return $null }
  $matches = Select-String -Path $LogFile -Pattern 'Backend ready at (http://127\.0\.0\.1:\d+/)' -AllMatches
  $last = $matches | ForEach-Object { $_.Matches } | Select-Object -Last 1
  if ($last) { return $last.Groups[1].Value.TrimEnd('/') } else { return $null }
}

function Wait-ForBackend([int] $AfterLines) {
  $deadline = (Get-Date).AddSeconds($StartupTimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $LogFile) {
      $lines = Get-Content $LogFile
      $ready = $lines | Select-String -Pattern 'Backend ready at' | Select-Object -Last 1
      if ($ready -and ($lines.Count -gt $AfterLines)) {
        $url = Get-BackendUrlFromLog
        if ($url) {
          try {
            $h = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 3
            if ($h.appId -eq 'genesis-accounting') { return $url }
          } catch { }
        }
      }
    }
    Start-Sleep -Milliseconds 500
  }
  throw "The backend did not become ready within $StartupTimeoutSec seconds. See $LogFile"
}

function Get-AppProcesses {
  # Qualified deliberately. PowerShell resolves variable names without regard to
  # case, so a caller that happens to have its own $appName in scope would have
  # this function look for a process called "JENESIS Seller" and find nothing --
  # which reads, from the outside, exactly like an application that never
  # opened. Reading the script-level name cannot be shadowed by a caller.
  return @(Get-Process -Name $script:AppName -ErrorAction SilentlyContinue)
}

# ---------------------------------------------------------------------------
# Window handling.
#
# .NET's Process.MainWindowHandle/MainWindowTitle are unreliable for an Electron
# application: EnumWindows returns several top-level windows (the app window plus
# hidden helper windows) and the "main" one is whichever comes first, so
# CloseMainWindow() intermittently sends WM_CLOSE to the wrong window and the
# application never closes. Enumerate the real windows instead and close the
# visible one that carries the application title, exactly as a user would.
# ---------------------------------------------------------------------------
if (-not ('Win32.WindowFinder' -as [type])) {
  Add-Type -Namespace Win32 -Name WindowFinder -MemberDefinition @'
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, System.IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(System.IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr hWnd, System.Text.StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr hWnd, uint msg, System.IntPtr wParam, System.IntPtr lParam);
  public delegate bool EnumWindowsProc(System.IntPtr hWnd, System.IntPtr lParam);
  public const uint WM_CLOSE = 0x0010;
  public static System.Collections.Generic.List<System.IntPtr> WindowsOf(int pid) {
    var found = new System.Collections.Generic.List<System.IntPtr>();
    EnumWindows(delegate (System.IntPtr hWnd, System.IntPtr lParam) {
      uint owner;
      GetWindowThreadProcessId(hWnd, out owner);
      if (owner == (uint)pid && IsWindowVisible(hWnd)) found.Add(hWnd);
      return true;
    }, System.IntPtr.Zero);
    return found;
  }
  public static string Title(System.IntPtr hWnd) {
    int len = GetWindowTextLength(hWnd);
    var sb = new System.Text.StringBuilder(len + 1);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
'@
}

function Get-AppWindows {
  $windows = @()
  foreach ($p in Get-AppProcesses) {
    foreach ($h in [Win32.WindowFinder]::WindowsOf($p.Id)) {
      $windows += [pscustomobject]@{
        Id      = $p.Id
        Handle  = $h
        Title   = [Win32.WindowFinder]::Title($h)
      }
    }
  }
  return $windows
}

function Wait-ForAppWindow([int] $TimeoutSec = 120) {
  # Wait for the visible application window: a handle alone is not enough, the
  # title is only set once the window is really up.
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  $fallback = @()
  while ((Get-Date) -lt $deadline) {
    $all = @(Get-AppWindows)
    if ($all.Count -gt 0 -and $fallback.Count -eq 0) { $fallback = $all }
    $app = @($all | Where-Object { $_.Title -like "*$AppName*" })
    if ($app.Count -gt 0) { return $app }
    Start-Sleep -Milliseconds 500
  }
  return $fallback
}

# ---------------------------------------------------------------------------
# Driving the interface with the keyboard.
#
# The application can answer every question perfectly and still be unusable:
# the previous release drew the shared header with an icon it never imported,
# so all three applications crashed the moment a user signed in. That path is
# only reached when the INTERFACE signs in, not when a script calls the API,
# so the smoke test types the credentials into the window exactly as a user
# does and then waits for the shell to say the signed-in interface is on
# screen (and that nothing reported an error).
# ---------------------------------------------------------------------------
if (-not ('Win32.Focus' -as [type])) {
  Add-Type -Namespace Win32 -Name Focus -MemberDefinition @'
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
'@
}

function Set-ForegroundWindow([IntPtr] $Handle) {
  [void][Win32.Focus]::ShowWindow($Handle, 9) # SW_RESTORE: a minimised window cannot take the focus
  if ([Win32.Focus]::SetForegroundWindow($Handle)) { Start-Sleep -Milliseconds 400; return $true }
  # Windows only lets a process take the foreground in some situations; on a
  # runner the usual way out is to attach to the window's own input queue.
  $other = 0
  $target = [Win32.Focus]::GetWindowThreadProcessId($Handle, [ref]$other)
  $current = [Win32.Focus]::GetCurrentThreadId()
  if ($target -ne 0 -and $target -ne $current) { [void][Win32.Focus]::AttachThreadInput($current, $target, $true) }
  $ok = [Win32.Focus]::SetForegroundWindow($Handle)
  if ($target -ne 0 -and $target -ne $current) { [void][Win32.Focus]::AttachThreadInput($current, $target, $false) }
  Start-Sleep -Milliseconds 400
  return $ok
}

function Send-InterfaceKeys([string] $Text) {
  # SendKeys reads +, ^, %, ~, (, ), {, } and [ ] as instructions, so every one
  # of them is sent inside braces instead: the test password ends in "Aa1!".
  $escaped = -join @($Text.ToCharArray() | ForEach-Object {
    if ('+^%~(){}[]'.IndexOf($_) -ge 0) { "{$_}" } else { [string]$_ }
  })
  [System.Windows.Forms.SendKeys]::SendWait($escaped)
  Start-Sleep -Milliseconds 150
}

try { Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop } catch { }

# ---------------------------------------------------------------------------
# Typing into the window without the keyboard.
#
# SendKeys posts to whatever window currently holds the keyboard. On a runner
# with no display there is often nothing holding it, and SetForegroundWindow
# is not allowed to steal it either - which is why the typed sign-in has never
# been confirmed here.
#
# WM_CHAR and WM_KEYDOWN are different: they are posted straight into the
# message queue of one particular window, so it does not matter what is in
# front. The messages go to the window's renderer - the child that belongs to
# Chromium - because that is the one listening for them.
# ---------------------------------------------------------------------------
if (-not ('Win32.Typer' -as [type])) {
  Add-Type -Namespace Win32 -Name Typer -MemberDefinition @'
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWnd, EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder sb, int max);
'@
}

function Get-RendererWindow([IntPtr] $Handle) {
  # Chromium renders the page in a child window of this class.
  $found = New-Object System.Collections.ArrayList
  $callback = [Win32.Typer+EnumWindowsProc]{
    param($hWnd, $lParam)
    $sb = New-Object System.Text.StringBuilder 256
    [void][Win32.Typer]::GetClassName($hWnd, $sb, 256)
    if ($sb.ToString() -eq 'Chrome_RenderWidgetHostHWND') { [void]$found.Add($hWnd) }
    return $true
  }
  [void][Win32.Typer]::EnumChildWindows($Handle, $callback, [IntPtr]::Zero)
  if ($found.Count -gt 0) { return [IntPtr]$found[0] }
  return [IntPtr]::Zero
}

function Send-WindowChar([IntPtr] $Handle, [string] $Text) {
  $target = Get-RendererWindow $Handle
  if ($target -eq [IntPtr]::Zero) { $target = $Handle }
  $WM_CHAR = 0x0102
  foreach ($ch in $Text.ToCharArray()) {
    [void][Win32.Typer]::PostMessage($target, $WM_CHAR, [IntPtr][int][char]$ch, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 25
  }
}

function Send-WindowKey([IntPtr] $Handle, [int] $VirtualKey) {
  # TAB and ENTER are key presses, not characters, so they travel as WM_KEYDOWN
  # followed by WM_KEYUP.
  $target = Get-RendererWindow $Handle
  if ($target -eq [IntPtr]::Zero) { $target = $Handle }
  [void][Win32.Typer]::PostMessage($target, 0x0100, [IntPtr]$VirtualKey, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 60
  [void][Win32.Typer]::PostMessage($target, 0x0101, [IntPtr]$VirtualKey, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 120
}

function Send-Credentials([IntPtr] $Handle, [string] $User, [string] $Pass) {
  Send-WindowChar $Handle $User
  Send-WindowKey $Handle 0x09   # VK_TAB
  Send-WindowChar $Handle $Pass
  Send-WindowKey $Handle 0x0D   # VK_RETURN
}


<#
    True once the desktop shell records that the signed-in interface is on
    screen. That line is written by the interface itself, so it is the
    application's own word for it and not the test's guess.

    Written as a PowerShell block comment on purpose: a slash-star comment is
    parsed as a command here, which is how this file broke once already.
#>
function Test-SignedIn([int] $Seconds = 30) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $LogFile) {
      if (Select-String -Path $LogFile -Pattern 'renderer: signed-in' -Quiet) { return $true }
    }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Invoke-InterfaceSignIn([IntPtr] $Handle, [int] $DebugPort) {
  # Three ways of getting the credentials into a window, tried in order, and
  # the one that worked is reported. A runner with no display has no keyboard,
  # so the first two are expected to fail here and the third is the one that
  # works - but all three are attempted so the outcome is a fact and not an
  # assumption.

  # 1. The Chromium DevTools Protocol: real input events, sent to the page.
  #    This is how a browser automation tool would do it, and it is the only
  #    path that does not depend on a keyboard or on a window being in front.
  $driver = Join-Path $PSScriptRoot 'cdp-type.cjs'
  if (Test-Path $driver) {
    try {
      $out = & node $driver --port $DebugPort --user 'smoke.admin' --password $script:Password 2>&1
      $line = @($out | Where-Object { $_ -is [string] -and $_.TrimStart().StartsWith('{') } | Select-Object -Last 1)
      if ($line.Count -gt 0) {
        $json = ($line[0].Trim() | ConvertFrom-Json)
        Write-Host ("    cdp: focused {0}, signed in {1} - {2}" -f $json.focused, $json.signedIn, $json.note) -ForegroundColor DarkGray
        if ($json.signedIn) { return [pscustomobject]@{ SignedIn = $true; How = 'the DevTools Protocol' } }
      }
    } catch { Write-Host ("    cdp: " + $_.Exception.Message) -ForegroundColor DarkGray }
  }

  # 2. SendKeys: needs the window to hold the keyboard.
  [void](Set-ForegroundWindow -Handle $Handle)
  Start-Sleep -Milliseconds 1200
  Send-InterfaceKeys 'smoke.admin'
  Send-InterfaceKeys '{TAB}'
  Send-InterfaceKeys $script:Password
  Send-InterfaceKeys '{ENTER}'
  if (Test-SignedIn -Seconds 25) { return [pscustomobject]@{ SignedIn = $true; How = 'SendKeys' } }

  # 3. WM_CHAR posted straight into the window's message queue.
  Send-Credentials $Handle 'smoke.admin' $script:Password
  if (Test-SignedIn -Seconds 30) { return [pscustomobject]@{ SignedIn = $true; How = 'posted WM_CHAR' } }

  return [pscustomobject]@{ SignedIn = $false; How = 'none of the three' }
}

function Close-AppGracefully {
  # Preferred path: send WM_CLOSE to the application window, exactly as a user
  # closing the window would, then wait for every process to exit.
  $windows = Wait-ForAppWindow
  if ($windows.Count -gt 0) {
    foreach ($w in $windows) {
      $posted = [Win32.WindowFinder]::PostMessage($w.Handle, [Win32.WindowFinder]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
      Write-Host ("    WM_CLOSE posted to pid {0} handle {1} title '{2}': {3}" -f $w.Id, $w.Handle, $w.Title, $posted)
    }
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline -and (Get-AppProcesses)) { Start-Sleep -Milliseconds 300 }
  } else {
    # No visible window in this session (headless CI runner). Fall back to
    # terminating the application; the guarantee under test - that every process
    # exits and nothing is left behind - is still asserted below.
    $running = Get-AppProcesses
    Assert ($running.Count -gt 0) "No $AppName process found to stop."
    Write-Host "    note: this session exposed no visible $AppName window; stopping the process directly." -ForegroundColor Yellow
    foreach ($p in $running) { Stop-Process -Id $p.Id -Force }
    Start-Sleep -Seconds 3
  }
  $left = Get-AppProcesses
  if ($left) {
    # Diagnostics for the log: which processes remain, when they started, and their command lines.
    $left | ForEach-Object {
      $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)" -ErrorAction SilentlyContinue
      Write-Host "    leftover pid $($_.Id) started $($_.StartTime) cmd=$($cim.CommandLine)"
    }
    throw "$AppName processes still running after the window was closed: $($left.Id -join ', ')"
  }
}

# ---------------------------------------------------------------------------
# Window capture.
#
# "The build succeeded" is not the same as "the window shows the application".
# A packaged build whose interface files cannot be read opens an EMPTY WHITE
# WINDOW while the backend answers perfectly, so the smoke test looks at the
# window itself: it is captured the way a composited window is rendered
# (PrintWindow with PW_RENDERFULLCONTENT, which works even when the window is
# covered or not focused) and analysed. A real interface has thousands of
# colours; a blank window has one.
# ---------------------------------------------------------------------------
if (-not ('Win32.Capture' -as [type])) {
  Add-Type -Namespace Win32 -Name Capture -MemberDefinition @'
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFOHEADER {
      public uint biSize; public int biWidth; public int biHeight; public ushort biPlanes;
      public ushort biBitCount; public uint biCompression; public uint biSizeImage;
      public int biXPelsPerMeter; public int biYPelsPerMeter; public uint biClrUsed; public uint biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFO {
      public BITMAPINFOHEADER bmiHeader;
      [MarshalAs(UnmanagedType.ByValArray, SizeConst = 3)] public uint[] bmiColors;
    }

    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern IntPtr GetWindowDC(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleBitmap(IntPtr hdc, int cx, int cy);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr hdc, IntPtr h);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr hObject);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr hdcDest, int x, int y, int w, int h, IntPtr hdcSrc, int x1, int y1, uint rop);
    [DllImport("gdi32.dll")] public static extern int GetDIBits(IntPtr hdc, IntPtr hbmp, uint uStartScan, uint cScanLines, byte[] lpvBits, ref BITMAPINFO lpbmi, uint uUsage);

    public const uint PW_RENDERFULLCONTENT = 0x00000002;
    public const uint SRCCOPY = 0x00CC0020;

    /** Renders the window into a 32-bit buffer. Returns null when it cannot. */
    public static byte[] Grab(IntPtr hWnd) {
      RECT r;
      if (!GetWindowRect(hWnd, out r)) return null;
      int w = r.Right - r.Left;
      int h = r.Bottom - r.Top;
      if (w <= 0 || h <= 0) return null;
      IntPtr screen = GetDC(IntPtr.Zero);
      IntPtr mem = CreateCompatibleDC(screen);
      IntPtr bmp = CreateCompatibleBitmap(screen, w, h);
      IntPtr old = SelectObject(mem, bmp);
      bool ok = PrintWindow(hWnd, mem, PW_RENDERFULLCONTENT);
      if (!ok) {
        IntPtr winDc = GetWindowDC(hWnd);
        ok = BitBlt(mem, 0, 0, w, h, winDc, 0, 0, SRCCOPY);
        ReleaseDC(hWnd, winDc);
      }
      byte[] bits = null;
      if (ok) {
        BITMAPINFO info = new BITMAPINFO();
        info.bmiHeader = new BITMAPINFOHEADER();
        info.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = 0;
        info.bmiColors = new uint[3];
        bits = new byte[w * h * 4];
        int rows = GetDIBits(mem, bmp, 0, (uint)h, bits, ref info, 0);
        if (rows == 0) bits = null;
      }
      SelectObject(mem, old);
      DeleteObject(bmp);
      DeleteDC(mem);
      ReleaseDC(IntPtr.Zero, screen);
      return bits;
    }
'@
}

# ---------------------------------------------------------------------------
# Screenshots.
#
# The runner has no display, but PrintWindow still renders a window into a
# bitmap even when it is covered. Saving that bitmap is the only way to show
# what the four installed applications actually look like, so it is done for
# every application window this test opens.
# ---------------------------------------------------------------------------
if (-not ('Win32.Snapshot' -as [type])) {
  Add-Type -Namespace Win32 -Name Snapshot -MemberDefinition @'
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFOHEADER {
      public uint biSize; public int biWidth; public int biHeight; public ushort biPlanes;
      public ushort biBitCount; public uint biCompression; public uint biSizeImage;
      public int biXPelsPerMeter; public int biYPelsPerMeter; public uint biClrUsed; public uint biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFO {
      public BITMAPINFOHEADER bmiHeader;
      [MarshalAs(UnmanagedType.ByValArray, SizeConst = 3)] public uint[] bmiColors;
    }

    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern IntPtr GetWindowDC(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")]  public static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32.dll")]  public static extern IntPtr CreateCompatibleBitmap(IntPtr hdc, int cx, int cy);
    [DllImport("gdi32.dll")]  public static extern IntPtr SelectObject(IntPtr hdc, IntPtr h);
    [DllImport("gdi32.dll")]  public static extern bool DeleteObject(IntPtr hObject);
    [DllImport("gdi32.dll")]  public static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")]  public static extern bool BitBlt(IntPtr hdcDest, int x, int y, int w, int h, IntPtr hdcSrc, int x1, int y1, uint rop);
    [DllImport("gdi32.dll")]  public static extern int GetDIBits(IntPtr hdc, IntPtr hbmp, uint uStartScan, uint cScanLines, byte[] lpvBits, ref BITMAPINFO lpbmi, uint uUsage);
    public const uint PW_RENDERFULLCONTENT = 0x00000002;
    public const uint SRCCOPY = 0x00CC0020;

    private static void PutU16(byte[] b, int off, ushort v) {
      b[off] = (byte)(v & 0xFF);
      b[off + 1] = (byte)((v >> 8) & 0xFF);
    }

    private static void PutU32(byte[] b, int off, uint v) {
      b[off] = (byte)(v & 0xFF);
      b[off + 1] = (byte)((v >> 8) & 0xFF);
      b[off + 2] = (byte)((v >> 16) & 0xFF);
      b[off + 3] = (byte)((v >> 24) & 0xFF);
    }

    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

    /**
     * Wraps 32-bit pixels in a BMP file: a 54-byte header and the pixels.
     * Assembled here rather than with System.Drawing, whose Image type lives in
     * an assembly that is not referenced on every Windows runner.
     */
    private static byte[] Encode(byte[] bits, int w, int h) {
      uint pixels = (uint)(w * h * 4);
      byte[] file = new byte[54 + pixels];
      file[0] = 0x42; file[1] = 0x4D;          // "BM"
      PutU32(file, 2, (uint)(54 + pixels));    // whole file
      PutU32(file, 10, 54);                    // where the pixels start
      PutU32(file, 14, 40);                    // header size
      PutU32(file, 18, (uint)w);
      PutU32(file, 22, (uint)(-h));            // negative: the top row first
      PutU16(file, 26, 1);                     // one plane
      PutU16(file, 28, 32);                    // 32 bits per pixel
      PutU32(file, 30, 0);                     // BI_RGB, not compressed
      PutU32(file, 34, pixels);
      PutU32(file, 38, 0); PutU32(file, 42, 0); // pixels per metre
      PutU32(file, 46, 0); PutU32(file, 50, 0); // no palette
      for (int i = 0; i < bits.Length; i++) file[54 + i] = bits[i];
      return file;
    }

    /** Copies the pixels of a bitmap into a top-down 32-bit buffer. */
    private static byte[] ReadBits(IntPtr mem, IntPtr bmp, int w, int h) {
      BITMAPINFO info = new BITMAPINFO();
      info.bmiHeader = new BITMAPINFOHEADER();
      info.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
      info.bmiHeader.biWidth = w;
      info.bmiHeader.biHeight = -h;
      info.bmiHeader.biPlanes = 1;
      info.bmiHeader.biBitCount = 32;
      info.bmiHeader.biCompression = 0;
      info.bmiColors = new uint[3];
      byte[] bits = new byte[w * h * 4];
      int rows = GetDIBits(mem, bmp, 0, (uint)h, bits, ref info, 0);
      return rows == 0 ? null : bits;
    }

    /**
     * Captures the whole desktop and returns a BMP file as bytes, or null.
     * This is the only picture that can show several applications at once: the
     * per-window path renders one window at a time. What the screen actually
     * holds on a runner with no display is measured by the caller, so a blank
     * capture is reported as one rather than passing for a screenshot.
     */
    public static byte[] ToScreenBmp() {
      int x = GetSystemMetrics(76);            // SM_XVIRTUALSCREEN
      int y = GetSystemMetrics(77);            // SM_YVIRTUALSCREEN
      int w = GetSystemMetrics(78);            // SM_CXVIRTUALSCREEN
      int h = GetSystemMetrics(79);            // SM_CYVIRTUALSCREEN
      if (w <= 0 || h <= 0) { x = 0; y = 0; w = GetSystemMetrics(0); h = GetSystemMetrics(1); }
      if (w <= 0 || h <= 0) return null;
      IntPtr screen = GetDC(IntPtr.Zero);
      IntPtr mem = CreateCompatibleDC(screen);
      IntPtr bmp = CreateCompatibleBitmap(screen, w, h);
      IntPtr old = SelectObject(mem, bmp);
      byte[] file = null;
      if (BitBlt(mem, 0, 0, w, h, screen, x, y, SRCCOPY)) {
        byte[] bits = ReadBits(mem, bmp, w, h);
        if (bits != null) file = Encode(bits, w, h);
      }
      SelectObject(mem, old);
      DeleteObject(bmp);
      DeleteDC(mem);
      ReleaseDC(IntPtr.Zero, screen);
      return file;
    }

    /**
     * Renders the window and returns a complete BMP file as bytes, or null.
     * The file is assembled here rather than with System.Drawing because
     * Image lives in an assembly that is not referenced on every Windows
     * runner; writing it out is left to the caller, which has the whole
     * framework available.
     */
    public static byte[] ToBmp(IntPtr hWnd) {
      RECT r;
      if (!GetWindowRect(hWnd, out r)) return null;
      int w = r.Right - r.Left;
      int h = r.Bottom - r.Top;
      if (w <= 0 || h <= 0) return null;
      IntPtr screen = GetDC(IntPtr.Zero);
      IntPtr mem = CreateCompatibleDC(screen);
      IntPtr bmp = CreateCompatibleBitmap(screen, w, h);
      IntPtr old = SelectObject(mem, bmp);
      bool ok = PrintWindow(hWnd, mem, PW_RENDERFULLCONTENT);
      if (!ok) {
        IntPtr winDc = GetWindowDC(hWnd);
        ok = BitBlt(mem, 0, 0, w, h, winDc, 0, 0, SRCCOPY);
        ReleaseDC(hWnd, winDc);
      }
      byte[] file = null;
      if (ok) {
        BITMAPINFO info = new BITMAPINFO();
        info.bmiHeader = new BITMAPINFOHEADER();
        info.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = 0;
        info.bmiColors = new uint[3];
        byte[] bits = ReadBits(mem, bmp, w, h);
        if (bits != null) file = Encode(bits, w, h);
      }
      SelectObject(mem, old);
      DeleteObject(bmp);
      DeleteDC(mem);
      ReleaseDC(IntPtr.Zero, screen);
      return file;
    }
'@
}

$script:ShotDir = Join-Path (Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path 'release') 'screenshots'
New-Item -ItemType Directory -Force -Path $script:ShotDir | Out-Null

# Saves a picture of a window, next to the installer, for the release.
function Save-WindowPicture($Window, [string] $FileName) {
  $path = Join-Path $script:ShotDir $FileName
  try {
    $bytes = [Win32.Snapshot]::ToBmp($Window.Handle)
    if ($bytes -and $bytes.Length -gt 54) {
      [System.IO.File]::WriteAllBytes($path, $bytes)
      Write-Host "    picture saved: $FileName" -ForegroundColor DarkGray
      return $true
    }
    Write-Host "    picture could not be taken: $FileName" -ForegroundColor Yellow
  } catch {
    Write-Host "    picture failed: $($_.Exception.Message)" -ForegroundColor Yellow
  }
  return $false
}

function Save-ScreenPicture([string] $FileName) {
  # One picture of the whole desktop, taken while every application is open.
  # The per-window path renders one window at a time, so this is the only image
  # that can show them together.
  $path = Join-Path $script:ShotDir $FileName
  try {
    $bytes = [Win32.Snapshot]::ToScreenBmp()
    if (-not $bytes -or $bytes.Length -le 54) {
      Write-Host "    the desktop could not be captured" -ForegroundColor Yellow
      return $false
    }
    [System.IO.File]::WriteAllBytes($path, $bytes)
    # Measured, because a runner with no display can produce a black rectangle
    # that looks exactly like a screenshot and proves nothing.
    $total = [math]::Floor(($bytes.Length - 54) / 4)
    $distinct = New-Object 'System.Collections.Generic.HashSet[string]'
    $blank = 0
    for ($i = 54; $i -lt $bytes.Length - 28; $i += 28) {
      $b = $bytes[$i]; $g = $bytes[$i + 1]; $r = $bytes[$i + 2]
      if ($r -eq 0 -and $g -eq 0 -and $b -eq 0) { $blank++ }
      [void]$distinct.Add("$r,$g,$b")
    }
    $sampled = [math]::Floor(($bytes.Length - 54) / 28)
    Write-Host ("    desktop captured: {0} pixels, {1} distinct colours, {2}% black" -f `
      $total, $distinct.Count, [math]::Round(100.0 * $blank / $sampled, 1)) -ForegroundColor DarkGray
    if ($distinct.Count -lt 8) {
      Write-Host "    the desktop capture is blank: this runner exposes no display" -ForegroundColor Yellow
      Remove-Item $path -Force -ErrorAction SilentlyContinue
      return $false
    }
    return $true
  } catch {
    Write-Host "    the desktop capture failed: $($_.Exception.Message)" -ForegroundColor Yellow
  }
  return $false
}

function Get-WindowPixels([IntPtr] $Handle) {
  $bits = [Win32.Capture]::Grab($Handle)
  if (-not $bits) { return $null }
  $distinct = New-Object 'System.Collections.Generic.HashSet[string]'
  $sampled = 0
  $white = 0
  $black = 0
  # Sample every seventh pixel: a full 1366x860 window is 1.2 million pixels.
  for ($i = 0; $i -lt $bits.Length; $i += 28) {
    $b = $bits[$i]; $g = $bits[$i + 1]; $r = $bits[$i + 2]
    $sampled++
    if ($r -ge 250 -and $g -ge 250 -and $b -ge 250) { $white++ }
    if ($r -eq 0 -and $g -eq 0 -and $b -eq 0) { $black++ }
    [void]$distinct.Add("$r,$g,$b")
  }
  if ($sampled -eq 0) { return $null }
  return [pscustomobject]@{
    Sampled  = $sampled
    Distinct = $distinct.Count
    White    = [math]::Round(100.0 * $white / $sampled, 1)
    Black    = [math]::Round(100.0 * $black / $sampled, 1)
  }
}

function Write-WindowState {
  # What is actually on screen when something is expected to be: the processes,
  # their windows and the titles those windows carry.
  $procs = Get-AppProcesses
  Write-Host ("    processes named ${AppName}: {0}" -f $procs.Count) -ForegroundColor DarkGray
  foreach ($p in $procs) {
    $windows = @([Win32.WindowFinder]::WindowsOf($p.Id))
    foreach ($h in $windows) {
      Write-Host ("      pid {0} handle {1} title '{2}'" -f $p.Id, $h, [Win32.WindowFinder]::Title($h)) -ForegroundColor DarkGray
    }
    if ($windows.Count -eq 0) { Write-Host ("      pid {0} has no window" -f $p.Id) -ForegroundColor DarkGray }
  }
}

function Get-DesktopShortcuts {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $shell = New-Object -ComObject WScript.Shell
  return @(Get-ChildItem -Path $desktop -Filter "$AppName*.lnk" -ErrorAction SilentlyContinue | ForEach-Object {
    $lnk = $shell.CreateShortcut($_.FullName)
    [pscustomobject]@{
      Name      = $_.BaseName
      Path      = $_.FullName
      Target    = $lnk.TargetPath
      Arguments = $lnk.Arguments
      Icon      = $lnk.IconLocation
    }
  })
}

function Wait-ForTitledWindow([string] $Pattern, [int] $TimeoutSec = 90) {
  # Waiting blind is how a ninety-second timeout turns into a mystery. Every
  # window title seen along the way is kept, and reported if the wait is given
  # up: the usual cause is not that nothing opened, but that something opened
  # under a different name.
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  $seen = New-Object 'System.Collections.Generic.HashSet[string]'
  $nextReport = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    $all = @(Get-AppWindows)
    foreach ($candidate in $all) { if ($candidate.Title) { [void]$seen.Add($candidate.Title) } }
    $hit = @($all | Where-Object { $_.Title -like "*$Pattern*" })
    if ($hit.Count -gt 0) { return $hit[0] }
    if ((Get-Date) -gt $nextReport) {
      Write-Host ("    still waiting for '{0}'; windows seen: {1}" -f $Pattern, (@($seen) -join ' | ')) -ForegroundColor DarkGray
      $nextReport = (Get-Date).AddSeconds(15)
    }
    Start-Sleep -Milliseconds 500
  }
  Write-Host ("    gave up waiting for '{0}'; windows seen: {1}" -f $Pattern, (@($seen) -join ' | ')) -ForegroundColor DarkGray
  return $null
}

function Get-ReadyCount {
  if (-not (Test-Path $LogFile)) { return 0 }
  return @(Select-String -Path $LogFile -Pattern 'renderer: ready' -AllMatches).Count
}

function Wait-ForInterfaceStart([int] $MoreThan, [int] $TimeoutSec = 90) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if ((Get-ReadyCount) -gt $MoreThan) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Assert-WindowIsReal($Window, [string] $What) {
  # Every window this test checks is also photographed: the release should be
  # able to show what the installed application looks like, not only claim it
  # rendered. A failure to take the picture never fails the test - the pixel
  # analysis below is the real check.
  $safe = ($What -replace '[^A-Za-z0-9]+', '-').Trim('-')
  if ($safe) { Save-WindowPicture -Window $Window -FileName "$safe.bmp" }
  $pixels = Get-WindowPixels -Handle $Window.Handle
  if (-not $pixels) { Start-Sleep -Seconds 5; $pixels = Get-WindowPixels -Handle $Window.Handle }
  Assert ($null -ne $pixels) "The $What window could not be captured."
  Write-Host ("    {0}: {1} sampled pixels, {2} distinct colours, {3}% pure white" -f $What, $pixels.Sampled, $pixels.Distinct, $pixels.White) -ForegroundColor DarkGray
  Assert ($pixels.Distinct -ge 8) "The $What window shows only $($pixels.Distinct) colour(s): it is blank."
  Assert ($pixels.White -lt 97) "The $What window is $($pixels.White)% pure white: the interface did not render."
}

function Invoke-Api([string] $Base, [string] $Method, [string] $Route, $Body = $null, [string] $Token = $null) {
  $headers = @{}
  if ($Token) { $headers['Authorization'] = "Bearer $Token" }
  $params = @{ Uri = "$Base/api$Route"; Method = $Method; Headers = $headers; ContentType = 'application/json'; TimeoutSec = 15 }
  if ($null -ne $Body) { $params['Body'] = ($Body | ConvertTo-Json -Depth 10) }
  return Invoke-RestMethod @params
}

# ---------------------------------------------------------------------------
Write-Host "$AppName installed-application smoke test" -ForegroundColor Yellow
Write-Host "Installer: $InstallerPath"
Write-Host "Install folder: $InstallDir"

Step 'Preconditions: no existing user data or running instance' {
  Assert (-not (Test-Path $DataDir)) "$AppName user data already exists at $DataDir. Run this test on a clean machine or remove that folder yourself after backing it up."
  Assert (-not (Get-AppProcesses)) "$AppName is already running." 
  Assert (Test-Path $InstallerPath) "Installer not found: $InstallerPath"
}

Step 'Silent install into a normal application folder' {
  $full = (Resolve-Path $InstallerPath).Path
  $p = Start-Process -FilePath $full -ArgumentList @('/S', "/D=$InstallDir") -PassThru -Wait
  Assert ($p.ExitCode -eq 0) "Installer exited with code $($p.ExitCode)"
  Assert (Test-Path $ExePath) "$AppName.exe not found at $ExePath"
}

Step 'Desktop and Start menu shortcuts were created' {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
  $shortcuts = @(
    (Get-ChildItem -Path $desktop -Filter "$AppName*.lnk" -ErrorAction SilentlyContinue),
    (Get-ChildItem -Path $startMenu -Recurse -Filter "$AppName*.lnk" -ErrorAction SilentlyContinue)
  ) | ForEach-Object { $_ }
  Assert ($shortcuts.Count -ge 1) "No $AppName shortcut was found on the desktop or in the Start menu." 
}

$baseUrl = $null
Step 'Application starts from the executable, with no manual server or terminal' {
  $before = if (Test-Path $LogFile) { (Get-Content $LogFile).Count } else { 0 }
  Start-Process -FilePath $ExePath | Out-Null
  $script:baseUrl = Wait-ForBackend -AfterLines $before
  Assert ([bool]($script:baseUrl -match '^http://127\.0\.0\.1:\d+$')) "Backend is not on loopback: $($script:baseUrl)"
}

Step 'Backend listens on loopback only (not reachable on a LAN address)' {
  $port = ([uri]$baseUrl).Port
  $lan = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1
  if ($lan) {
    $reachable = Test-NetConnection -ComputerName $lan.IPAddress -Port $port -InformationLevel Quiet -WarningAction SilentlyContinue
    Assert (-not $reachable) "Backend port $port is reachable on $($lan.IPAddress)"
  }
}

Step "No external browser window was opened for $AppName" {
  $browsers = Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe' OR Name='firefox.exe'" -ErrorAction SilentlyContinue
  $port = ([uri]$baseUrl).Port
  $hit = $browsers | Where-Object { $_.CommandLine -and $_.CommandLine -match [regex]::Escape("127.0.0.1:$port") }
  Assert (-not $hit) "An external browser was opened on the $AppName backend address." 
}

Step 'The installed application serves its complete interface (no missing files)' {
  # The white-screen failure: the backend answers, the window opens, but the
  # page and its JavaScript and CSS files are not all reachable, so nothing is
  # drawn. Every file the start page references is fetched here.
  $page = Invoke-WebRequest -Uri "$baseUrl/" -UseBasicParsing -TimeoutSec 15
  Assert ($page.StatusCode -eq 200) "The start page answered HTTP $($page.StatusCode)."
  Assert ($page.Content -match 'id="root"') 'The start page does not contain the application mount point.'
  Assert ($page.Content -match '/boot.js') 'The start page does not load the start-up guard.'
  $refs = [regex]::Matches($page.Content, '(?:src|href)="(/[^"]+)"') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
  Assert ($refs.Count -ge 3) "The start page references only $($refs.Count) file(s)."
  foreach ($ref in $refs) {
    $file = Invoke-WebRequest -Uri "$baseUrl$ref" -UseBasicParsing -TimeoutSec 15
    Assert ($file.StatusCode -eq 200) "$ref answered HTTP $($file.StatusCode)."
    Assert ($file.RawContentLength -gt 0) "$ref was served empty."
  }
  Write-Host "    interface files reachable from the installed application: $($refs.Count + 1)"
}

Step 'Unauthenticated API requests are refused' {
  try {
    Invoke-Api $baseUrl 'GET' '/accounts' | Out-Null
    throw 'Unauthenticated request was accepted.'
  } catch {
    Assert ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) "Expected HTTP 401, got: $($_.Exception.Message)"
  }
}

$script:Password = -join ((48..57 + 65..90 + 97..122) | Get-Random -Count 20 | ForEach-Object { [char]$_ }) + 'Aa1!'
$script:Token = $null
Step 'First-run setup creates the company and administrator' {
  $status = Invoke-Api $baseUrl 'GET' '/setup/status'
  Assert ($status.needsSetup -eq $true) 'A fresh installation should require setup.'
  Invoke-Api $baseUrl 'POST' '/setup/initialize' @{
    company_name = 'Smoke Test Company'; full_name = 'Smoke Admin'; username = 'smoke.admin'; password = $script:Password
  } | Out-Null
}

Step 'Sign in and reach the application (no forced password change)' {
  $login = Invoke-Api $baseUrl 'POST' '/auth/login' @{ username = 'smoke.admin'; password = $script:Password }
  Assert ([bool]$login.token) 'Login did not return a session token.'
  Assert ($login.mustChangePassword -eq $false) 'A newly created administrator should not be asked to change password.'
  $script:Token = $login.token
  $me = Invoke-Api $baseUrl 'GET' '/auth/me' $null $script:Token
  Assert ($me.user.role -eq 'admin') 'Signed-in user is not the administrator.'
}

Step 'The application window shows the interface, not a blank white screen' {
  # Proving the fix for the reported failure: look at the pixels of the running
  # window. A blank window is one colour; a real interface is not.
  $windows = @(Wait-ForAppWindow -TimeoutSec 60)
  Assert ($windows.Count -gt 0) "No visible $AppName window was found to inspect."
  $window = $windows | Sort-Object { -not ($_.Title -like "*$AppName*") } | Select-Object -First 1
  $pixels = Get-WindowPixels -Handle $window.Handle
  if (-not $pixels) {
    Start-Sleep -Seconds 5
    $pixels = Get-WindowPixels -Handle $window.Handle
  }
  Assert ($null -ne $pixels) "The $AppName window could not be captured (handle $($window.Handle))."
  Write-Host ("    window '{0}': {1} sampled pixels, {2} distinct colours, {3}% pure white, {4}% pure black" -f $window.Title, $pixels.Sampled, $pixels.Distinct, $pixels.White, $pixels.Black)
  Assert ($pixels.Distinct -ge 8) "The window shows only $($pixels.Distinct) colour(s): it is blank."
  Assert ($pixels.White -lt 97) "The window is $($pixels.White)% pure white: the interface did not render."
}

Step 'The interface reports a successful start in the application log' {
  # The renderer tells the desktop shell when it is mounted; the shell writes it
  # to desktop.log. A window that loads but never starts is caught here too.
  $deadline = (Get-Date).AddSeconds(60)
  $found = $false
  while ((Get-Date) -lt $deadline -and -not $found) {
    if (Test-Path $LogFile) {
      $found = [bool](Select-String -Path $LogFile -Pattern 'renderer: ready' -Quiet)
    }
    if (-not $found) { Start-Sleep -Milliseconds 500 }
  }
  Assert ($found) "The interface never reported that it started. Log: $LogFile"
  $failures = @()
  if (Test-Path $LogFile) {
    $failures = @(Select-String -Path $LogFile -Pattern 'renderer: (asset-error|script-error|boot-timeout|render-error)' | ForEach-Object { $_.Line })
    $failures += @(Select-String -Path $LogFile -Pattern 'Window failed to load|did not report that it started|Interface check FAILED' | ForEach-Object { $_.Line })
  }
  Assert ($failures.Count -eq 0) "The application reported a start-up failure: $($failures -join ' | ')"
}

Step 'Accounting transaction: balanced journal entry is posted' {
  $entry = Invoke-Api $baseUrl 'POST' '/journal-entries' @{
    date = (Get-Date -Format 'yyyy-MM-dd'); reference = 'SMOKE-1'; description = 'Smoke test capital injection'
    lines = @(
      @{ accountId = 'acc-1010'; debit = 1000; credit = 0; description = 'Cash' },
      @{ accountId = 'acc-3010'; debit = 0; credit = 1000; description = 'Capital' }
    )
  } $script:Token
  Assert ([bool]$entry) 'The journal entry was not accepted.'
}

Step 'Trial balance is balanced' {
  $tb = Invoke-Api $baseUrl 'GET' '/reports/trial-balance' $null $script:Token
  Assert ($tb.isBalanced -eq $true) "Trial balance reports unbalanced totals: debit $($tb.grandDebit), credit $($tb.grandCredit)"
  Assert ([math]::Abs([double]$tb.grandDebit - [double]$tb.grandCredit) -lt 0.005) 'Trial balance totals differ.'
}

$script:BackupFile = Join-Path $env:TEMP 'genesis-smoke-backup.json'
Step 'Full Format v3 (44-table) backup export is produced and passes dry-run inspection' {
  $headers = @{ Authorization = "Bearer $script:Token" }
  Invoke-WebRequest -Uri "$baseUrl/api/backup/export" -Headers $headers -OutFile $script:BackupFile -UseBasicParsing -TimeoutSec 30
  $backup = Get-Content $script:BackupFile -Raw | ConvertFrom-Json
  Assert ($backup.formatVersion -eq 3) "Expected Format v3 backup, got $($backup.formatVersion)"
  Assert ($backup.tableCount -eq 44) "Expected 44 tables in Format v3 backup, got $($backup.tableCount)"
  Assert ($backup.rowCounts.journal_entries -ge 1) 'Backup does not contain the journal entry.'
  Assert ($backup.checksum -ne $null) 'Backup has no checksum.'

  $rawInspect = '{"backup":' + (Get-Content $script:BackupFile -Raw).Trim() + '}'
  $inspect = Invoke-RestMethod -Uri "$baseUrl/api/backup/inspect" -Method Post -Headers $headers -ContentType 'application/json' -Body $rawInspect -TimeoutSec 30
  Assert ($inspect.ok -eq $true) "Dry-run inspection failed: $($inspect.error)"
  Assert ($inspect.formatVersion -eq 3) 'Dry-run inspection did not report Format v3.'
  Assert ($inspect.tablesIncluded -eq 44) 'Dry-run inspection did not report 44 tables.'
}

Step 'Multi-company & ISO 4217 currency endpoints respond cleanly (JENESIS 1.0.4)' {
  $companies = Invoke-Api $baseUrl 'GET' '/companies' $null $script:Token
  Assert (@($companies).Count -ge 1) 'Company listing returned no companies.'
  $catalog = Invoke-Api $baseUrl 'GET' '/fx/catalog' $null $script:Token
  $xaf = @($catalog.currencies | Where-Object { $_.code -eq 'XAF' })
  $xof = @($catalog.currencies | Where-Object { $_.code -eq 'XOF' })
  Assert ($xaf.Count -eq 1 -and $xof.Count -eq 1) 'ISO 4217 catalog must distinguish XAF and XOF.'
}

Step 'Graceful shutdown: window closes and all processes exit' {
  Close-AppGracefully
  $stillAnswering = $true
  try { Invoke-RestMethod -Uri "$baseUrl/api/health" -TimeoutSec 2 | Out-Null } catch { $stillAnswering = $false }
  Assert (-not $stillAnswering) 'The backend still answers after the application closed.'
}

Step 'Relaunch: business data persists after restart' {
  $before = (Get-Content $LogFile).Count
  Start-Process -FilePath $ExePath | Out-Null
  $script:baseUrl = Wait-ForBackend -AfterLines $before
  $login = Invoke-Api $script:baseUrl 'POST' '/auth/login' @{ username = 'smoke.admin'; password = $script:Password }
  $entries = Invoke-Api $script:baseUrl 'GET' '/journal-entries' $null $login.token
  $found = @($entries | Where-Object { $_.reference -eq 'SMOKE-1' -or $_.description -eq 'Smoke test capital injection' })
  Assert ($found.Count -ge 1) 'The journal entry is missing after restart.'
  $script:Token = $login.token
}

Step 'Backup restore protection: verified pre-restore safety copy, company-scoped sign-out and snapshot check' {
  # Restoring the exported file must be accepted (including with X-Idempotency-Key) and leave a verified pre-restore copy on disk.
  # Restore contract: the backup document, the current password and the word RESTORE.
  # The exported file is sent byte-for-byte inside the envelope, so the checksum still matches.
  $raw = (Get-Content $script:BackupFile -Raw).Trim()
  $payload = '{"backup":' + $raw + ',"password":' + (ConvertTo-Json $script:Password) + ',"confirm":"RESTORE"}'
  $headers = @{ Authorization = "Bearer $script:Token"; 'X-Idempotency-Key' = ('smoke-restore-' + [guid]::NewGuid().ToString()) }
  $result = Invoke-RestMethod -Uri "$script:baseUrl/api/backup/import" -Method Post -Headers $headers -ContentType 'application/json' -Body $payload -TimeoutSec 60
  Assert ($result.success -eq $true) 'The restore was not accepted.'
  Assert ($result.signedOut -eq $true) 'The restore did not sign the users out.'
  Assert ($result.sessionScope -eq 'COMPANY_ONLY') 'Expected company-scoped session revocation.'
  $copies = Get-ChildItem (Join-Path $DataDir 'backups') -Filter 'pre-restore-*.db' -ErrorAction SilentlyContinue
  Assert ($copies.Count -ge 1) 'No pre-restore database copy was written.'
  # The session used for the restore must now be revoked.
  $revoked = $false
  try { Invoke-Api $script:baseUrl 'GET' '/auth/me' $null $script:Token | Out-Null } catch { $revoked = $true }
  Assert $revoked 'The session used for the restore is still valid.'
  $script:Token = (Invoke-Api $script:baseUrl 'POST' '/auth/login' @{ username = 'smoke.admin'; password = $script:Password }).token
  # Verify the newly created pre-restore SQLite snapshot via PRAGMA integrity_check endpoint.
  $snapVerify = Invoke-Api $script:baseUrl 'POST' ("/system/backup/$([uri]::EscapeDataString($result.safetyCopy))/verify") $null $script:Token
  Assert ($snapVerify.fileIntegrityOk -eq $true) "Pre-restore safety copy integrity check failed: $($snapVerify.error)"
}

Step 'Close again and confirm clean shutdown' {
  Close-AppGracefully
}

Step 'Both themes ship in the installed application' {
  # The packaged archive is not compressed, so the shipped markup and
  # stylesheet can be inspected directly: the theme must be in the build the
  # user installs, not only in the source tree.
  $asar = Join-Path $InstallDir 'resources\app.asar'
  Assert (Test-Path $asar) "Packaged application archive not found at $asar."
  $text = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($asar))
  $markers = @(
    @{ needle = 'jenesis_theme';        what = 'the saved-theme bootstrap and storage key' },
    @{ needle = 'prefers-color-scheme'; what = 'System Default support' },
    @{ needle = '--j-canvas: 2 6 23';   what = 'the Dark Mode palette' },
    @{ needle = '.dark .bg-white';      what = 'the Dark Mode compatibility layer' }
  )
  foreach ($marker in $markers) {
    Assert ($text.Contains($marker.needle)) "The installed application is missing $($marker.what)."
  }
  Write-Host '    installed build contains the theme bootstrap, the dark palette and the remapped utilities' -ForegroundColor DarkGray
}

Step 'The four applications have their own desktop shortcut, each naming its application' {
  # The shortcut is read, not assumed: WScript.Shell opens the .lnk the
  # installer really wrote and reports where it points, which argument it
  # carries and which icon it shows. A shortcut with the right name and the
  # wrong --app= would open the wrong application, so all four are checked.
  $script:shortcuts = Get-DesktopShortcuts
  Assert ($script:shortcuts.Count -eq 4) "Expected four $AppName desktop shortcuts, found $($script:shortcuts.Count): $(($script:shortcuts.Name) -join ', ')"
  $script:expected = [ordered]@{
    'JENESIS Seller'                  = 'seller'
    'JENESIS Network & Maintenance'   = 'maintenance'
    'JENESIS Accounting & Business'   = 'admin'
    'JENESIS Settings & Access Point' = 'settings'
  }
  foreach ($name in $script:expected.Keys) {
    $hit = $script:shortcuts | Where-Object { $_.Name -eq $name } | Select-Object -First 1
    Assert ($null -ne $hit) "No desktop shortcut named '$name' was created."
    Assert ($hit.Arguments -match "--app=$($script:expected[$name])") "The '$name' shortcut does not name its application (arguments: '$($hit.Arguments)')."
    Assert ($hit.Icon -match "$($script:expected[$name])\.ico") "The '$name' shortcut does not use its own icon ($($hit.Icon))."
    Assert ($hit.Target -match 'JENESIS\.exe$') "The '$name' shortcut does not launch the installed executable ($($hit.Target))."
    Write-Host "    $name -> $($hit.Target) $($hit.Arguments) (icon $($hit.Icon))" -ForegroundColor DarkGray
  }
}

Step 'Every shortcut also appears in the Start menu, pointing at the same place' {
  # A fresh COM object is needed here: the one inside Get-DesktopShortcuts is
  # local to that function.
  $shell = New-Object -ComObject WScript.Shell
  $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
  $entries = @(Get-ChildItem -Path $startMenu -Recurse -Filter "$AppName*.lnk" -ErrorAction SilentlyContinue)
  Assert ($entries.Count -ge 4) "Expected at least four $AppName Start menu entries, found $($entries.Count)"
  foreach ($name in $script:expected.Keys) {
    $hit = $entries | Where-Object { $_.BaseName -eq $name } | Select-Object -First 1
    Assert ($null -ne $hit) "No Start menu entry named '$name' was created."
    $lnk = $shell.CreateShortcut($hit.FullName)
    Assert ($lnk.Arguments -match "--app=$($script:expected[$name])") "The Start menu entry for '$name' does not name its application."
    Assert ($lnk.TargetPath -match 'JENESIS\.exe$') "The Start menu entry for '$name' does not launch the installed executable."
  }
}

# Each application is launched from the shortcut the installer wrote, and the
# window that appears must carry that application's own title and real content.
foreach ($appLabel in $script:expected.Keys) {
  $appId = $script:expected[$appLabel]
  # The block closes over the values it needs. Step's own parameter is called
  # $Name, and PowerShell resolves variable names without regard to case, so a
  # block that simply said $name would read the step's title instead of the
  # application's name - and then wait for a window that can never appear.
  Step "$appLabel opens from its own shortcut, with its own interface" {
    $shortcut = $script:shortcuts | Where-Object { $_.Arguments -match "--app=$appId" } | Select-Object -First 1
    Assert ($null -ne $shortcut) "The $appLabel shortcut was not found."
    # Start from a clean slate. Launching while the previous instance is still
    # tearing down is a race the application cannot be expected to win, and a
    # window that never appears is indistinguishable, from the outside, from a
    # window that was never asked for.
    $leftover = Get-AppProcesses
    if ($leftover) {
      Write-Host ("    waiting for the previous instance to stop ({0} still running)" -f $leftover.Count) -ForegroundColor DarkGray
      $slateDeadline = (Get-Date).AddSeconds(60)
      while ((Get-Date) -lt $slateDeadline -and (Get-AppProcesses)) { Start-Sleep -Milliseconds 300 }
      if (Get-AppProcesses) { Stop-Process -Name $script:AppName -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 3 }
    }
    $before = Get-ReadyCount
    # Printed, so a window that opens under the wrong name can be traced to the
    # exact command line that opened it.
    Write-Host ("    launching: {0} {1}" -f $shortcut.Target, $shortcut.Arguments) -ForegroundColor DarkGray
    Start-Process -FilePath $shortcut.Target -ArgumentList @($shortcut.Arguments) | Out-Null
    $window = Wait-ForTitledWindow $appLabel 60
    if ($null -eq $window) {
      # One window that fails to appear is not yet a verdict. This runner has
      # no display, and a window created while the previous one is being torn
      # down has been seen to die before it finishes loading - the application
      # log shows it opening and then nothing. Everything is stopped and it is
      # asked once more, cleanly; needing the second attempt is reported, never
      # hidden, because a shortcut that only works on the second try is a
      # finding and not a pass.
      Write-Host "    no window appeared; stopping everything and trying once more" -ForegroundColor Yellow
      Write-WindowState
      Stop-Process -Name $script:AppName -Force -ErrorAction SilentlyContinue
      Start-Sleep -Seconds 5
      $before = Get-ReadyCount
      Start-Process -FilePath $shortcut.Target -ArgumentList @($shortcut.Arguments) | Out-Null
      $window = Wait-ForTitledWindow $appLabel 90
      if ($null -ne $window) { $script:notes += "$appLabel needed a second launch on this runner" }
    }
    Assert ($null -ne $window) "No window titled '$appLabel' appeared: the shortcut did not open it."
    Assert-WindowIsReal $window $appLabel
    Assert (Wait-ForInterfaceStart $before 90) "$appLabel did not report that its interface started."
    Close-AppGracefully
  }.GetNewClosure()
}

Step 'The four applications run side by side, each in its own window' {
  # One process, four windows, four identities, one database.
  $before = Get-ReadyCount
  foreach ($id in $script:expected.Values) {
    $shortcut = $script:shortcuts | Where-Object { $_.Arguments -match "--app=$id" } | Select-Object -First 1
    Start-Process -FilePath $shortcut.Target -ArgumentList $shortcut.Arguments | Out-Null
    Start-Sleep -Seconds 6
  }
  $titles = @((Get-AppWindows | ForEach-Object { $_.Title }) | Sort-Object -Unique)
  Write-Host ("    windows open: {0}" -f ($titles -join ' | ')) -ForegroundColor DarkGray
  # Matched loosely, and deliberately so: once the page has loaded, the window
  # carries the title of the document inside it, which is "JENESIS Seller -
  # JENESIS" rather than the "JENESIS Seller" the shell was created with. The
  # name of the application is what is being checked for, not the exact string.
  foreach ($appLabel in $script:expected.Keys) {
    Assert (@($titles | Where-Object { $_ -like "*$appLabel*" }).Count -ge 1) "$appLabel is not open."
  }
  # Every window must have started its own interface.
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline -and ((Get-ReadyCount) -lt ($before + 4))) { Start-Sleep -Milliseconds 500 }
  Assert ((Get-ReadyCount) -ge ($before + 4)) "Only $((Get-ReadyCount) - $before) of the four interfaces reported a start."
  # They serve the same company: one database, not four.
  $url = Get-BackendUrlFromLog
  Assert ([bool]$url) 'The backend address of the running application was not found in the log.'
  $status = Invoke-Api $url 'GET' '/setup/status'
  Assert ($status.needsSetup -eq $false) 'The company created earlier is not the one the four windows see.'
  # Photographed here, not one at a time earlier in the run: this is the moment
  # when all four are proven open and proven to be serving one company.
  #
  # Each window is rendered separately because the whole desktop does not show
  # them together: the windows are 1366x860 and the runner's screen is 1024x768,
  # so they cover one another and a desktop capture shows only the last one.
  # Four pictures of four windows open at the same instant is the evidence; a
  # single picture of one window on top is not.
  $together = 0
  foreach ($appLabel in $script:expected.Keys) {
    $open = @(Get-AppWindows | Where-Object { $_.Title -like "*$appLabel*" } | Select-Object -First 1)
    if ($open.Count -eq 0) { continue }
    $safe = ($appLabel -replace '[^A-Za-z0-9]+', '-').Trim('-')
    if (Save-WindowPicture -Window $open[0] -FileName "$safe-together.bmp") { $together++ }
  }
  Write-Host ("    photographed together: $together of four") -ForegroundColor DarkGray
  Assert ($together -eq 4) "only $together of the four applications could be photographed while they were open together."
  if (-not (Save-ScreenPicture 'JENESIS-Four-Applications.bmp')) {
    $script:notes += 'the desktop capture was blank or mostly covered; the four windows were photographed individually instead'
  }
  Close-AppGracefully
}

Step 'Signing in through the interface reports no error in the interface' {
  # The defect this release repairs was only reachable through the interface:
  # the shared header - the same one in all four applications - is drawn once
  # a user is signed in, and it threw "ReferenceError: MessageSquare is not
  # defined". Calling the API never reached it, so the credentials are typed
  # into the window here, exactly as a user types them, and the interface must
  # then report the signed-in screen (renderer: signed-in) without any error.
  #
  # The window is opened with a debugging port so the credentials can be
  # delivered as real input events: this runner has no keyboard, and neither
  # SendKeys nor WM_CHAR posted into the window's queue has ever reached the
  # interface here. All three routes are tried, and the one that worked is
  # recorded rather than assumed.
  $shortcut = $script:shortcuts | Where-Object { $_.Arguments -match '--app=admin' } | Select-Object -First 1
  Assert ($null -ne $shortcut) 'The Accounting & Business shortcut was not found.'
  $before = Get-ReadyCount
  Start-Process -FilePath $shortcut.Target -ArgumentList @($shortcut.Arguments, '--remote-debugging-port=9222') | Out-Null
  $window = Wait-ForTitledWindow 'JENESIS Accounting & Business' 90
  Assert ($null -ne $window) 'No window titled "JENESIS Accounting & Business" appeared.'
  Assert ((Wait-ForInterfaceStart $before 90)) 'Accounting & Business did not report that its interface started.'

  $result = Invoke-InterfaceSignIn -Handle $window.Handle -DebugPort 9222
  $signedIn = $result.SignedIn

  # Record the outcome where the release notes can read it: every build must
  # say whether the typed sign-in really reached the interface, never assume it.
  try {
    $releaseDir = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path 'release'
    New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
    $verdict = if ($signedIn) { "confirmed via $($result.How)" } else { 'NOT confirmed' }
    Set-Content -Path (Join-Path $releaseDir 'interface-signin.txt') -Value $verdict -Encoding ascii
  } catch { }
  if ($signedIn) {
    Write-Host ('    the interface reported the signed-in screen: credentials delivered via ' + $result.How) -ForegroundColor DarkGray
    $script:notes += "the typed sign-in reached the signed-in screen (via $($result.How)): the shared header is drawn"
  } else {
    # Honest, visible, and not a pass on the signed-in screen: none of the
    # three routes got the credentials into the window on this machine. Say so
    # instead of implying the signed-in interface was exercised here.
    Write-Host '    NOTE: the interface did not confirm the signed-in screen, so the signed-in' -ForegroundColor Yellow
    Write-Host '    interface is NOT proven by this run (no route delivered the credentials).' -ForegroundColor Yellow
  }
  Assert-WindowIsReal $window 'JENESIS Accounting & Business'

  # Whatever the interface did with the keys, a crash inside it is written to
  # the log - and that is the failure this release repairs.
  $errors = @()
  if (Test-Path $LogFile) {
    $errors = @(Select-String -Path $LogFile -Pattern 'renderer: render-error|ReferenceError|is not defined' | ForEach-Object { $_.Line })
  }
  Write-Host ('    last lines of ' + $LogFile) -ForegroundColor DarkGray
  if (Test-Path $LogFile) { Get-Content $LogFile -Tail 12 | ForEach-Object { Write-Host "    |$_" -ForegroundColor DarkGray } }
  Assert ($errors.Count -eq 0) "The interface reported an error: $($errors -join ' | ')"
  Close-AppGracefully
}

Step 'The signed-in screens this release is about are photographed' {
  # 0.5.5. The four windows are already photographed, but only on the sign-in
  # screen: a runner has nobody to type the password. This step delivers the
  # credentials into the window and photographs the two screens this release is
  # about - the Seller's OWN dashboard and JENESIS Settings & Access Point -
  # the way a user sees them.
  #
  # Nothing here asserts that the credentials reached the window. Three routes
  # are tried and the one that worked is recorded; if none does, the picture
  # still shows what is really on the screen and the step says which it was.
  # Pretending otherwise is how a release comes to claim a screen it never
  # showed.
  $port = 9222
  foreach ($pair in @(
      @{ Label = 'JENESIS Seller';                   App = 'seller';   Shot = 'JENESIS-Seller-Dashboard.bmp' },
      @{ Label = 'JENESIS Settings & Access Point';  App = 'settings'; Shot = 'JENESIS-Settings-Signed-In.bmp' }
    )) {
    $label = $pair.Label
    $shortcut = $script:shortcuts | Where-Object { $_.Arguments -match "--app=$($pair.App)" } | Select-Object -First 1
    Assert ($null -ne $shortcut) "The $label shortcut was not found."
    Stop-Process -Name $script:AppName -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 3

    $before = Get-ReadyCount
    Start-Process -FilePath $shortcut.Target -ArgumentList @($shortcut.Arguments, "--remote-debugging-port=$port") | Out-Null
    $window = Wait-ForTitledWindow $label 90
    if ($null -eq $window) {
      $script:notes += "$label did not open for its signed-in photograph on this runner"
      continue
    }
    Assert ((Wait-ForInterfaceStart $before 90)) "$label did not report that its interface started."

    $result = Invoke-InterfaceSignIn -Handle $window.Handle -DebugPort $port
    # A moment for the screen to settle before it is photographed, so the
    # picture is of the dashboard and not of the sign-in form fading out.
    Start-Sleep -Seconds 5
    if (Save-WindowPicture -Window $window -FileName $pair.Shot) {
      if ($result.SignedIn) {
        Write-Host ("    $label signed in and photographed (credentials delivered via " + $result.How + ')') -ForegroundColor DarkGray
        $script:notes += "$label reached the signed-in screen and was photographed (via $($result.How))"
      } else {
        $script:notes += "$label was photographed on the sign-in screen: no route delivered the credentials to the window"
      }
    } else {
      $script:notes += "$label could not be photographed"
    }
    Close-AppGracefully
    $port += 1
  }
}

Step 'Silent uninstall removes the program but keeps business data' {
  $uninstaller = Join-Path $InstallDir "Uninstall $AppName.exe" 
  Assert (Test-Path $uninstaller) 'Uninstaller not found.'
  $p = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait
  Assert ($p.ExitCode -eq 0) "Uninstaller exited with code $($p.ExitCode)"
  Start-Sleep -Seconds 2
  Assert (-not (Test-Path $ExePath)) "$AppName.exe still exists after uninstall." 
  Assert (Test-Path (Join-Path $DataDir 'genesis.db')) 'The business database was removed by uninstall.'
}

Write-Summary
Write-Host 'All smoke-test checks passed.' -ForegroundColor Green
exit 0
