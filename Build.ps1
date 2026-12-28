#requires -Version 5.1
<#
  ArtHub 通用本地构建脚本（Windows 桌面端 & 移动端 APK）
  不依赖作者本机私有路径、历史安装包或本地签名缓存，详见 docs/BUILD.md。

  示例：
    powershell -NoProfile -ExecutionPolicy Bypass -File Build.ps1 -WebView2Dir .\webview2-sdk -DesktopOnly
    powershell -NoProfile -ExecutionPolicy Bypass -File Build.ps1 -WebView2Dir .\webview2-sdk
#>
[CmdletBinding()]
param(
    [string]$Source = $PSScriptRoot,
    [string]$WebView2Dir = '',
    [string]$OutputRoot = (Join-Path $PSScriptRoot 'build'),
    [switch]$DesktopOnly,
    [switch]$SkipWebViewCss
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Source = (Resolve-Path -LiteralPath $Source).Path
if (-not (Test-Path -LiteralPath $OutputRoot)) {
    New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
}

$runId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 6)
$run = (New-Item -ItemType Directory -Path (Join-Path $OutputRoot $runId) -Force).FullName
$pc = (New-Item -ItemType Directory -Path (Join-Path $run 'ArtHub-Desktop') -Force).FullName
Write-Host "[ArtHub] Staging build directory: $run" -ForegroundColor Cyan

# 1) Copy frontend app/ and server/
foreach ($part in @('app', 'server')) {
    $from = Join-Path $Source "desktop\$part"
    $to = Join-Path $pc $part
    robocopy.exe "$from" "$to" /E /NFL /NDL /NJH /NJS /R:1 /W:1 /XF '*.exe' '*.dll' '*.pdb' | Out-Null
    if ($LASTEXITCODE -gt 7) { throw "Failed copying desktop\$part" }
}

# 2) Optional WebView-compatible CSS compilation
if (-not $SkipWebViewCss -and (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    $compiler = Join-Path $run 'webview-css'
    robocopy.exe (Join-Path $Source 'tools\webview-css') "$compiler" /E /NFL /NDL /NJH /NJS /R:1 /W:1 /XD 'node_modules' | Out-Null
    Push-Location $compiler
    try {
        & npm.cmd ci --no-fund --no-audit --ignore-scripts
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed in tools/webview-css" }
        & node.exe compile.cjs $pc
        if ($LASTEXITCODE -ne 0) { throw "WebView CSS compilation failed" }
    } finally {
        Pop-Location
    }
}

# 3) Copy WebView2 runtime DLLs & compile ArtHub.exe
if (-not $WebView2Dir) {
    $WebView2Dir = Join-Path $Source 'webview2-sdk'
}
$wv2Core = Join-Path $WebView2Dir 'Microsoft.Web.WebView2.Core.dll'
$wv2Wf   = Join-Path $WebView2Dir 'Microsoft.Web.WebView2.WinForms.dll'
$wv2Load = Join-Path $WebView2Dir 'WebView2Loader.dll'
foreach ($dll in @($wv2Core, $wv2Wf, $wv2Load)) {
    if (-not (Test-Path -LiteralPath $dll)) {
        throw "Missing WebView2 DLL: $dll. Please download Microsoft.Web.WebView2 from NuGet (see docs/BUILD.md) and pass -WebView2Dir."
    }
    Copy-Item -LiteralPath $dll -Destination (Join-Path $pc (Split-Path -Leaf $dll)) -Force
}

$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path -LiteralPath $csc)) { throw "csc.exe not found at $csc" }
$csFiles = Get-ChildItem -LiteralPath (Join-Path $Source 'win-src') -Filter '*.cs' | Select-Object -ExpandProperty FullName
$icon = Join-Path $Source 'win-src\arthub.ico'
$exeOut = Join-Path $pc 'ArtHub.exe'
$cscArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', "/out:$exeOut",
    '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll',
    '/r:System.Web.Extensions.dll', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll',
    "/r:$wv2Core", "/r:$wv2Wf"
)
if (Test-Path -LiteralPath $icon) { $cscArgs += "/win32icon:$icon" }
$cscArgs += $csFiles
& $csc @cscArgs
if ($LASTEXITCODE -ne 0) { throw "ArtHub.exe compilation failed (exit $LASTEXITCODE)" }

$zipOut = Join-Path $run 'arthub-desktop.zip'
[System.IO.Compression.ZipFile]::CreateFromDirectory($pc, $zipOut, [System.IO.Compression.CompressionLevel]::Optimal, $true)
Write-Host "[OK] Desktop build ready: $zipOut" -ForegroundColor Green

# 4) Optional Mobile APK build
if (-not $DesktopOnly) {
    $syncScript = Join-Path $Source 'mobile\scripts\sync-from-desktop.ps1'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $syncScript -Source $pc
    if ($LASTEXITCODE -ne 0) { throw "mobile sync-from-desktop.ps1 failed" }

    $androidDir = Join-Path $Source 'mobile\android'
    Push-Location $androidDir
    try {
        & .\gradlew.bat assembleOriginalDebug
        if ($LASTEXITCODE -ne 0) { throw "Gradle build failed" }
    } finally {
        Pop-Location
    }
    Write-Host "[OK] Mobile Debug APK ready under mobile\android\app\build\outputs\apk\original\debug\" -ForegroundColor Green
}
