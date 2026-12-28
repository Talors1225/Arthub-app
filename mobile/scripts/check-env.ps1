#requires -version 5.1
<#
  ArtHub 手机版环境自检
  用途：检查 node / npm / java / ANDROID_HOME 是否就绪。
  仅读取环境变量与命令版本号，不读取任何凭据。
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$issues = New-Object System.Collections.Generic.List[string]
$oks    = New-Object System.Collections.Generic.List[string]

function Write-Ok    { param([string]$m) Write-Host ("[ OK ] " + $m) -ForegroundColor Green; $script:oks.Add($m) | Out-Null }
function Write-Warn2 { param([string]$m) Write-Host ("[警告] " + $m) -ForegroundColor Yellow; $script:issues.Add($m) | Out-Null }
function Write-Fail  { param([string]$m) Write-Host ("[缺失] " + $m) -ForegroundColor Red;   $script:issues.Add($m) | Out-Null }

function Get-Command-Version {
    param([string]$Exe, [string[]]$VersionArgs)
    $cmd = Get-Command $Exe -ErrorAction SilentlyContinue
    if (-not $cmd) { return $null }
    try {
        $out = & $Exe @VersionArgs 2>&1 | Out-String
        return ($out.Trim() -split "`r?`n")[0]
    } catch { return '(无法读取版本)' }
}

Write-Host "==== ArtHub 手机版环境自检 ====" -ForegroundColor Cyan

# ---- Node.js ----
$nodeVer = Get-Command-Version -Exe 'node' -VersionArgs @('-v')
if ($nodeVer -and $nodeVer -match '^v(\d+)') {
    $major = [int]$Matches[1]
    if ($major -ge 18) { Write-Ok "Node.js $nodeVer" }
    else { Write-Warn2 "Node.js $nodeVer 版本过低（建议 18 及以上，推荐 20 LTS）" }
} else {
    Write-Fail "未找到 node。安装方法：访问 https://nodejs.org/ 下载 LTS 版（≥18），安装后重开 PowerShell。"
}

# ---- npm ----
$npmVer = Get-Command-Version -Exe 'npm' -VersionArgs @('-v')
if ($npmVer) { Write-Ok "npm $npmVer" }
else { Write-Fail "未找到 npm。通常随 Node.js 一起安装；若刚装完 Node，请重开 PowerShell。" }

# ---- Java ----
$javaVer = Get-Command-Version -Exe 'java' -VersionArgs @('-version')
if ($javaVer) {
    if ($javaVer -match '"(1\.)?(\d+)' -and [int]$Matches[2] -ge 17) {
        Write-Ok "Java: $javaVer"
    } else {
        Write-Warn2 "Java 版本可能不是 17+（当前：$javaVer）。Android Gradle Plugin 需要 JDK17。"
    }
} else {
    Write-Fail "未找到 java。安装方法：安装 JDK17（例如 Adoptium Temurin 17，https://adoptium.net/），并设置 JAVA_HOME 指向其安装目录。"
}

# ---- ANDROID_HOME / ANDROID_SDK_ROOT ----
$androidHome = $env:ANDROID_HOME
if (-not $androidHome) { $androidHome = $env:ANDROID_SDK_ROOT }
if ($androidHome -and (Test-Path $androidHome)) {
    Write-Ok "ANDROID_HOME = $androidHome"
    $platformTools = Join-Path $androidHome 'platform-tools\adb.exe'
    if (Test-Path $platformTools) { Write-Ok "adb 已找到：$platformTools" }
    else { Write-Warn2 "ANDROID_HOME 存在但 platform-tools/adb 缺失。请在 Android Studio 的 SDK Manager 中安装 Platform-Tools。" }
} else {
    Write-Fail @"
未检测到 ANDROID_HOME（或 ANDROID_SDK_ROOT）。安装方法：
  1) 安装 Android Studio（https://developer.android.com/studio），装好后打开 SDK Manager，
     勾选 Android SDK Platform 34、Android SDK Build-Tools、Android SDK Platform-Tools。
  2) 记下 SDK 路径（通常为 C:\Users\<你>\AppData\Local\Android\Sdk）。
  3) 在“系统环境变量”新建 ANDROID_HOME = 该路径。
  4) 把 %ANDROID_HOME%\platform-tools 追加进 PATH。
  5) 重开 PowerShell 再次运行本脚本。
"@
}

# ---- 本项目内关键文件 ----
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = Resolve-Path (Join-Path $PSScriptRoot '..') }
$capCfg = Join-Path $root 'capacitor.config.json'
if (Test-Path $capCfg) { Write-Ok "capacitor.config.json 已存在" } else { Write-Warn2 "capacitor.config.json 缺失（若你刚拿到工程应有，请检查是否被移动）。" }

Write-Host ""
if ($issues.Count -eq 0) {
    Write-Host "环境检查通过，可以开始同步。" -ForegroundColor Green
    exit 0
} else {
    Write-Host "存在 $($issues.Count) 项问题，请按上面提示处理后重试。" -ForegroundColor Yellow
    exit 1
}