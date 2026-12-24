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

$distLib = Join-Path $dzhzDir 'server\build\install\server\lib'
$distMarker = Join-Path $distLib 'server.jar'
$mirrorInit = Join-Path $bridgeHome 'dzhz-mirror.init.gradle.kts'

if (-not (Test-Path $distMarker)) {
  Write-Host "[2/3] 首次编译 dzhz :server（已启用阿里云国内镜像加速，完成后秒启）..."
  $initScript = @'
settingsEvaluated {
    pluginManagement {
        repositories {
            val aliPlugin = maven { url = uri("https://maven.aliyun.com/repository/gradle-plugin") }
            val aliGoogle = maven { url = uri("https://maven.aliyun.com/repository/google") }
            val aliPublic = maven { url = uri("https://maven.aliyun.com/repository/public") }
            remove(aliPlugin); remove(aliGoogle); remove(aliPublic)
            addFirst(aliPublic); addFirst(aliGoogle); addFirst(aliPlugin)
        }
    }
    dependencyResolutionManagement {
        repositories {
            val aliGoogle = maven { url = uri("https://maven.aliyun.com/repository/google") }
            val aliPublic = maven { url = uri("https://maven.aliyun.com/repository/public") }
            remove(aliGoogle); remove(aliPublic)
            addFirst(aliPublic); addFirst(aliGoogle)
        }
    }
}
'@
  [System.IO.File]::WriteAllText($mirrorInit, $initScript, (New-Object System.Text.UTF8Encoding($false)))

  # Read system proxy for Gradle downloads ONLY (if user runs Clash Verge etc.)
  $proxyArgs = ""
  try {
    $inet = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
    if ($inet -and $inet.ProxyEnable -eq 1 -and $inet.ProxyServer -match '^(?:http://)?([^:;]+):(\d+)$') {
      $pHost = $Matches[1]
      $pPort = $Matches[2]
      $proxyArgs = "-Dhttp.proxyHost=$pHost -Dhttp.proxyPort=$pPort -Dhttps.proxyHost=$pHost -Dhttps.proxyPort=$pPort"
      Write-Host "      检测到本机代理 ${pHost}:${pPort}，编译期将自动加速海外依赖下载（运行期自动直连校园网）"
    }
  } catch {}

  Push-Location $dzhzDir
  try {
    if ($jdkHome) {
      $env:JAVA_HOME = $jdkHome
      $env:PATH = "$jdkHome\bin;$env:PATH"
    }
    $gradleCmd = "gradlew.bat :server:installDist --init-script `"$mirrorInit`" --no-daemon $proxyArgs"
    cmd.exe /c $gradleCmd
    if ($LASTEXITCODE -ne 0) {
      throw "Gradle 编译 :server:installDist 失败 (exit=$LASTEXITCODE)"
    }
  } finally {
    Pop-Location
  }
} else {
  Write-Host "[2/3] 检测到已编译好的 dzhz :server，直接秒启 (127.0.0.1:$Port)..."
}

$javaExe = if ($jdkHome) { Join-Path $jdkHome 'bin\java.exe' } else { 'java.exe' }
$dzhzLog = Join-Path $bridgeHome 'dzhz-server.log'
Remove-Item -Force -ErrorAction SilentlyContinue $dzhzLog
$runnerScript = Join-Path $bridgeHome 'run-dzhz.ps1'
$runnerCode = @"
`$env:HTTP_PROXY = ''
`$env:HTTPS_PROXY = ''
`$env:ALL_PROXY = ''
`$env:NO_PROXY = '*'
Set-Location '$dzhzDir'
& '$javaExe' -cp '$distLib\*' com.xjtu.toolbox.server.MainKt --host 127.0.0.1 --port $Port 2>&1 | Tee-Object -FilePath '$dzhzLog'
"@
[System.IO.File]::WriteAllText($runnerScript, $runnerCode, (New-Object System.Text.UTF8Encoding($true)))
Start-Process powershell.exe -ArgumentList @('-NoExit', '-ExecutionPolicy', 'Bypass', '-File', $runnerScript)

Write-Host "[3/3] 正在等待本地服务响应并自动同步访问令牌..."
$ready = $false
for ($i = 0; $i -lt 45; $i++) {
  Start-Sleep -Seconds 1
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
if (Test-Path $dzhzLog) {
  $logRaw = Get-Content $dzhzLog -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
  if ($logRaw -match '(?m)\s+([A-Za-z0-9_-]{43})\s*$') {
    $foundToken = $Matches[1].Trim()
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