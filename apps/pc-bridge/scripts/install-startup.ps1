param(
  [switch]$Uninstall
)

$startupDir = [Environment]::GetFolderPath('Startup')
$vbsPath = Join-Path $startupDir 'TaskDshBridge.vbs'
$legacyVbsPath = Join-Path $startupDir 'ShixiangDshBridge.vbs'
$bridgeDir = Split-Path -Parent $PSScriptRoot

if ($Uninstall) {
  $removed = $false
  foreach ($p in @($vbsPath, $legacyVbsPath)) {
    if (Test-Path $p) {
      Remove-Item $p -Force
      Write-Host "已移除开机自启: $p"
      $removed = $true
    }
  }
  if (-not $removed) {
    Write-Host "未找到开机自启项。"
  }
  exit 0
}

if (Test-Path $legacyVbsPath) {
  Remove-Item $legacyVbsPath -Force
}

$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$entryPath = Join-Path $bridgeDir 'src\index.ts'

$vbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
Set env = WshShell.Environment("Process")
env("HTTP_PROXY") = ""
env("HTTPS_PROXY") = ""
env("ALL_PROXY") = ""
env("http_proxy") = ""
env("https_proxy") = ""
env("all_proxy") = ""
env("NO_PROXY") = "*"
env("no_proxy") = "*"
WshShell.CurrentDirectory = "$bridgeDir"
WshShell.Run """$nodePath"" ""$entryPath"" start", 0, False
"@

# wscript.exe natively reads UTF-16 LE (Unicode) so non-ASCII paths (e.g. Chinese folder names) work cleanly
Set-Content -Path $vbsPath -Value $vbsContent -Encoding Unicode
Write-Host "已注册 Windows 静默开机自启（直连免代理 + 系统托盘图标）："
Write-Host "  $vbsPath"
Write-Host "如需取消开机自启，请执行：powershell -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Uninstall"
