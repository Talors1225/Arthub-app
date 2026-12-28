#requires -version 5.1
<#
  ArtHub 离线双端 OTA 热更新 / 整包发布清单打包脚本
  作用：
    1. 将 desktop\app\ 与 desktop\server\（排除 exe/dll/pdb/config.json）打包为
       arthub-web-<WebVersion>.zip（统一 POSIX 斜杠路径，Windows 与 Android 通用）。
    2. 计算热更新包（及可选 Windows ZIP / Android APK）的 SHA-256 与字节大小。
    3. 生成可直接上传到 https://arthub.skin/releases/update.json 的 update.json，
       主下载源指向 https://arthub.skin/releases/（Cloudflare Pages 静态直链，免 R2 桶），
       备用源指向 GitHub Releases（Talors1225/Arthub-app）。

  示例：
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\pack-ota-release.ps1 `
      -WebVersion "20261228.2" `
      -Notes @("修复互动点偏移问题", "优化手机端设置面板")
#>
[CmdletBinding(PositionalBinding = $false)]
param(
    [Parameter(Mandatory = $true)]
    [string]$WebVersion,
    [string]$AppVersion = '1.0 正式版',
    [int]$NativeVersionCode = 21,
    [int]$MinNativeVersionCode = 21,
    [string[]]$Notes = @('常规体验优化与问题修复'),
    [string]$SourceDir = '',
    [string]$WinZip = '',
    [string]$AndroidApk = '',
    [string]$OutDir = '',
    [string]$R2BaseUrl = 'https://arthub.skin/releases',
    [string]$GhBaseUrl = 'https://github.com/Talors1225/Arthub-app/releases/latest/download'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$projRoot = Split-Path -Parent $PSScriptRoot
if (-not $SourceDir) { $SourceDir = Join-Path $projRoot 'desktop' }
if (-not $OutDir) { $OutDir = Join-Path $projRoot 'ota-release' }

$srcApp = Join-Path $SourceDir 'app'
$srcSrv = Join-Path $SourceDir 'server'
if (-not (Test-Path -LiteralPath (Join-Path $srcApp 'index.html'))) {
    throw "未找到 $srcApp\index.html"
}
if (-not (Test-Path -LiteralPath (Join-Path $srcSrv 'offline-ui.js'))) {
    throw "未找到 $srcSrv\offline-ui.js"
}

if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

function Get-Sha256Upper([string]$FilePath) {
    return (Get-FileHash -LiteralPath $FilePath -Algorithm SHA256).Hash.ToUpperInvariant()
}

$webZipName = "arthub-web-$WebVersion.zip"
$webZipPath = Join-Path $OutDir $webZipName
if (Test-Path -LiteralPath $webZipPath) { Remove-Item -LiteralPath $webZipPath -Force }

$excludeExt = @('.exe', '.dll', '.pdb', '.so', '.a')
$excludeSrvFiles = @('config.json')

# Stage a clean copy and compile WebView-compatible CSS (if tools/webview-css exists) so Android WebView always gets flat CSS
$stageRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("arthub-ota-stage-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null
try {
    $stageApp = Join-Path $stageRoot 'app'
    $stageSrv = Join-Path $stageRoot 'server'
    robocopy.exe "$srcApp" "$stageApp" /E /NFL /NDL /NJH /NJS /R:1 /W:1 /XF '*.exe' '*.dll' '*.pdb' '*.so' '*.a' | Out-Null
    robocopy.exe "$srcSrv" "$stageSrv" /E /NFL /NDL /NJH /NJS /R:1 /W:1 /XF '*.exe' '*.dll' '*.pdb' '*.so' '*.a' 'config.json' | Out-Null

    $cssTool = Join-Path $projRoot 'tools\webview-css'
    if ((Test-Path -LiteralPath (Join-Path $cssTool 'compile.cjs')) -and (Get-Command node -ErrorAction SilentlyContinue)) {
        if (-not (Test-Path -LiteralPath (Join-Path $cssTool 'node_modules'))) {
            Push-Location $cssTool
            try { & npm.cmd ci --offline --no-fund --no-audit --ignore-scripts 2>$null | Out-Null } catch {}
            Pop-Location
        }
        if (Test-Path -LiteralPath (Join-Path $cssTool 'node_modules')) {
            & node (Join-Path $cssTool 'compile.cjs') $stageRoot | Out-Null
        }
    }

    $fileCount = 0
    $zip = [System.IO.Compression.ZipFile]::Open($webZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($pair in @(
            @{ Root = $stageApp; Prefix = 'app'; ExcludeNames = @() },
            @{ Root = $stageSrv; Prefix = 'server'; ExcludeNames = $excludeSrvFiles }
        )) {
            $files = Get-ChildItem -LiteralPath $pair.Root -Recurse -File
            foreach ($f in $files) {
                if ($excludeExt -contains $f.Extension.ToLowerInvariant()) { continue }
                if ($pair.ExcludeNames -contains $f.Name.ToLowerInvariant()) { continue }
                $rel = $f.FullName.Substring($pair.Root.Length).TrimStart('\', '/').Replace('\', '/')
                $entryName = "$($pair.Prefix)/$rel"
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip,
                    $f.FullName,
                    $entryName,
                    [System.IO.Compression.CompressionLevel]::Optimal
                ) | Out-Null
                $fileCount++
            }
        }
    } finally {
        $zip.Dispose()
    }
} finally {
    if (Test-Path -LiteralPath $stageRoot) { Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue }
}

$webInfo = Get-Item -LiteralPath $webZipPath
$webSha = Get-Sha256Upper $webZipPath

$manifest = [ordered]@{
    schemaVersion        = 1
    publishedAt          = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    appVersion           = $AppVersion
    minNativeVersionCode = $MinNativeVersionCode
    notes                = @($Notes)
    webBundle            = [ordered]@{
        version     = $WebVersion
        size        = [int64]$webInfo.Length
        sha256      = $webSha
        url         = "$($R2BaseUrl.TrimEnd('/'))/$webZipName"
        fallbackUrl = "$($GhBaseUrl.TrimEnd('/'))/$webZipName"
    }
}

if ($WinZip -and (Test-Path -LiteralPath $WinZip)) {
    $wItem = Get-Item -LiteralPath $WinZip
    $wEnc = [System.Uri]::EscapeDataString($wItem.Name)
    $manifest['windows'] = [ordered]@{
        version     = $AppVersion
        versionCode = $NativeVersionCode
        size        = [int64]$wItem.Length
        sha256      = (Get-Sha256Upper $WinZip)
        url         = "$($R2BaseUrl.TrimEnd('/'))/$wEnc"
        fallbackUrl = "$($GhBaseUrl.TrimEnd('/'))/$wEnc"
    }
}

if ($AndroidApk -and (Test-Path -LiteralPath $AndroidApk)) {
    $aItem = Get-Item -LiteralPath $AndroidApk
    $aEnc = [System.Uri]::EscapeDataString($aItem.Name)
    $manifest['android'] = [ordered]@{
        version     = $AppVersion
        versionCode = $NativeVersionCode
        size        = [int64]$aItem.Length
        sha256      = (Get-Sha256Upper $AndroidApk)
        url         = "$($R2BaseUrl.TrimEnd('/'))/$aEnc"
        fallbackUrl = "$($GhBaseUrl.TrimEnd('/'))/$aEnc"
    }
}

$manifestPath = Join-Path $OutDir 'update.json'
$json = $manifest | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($manifestPath, $json, [System.Text.UTF8Encoding]::new($false))

Write-Host "[完成] 热更新包：$webZipPath ($fileCount 个文件, $([Math]::Round($webInfo.Length / 1MB, 2)) MB)" -ForegroundColor Green
Write-Host "[完成] SHA-256 ：$webSha" -ForegroundColor Cyan
Write-Host "[完成] 更新清单：$manifestPath" -ForegroundColor Green
