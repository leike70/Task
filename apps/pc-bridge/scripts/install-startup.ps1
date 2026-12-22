param(
  [switch]$Uninstall
)

$startupDir = [Environment]::GetFolderPath('Startup')
$vbsPath = Join-Path $startupDir 'ShixiangDshBridge.vbs'
$bridgeDir = Split-Path -Parent $PSScriptRoot

if ($Uninstall) {
  if (Test-Path $vbsPath) {
    Remove-Item $vbsPath -Force
    Write-Host "已移除开机自启: $vbsPath"
  } else {
    Write-Host "未找到开机自启项。"
  }
  exit 0
}

$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$entryPath = Join-Path $bridgeDir 'src\index.ts'

$vbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "$bridgeDir"
WshShell.Run """$nodePath"" ""$entryPath"" start", 0, False
"@

Set-Content -Path $vbsPath -Value $vbsContent -Encoding ASCII
Write-Host "已注册 Windows 静默开机自启（含系统托盘图标）："
Write-Host "  $vbsPath"
Write-Host "如需取消开机自启，请执行：powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Uninstall"
