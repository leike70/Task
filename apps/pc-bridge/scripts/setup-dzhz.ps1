param(
  [int]$Port = 8123
)

$ErrorActionPreference = 'Stop'
$bridgeHome = Join-Path $HOME '.shixiang-bridge'
$dzhzDir = Join-Path $bridgeHome 'dzhz'
$configPath = Join-Path $bridgeHome 'config.json'
New-Item -ItemType Directory -Force -Path $bridgeHome | Out-Null

Write-Host "=================================================="
Write-Host "  Task · 岱宗盒子 (dzhz :server) 校园接口助手"
Write-Host "=================================================="

if (-not (Test-Path (Join-Path $dzhzDir 'gradlew.bat'))) {
  Write-Host "[1/3] 正在克隆 xjtu-dzhz/dzhz 到 $dzhzDir ..."
  git clone --depth 1 https://github.com/xjtu-dzhz/dzhz.git $dzhzDir
} else {
  Write-Host "[1/3] 已检测到本地 dzhz 目录：$dzhzDir"
}

Write-Host "[2/3] 正在启动 dzhz :server (127.0.0.1:$Port)..."
Write-Host "      首次编译需要 1-3 分钟，请稍候；启动后可在手机 Task「设置 → 校园教务」中直接登录。"

$jdkHome = ""
$jdkSearchRoots = @(
  (Join-Path $env:LOCALAPPDATA 'Android\jdk21'),
  'C:\Program Files\Android\Android Studio\jbr',
  'C:\Program Files\Eclipse Adoptium',
  'C:\Program Files\Microsoft',
  'C:\Program Files\Java'
)
foreach ($root in $jdkSearchRoots) {
  if (-not (Test-Path $root)) { continue }
  if (Test-Path (Join-Path $root 'bin\javac.exe')) {
    $jdkHome = $root
    break
  }
  $sub = Get-ChildItem $root -Directory -ErrorAction SilentlyContinue |
    Where-Object { (Test-Path (Join-Path $_.FullName 'bin\javac.exe')) -and ($_.Name -match '21|17|jdk') } |
    Sort-Object Name -Descending | Select-Object -First 1
  if ($sub) {
    $jdkHome = $sub.FullName
    break
  }
}

$javaPrefix = if ($jdkHome) { "set `"JAVA_HOME=$jdkHome`" & set `"PATH=$jdkHome\bin;%PATH%`" & " } else { "" }
$cmdArgs = "/k chcp 65001 >nul & cd /d `"$dzhzDir`" & ${javaPrefix}set HTTP_PROXY=& set HTTPS_PROXY=& set ALL_PROXY=& gradlew.bat :server:run --args=`"--host 127.0.0.1 --port $Port`""
Start-Process cmd.exe -ArgumentList $cmdArgs

Write-Host "[3/3] 正在等待本地服务响应并自动同步访问令牌..."
$ready = $false
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 2
  try {
    $res = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/status" -TimeoutSec 2 -UseBasicParsing
    if ($res.StatusCode -eq 200) {
      $ready = $true
      break
    }
  } catch {
    # still starting
  }
}

$foundToken = ""
$candidates = @(
  (Join-Path $env:APPDATA 'xjtu-toolbox\serve.properties'),
  (Join-Path $env:APPDATA 'XJTUToolbox\serve.properties'),
  (Join-Path $env:APPDATA 'dzhz\serve.properties'),
  (Join-Path $env:LOCALAPPDATA 'xjtu-toolbox\serve.properties'),
  (Join-Path $env:LOCALAPPDATA 'dzhz\serve.properties'),
  (Join-Path $HOME '.xjtu-toolbox\serve.properties'),
  (Join-Path $HOME '.dzhz\serve.properties')
)
foreach ($p in $candidates) {
  if (Test-Path $p) {
    $raw = Get-Content $p -Raw -Encoding UTF8
    if ($raw -match '(?m)^\s*access_token\s*=\s*(.+)\s*$') {
      $foundToken = ($Matches[1].Trim() -replace '\\([:=])', '$1')
      break
    }
  }
}

if (-not $foundToken) {
  Write-Host ""
  Write-Host "如果新弹出的 dzhz 窗口已打印访问令牌（access token），请粘贴到下方直接保存（留空跳过）："
  $inputToken = Read-Host "访问令牌 (Bearer Token)"
  if ($inputToken) {
    $foundToken = $inputToken.Trim()
  }
}

if (Test-Path $configPath) {
  $cfg = Get-Content $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $dzhzObj = [PSCustomObject]@{
    baseUrl = "http://127.0.0.1:$Port"
    accessToken = $foundToken
  }
  $cfg | Add-Member -NotePropertyName 'dzhz' -NotePropertyValue $dzhzObj -Force
  [System.IO.File]::WriteAllText($configPath, ($cfg | ConvertTo-Json -Depth 10), (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "[完成] 已写入 $configPath (baseUrl=http://127.0.0.1:$Port, token已配置=$([bool]$foundToken))"
} else {
  Write-Host "[提示] 尚未生成 $configPath，请先启动一次电脑桥接 [1]。"
}

if ($ready) {
  Write-Host "[就绪] 岱宗盒子本地服务已运行在 http://127.0.0.1:$Port ！"
} else {
  Write-Host "[提示] dzhz 仍在后台编译启动中，待新窗口显示 Listening on 127.0.0.1:$Port 后即可在手机端使用。"
}