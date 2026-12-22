import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { CONFIG_PATH, LOG_PATH } from './config.ts';

export type TrayCommand = 'pause' | 'resume' | 'quit';

export interface TrayController {
  setStatus(mode: 'online' | 'busy' | 'paused' | 'offline', detail: string): void;
  close(): void;
}

const TRAY_POWERSHELL_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function New-DotIcon([System.Drawing.Color]$color) {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)
  $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(245, 20, 22, 26))
  $g.FillEllipse($bgBrush, 2, 2, 28, 28)
  $dotBrush = New-Object System.Drawing.SolidBrush $color
  $g.FillEllipse($dotBrush, 8, 8, 16, 16)
  $g.Dispose()
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}

$iconOnline = New-DotIcon ([System.Drawing.Color]::FromArgb(255, 52, 211, 153))
$iconBusy   = New-DotIcon ([System.Drawing.Color]::FromArgb(255, 245, 158, 11))
$iconPaused = New-DotIcon ([System.Drawing.Color]::FromArgb(255, 148, 163, 184))
$iconError  = New-DotIcon ([System.Drawing.Color]::FromArgb(255, 239, 68, 68))

$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = $iconOnline
$notify.Text = "事项清单 DSH 桥接：在线"
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$itemStatus = $menu.Items.Add("状态：在线等待派单")
$itemStatus.Enabled = $false
$menu.Items.Add("-") | Out-Null

$itemPause = $menu.Items.Add("暂停接单")
$paused = $false
$itemPause.Add_Click({
  $script:paused = -not $script:paused
  if ($script:paused) {
    $itemPause.Text = "恢复接单"
    [Console]::WriteLine("CMD:pause")
  } else {
    $itemPause.Text = "暂停接单"
    [Console]::WriteLine("CMD:resume")
  }
})

$itemLog = $menu.Items.Add("打开运行日志")
$itemLog.Add_Click({ Start-Process notepad.exe "${LOG_PATH.replace(/\\/g, '\\\\')}" })

$itemCfg = $menu.Items.Add("打开配置文件")
$itemCfg.Add_Click({ Start-Process notepad.exe "${CONFIG_PATH.replace(/\\/g, '\\\\')}" })

$menu.Items.Add("-") | Out-Null
$itemQuit = $menu.Items.Add("退出桥接")
$itemQuit.Add_Click({
  [Console]::WriteLine("CMD:quit")
  $notify.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})

$notify.ContextMenuStrip = $menu

$stdinTask = [System.Console]::In.ReadLineAsync()
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({
  if ($script:stdinTask.IsCompleted) {
    $line = $script:stdinTask.Result
    if ($null -eq $line -or $line -eq "QUIT") {
      $notify.Visible = $false
      [System.Windows.Forms.Application]::Exit()
      return
    }
    $parts = $line.Split("|", 2)
    $mode = $parts[0]
    $detail = if ($parts.Length -gt 1) { $parts[1] } else { "" }
    switch ($mode) {
      "online"  { $notify.Icon = $iconOnline }
      "busy"    { $notify.Icon = $iconBusy }
      "paused"  { $notify.Icon = $iconPaused }
      default   { $notify.Icon = $iconError }
    }
    $safe = ("事项清单 DSH: " + $detail)
    if ($safe.Length -gt 63) { $safe = $safe.Substring(0, 63) }
    $notify.Text = $safe
    $itemStatus.Text = $detail
    $script:stdinTask = [System.Console]::In.ReadLineAsync()
  }
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
`;

export function startWindowsTray(onCommand: (cmd: TrayCommand) => void): TrayController {
  if (process.platform !== 'win32') {
    return { setStatus() {}, close() {} };
  }

  let child: ChildProcessWithoutNullStreams | null = null;
  try {
    const encoded = Buffer.from(TRAY_POWERSHELL_SCRIPT, 'utf16le').toString('base64');
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true }
    );

    child.stdout.on('data', (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split(/\r?\n/);
      for (const line of lines) {
        if (line === 'CMD:pause') onCommand('pause');
        else if (line === 'CMD:resume') onCommand('resume');
        else if (line === 'CMD:quit') onCommand('quit');
      }
    });

    child.on('error', () => {
      child = null;
    });
  } catch {
    child = null;
  }

  return {
    setStatus(mode, detail) {
      if (!child || child.killed || !child.stdin.writable) return;
      child.stdin.write(`${mode}|${detail.replace(/[\r\n]/g, ' ')}\n`);
    },
    close() {
      if (!child || child.killed) return;
      try {
        child.stdin.write('QUIT\n');
        child.stdin.end();
      } catch {
        child.kill();
      }
    },
  };
}
