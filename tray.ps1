# MS Remote system tray (Windows) — hidden PowerShell tray icon
# Menu: Open Mixer / Start-Stop Server / Setting / Shutdown Server
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$base = 'http://127.0.0.1:8800'
$script:running = $false

$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Text = 'MS Remote'
$icon.Icon = [System.Drawing.SystemIcons]::Application
$icon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$mOpen = $menu.Items.Add('Open Mixer', $null, {})
$mStop = $menu.Items.Add('Stop Server', $null, {})
$mStart = $menu.Items.Add('Start Server', $null, {})
$mSetting = $menu.Items.Add('Setting', $null, {})
$menu.Items.Add('-') | Out-Null
$mShutdown = $menu.Items.Add('Shutdown Server', $null, {})
$mStart.Enabled = $false
$icon.ContextMenuStrip = $menu

function Get-Running {
    try { $r = Invoke-WebRequest -Uri "$base/api/health" -UseBasicParsing -TimeoutSec 2; return $true } catch { return $false }
}
function Update-Menu {
    $script:running = Get-Running
    $mOpen.Enabled = $script:running
    $mStop.Enabled = $script:running
    $mStart.Enabled = -not $script:running
    if ($script:running) { $icon.Text = 'MS Remote — running' }
    else { $icon.Text = 'MS Remote — stopped' }
}
$mOpen.Add_Click({ Start-Process "$base/" })
$mSetting.Add_Click({ Start-Process "$base/setting" })
$mStop.Add_Click({
    schtasks /end /tn MSRemote 2>$null
    Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'C:\ms-remote*' -or $_.CommandLine -like '*ms-remote*' } | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800
    Update-Menu
})
$mStart.Add_Click({
    schtasks /run /tn MSRemote 2>$null
    if ($LASTEXITCODE -ne 0) {
        Start-Process -FilePath 'C:\ms-remote\node.exe' -ArgumentList 'C:\ms-remote\server.js' -WindowStyle Hidden
    }
    Start-Sleep -Milliseconds 1200
    Update-Menu
})
$mShutdown.Add_Click({
    try { Invoke-WebRequest -Uri "$base/api/server/shutdown" -UseBasicParsing -TimeoutSec 3 | Out-Null } catch {}
    schtasks /delete /tn MSRemote /f 2>$null
    schtasks /delete /tn MSTray /f 2>$null
    Start-Sleep -Seconds 1
    Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'C:\ms-remote*' } | Stop-Process -Force -ErrorAction SilentlyContinue
    $icon.Visible = $false
    $icon.Dispose()
    exit
})

Update-Menu
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.Add_Tick({ Update-Menu })
$timer.Start()
[System.Windows.Forms.Application]::Run()
