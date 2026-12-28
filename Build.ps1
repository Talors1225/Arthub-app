#requires -Version 7.2
# ArtHub 1.0 正式版. Use pwsh -NoProfile -File Build.ps1.
# The verified 1.0 ZIP supplies runtime libraries, modules and notices. The host is rebuilt from win-src.
# Every run gets a fresh directory. No installation, publishing or cleanup.
[CmdletBinding()]
param(
    [string]$Source = $PSScriptRoot,
    [string]$Baseline = (Join-Path (Split-Path $PSScriptRoot -Parent) 'offline-review-16\android-10-review\baseline'),
    [string]$OutputRoot = (Join-Path $PSScriptRoot 'build'),
    [switch]$DesktopOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Copy-ReviewTree([string]$From, [string]$To, [string[]]$Skip = @()) {
    if (Test-Path -LiteralPath $To) { throw "Expected new directory $To" }
    $flags = @('/E','/XJ','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS','/NP')
    if ($Skip.Count) { $flags += @('/XD') + $Skip }
    & robocopy.exe $From $To @flags | Out-Host
    if ($LASTEXITCODE -ge 8) { throw "Copy failed for $From" }
}

function Test-ReviewArchive([string]$Path, [string]$Root, [string]$Prefix) {
    $archive = [IO.Compression.ZipFile]::OpenRead($Path)
    $count = 0
    try {
        foreach ($file in Get-ChildItem -LiteralPath $Root -Recurse -File -Force) {
            $rel = [IO.Path]::GetRelativePath($Root,$file.FullName).Replace('\','/')
            $entry = $archive.GetEntry($Prefix + $rel)
            if (!$entry) { throw "Missing archive entry $Prefix$rel" }
            $stream = $entry.Open()
            try { $actual = (Get-FileHash -InputStream $stream).Hash }
            finally { $stream.Dispose() }
            if ($actual -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
                throw "Content mismatch in $Prefix$rel"
            }
            $count++
        }
    } finally { $archive.Dispose() }
    return $count
}

function Get-ReviewSigner([string]$Apk) {
    $lines = & "$tools\apksigner.bat" verify --print-certs $Apk
    if ($LASTEXITCODE -ne 0) { throw "APK signature verification failed for $Apk" }
    $signer = @($lines | Where-Object { $_ -match '^Signer #[0-9]+ certificate SHA-256 digest:' })
    if ($signer.Count -ne 1) { throw 'Expected a single APK signer' }
    return $signer[0]
}

$Source = (Resolve-Path -LiteralPath $Source).Path
if (!(Test-Path -LiteralPath $OutputRoot)) { New-Item -ItemType Directory -Path $OutputRoot | Out-Null }
$baseZip = Join-Path $Baseline 'v1.0-正式版\ArtHub-Windows-1.0正式版.zip'
$baseApk = Join-Path $Baseline 'webui.apk'
if ((Get-FileHash -LiteralPath $baseZip).Hash -ne '0764ACC8E740D129E38A7635B7205DB7426DF777218D53EB82FAFF70C9881F1E') {
    throw 'Unexpected baseline desktop package'
}
$runId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,6)
$run = (New-Item -ItemType Directory -Path (Join-Path $OutputRoot $runId)).FullName
$pc = (New-Item -ItemType Directory -Path (Join-Path $run 'ArtHub-Windows-1.0正式版')).FullName
Write-Host "Review staging directory $run"
foreach ($part in 'app','server') {
    $from = Join-Path $Source "desktop\$part"
    foreach ($item in Get-ChildItem -LiteralPath $from -Recurse -File -Force) {
        if ($item.Extension -notin '.js','.mjs','.css','.json','.html','.webmanifest','.txt','.svg','.png','.webp','.jpg','.woff','.woff2','.wasm') {
            throw "Inspect unexpected asset before packaging $($item.Name)"
        }
    }
    Copy-ReviewTree $from (Join-Path $pc $part)
}
# Produce compatible styles only in the new staging directory, before mobile sync.
$compiler = Join-Path $run 'webview-css'
Copy-ReviewTree (Join-Path $Source 'tools\webview-css') $compiler @('node_modules')
Push-Location $compiler
try {
    & npm.cmd ci --offline --no-fund --no-audit --ignore-scripts
    if ($LASTEXITCODE -ne 0) { throw 'Missing build dependencies. Cache tools/webview-css/package-lock.json first.' }
    & node.exe compile.cjs $pc
    if ($LASTEXITCODE -ne 0) { throw 'Failed to prepare WebView styles' }
} finally { Pop-Location }
$base = [IO.Compression.ZipFile]::OpenRead($baseZip)
try {
    $shellFiles = 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll',
                  'modules.json','WebView2-LICENSE.txt','WebView2-NOTICE.txt','WebView2Loader.dll','第三方许可.txt'
    foreach ($name in $shellFiles) {
        $hostFile = $base.GetEntry("arthub电脑端\$name")
        if (!$hostFile) { $hostFile = $base.GetEntry("arthub电脑端/$name") }
        if (!$hostFile) { throw "Missing baseline desktop host file $name" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($hostFile, (Join-Path $pc $name), $false)
    }
} finally { $base.Dispose() }
# Build a companion Windows host. Preserve the original app data and single-instance guard.
$ShellSource = Join-Path $Source 'win-src'
$hostSource = $ShellSource
$exe = Join-Path $pc 'ArtHub.exe'
$references = @('/r:System.dll','/r:System.Core.dll','/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll',
    "/r:$pc\Microsoft.Web.WebView2.Core.dll","/r:$pc\Microsoft.Web.WebView2.WinForms.dll")
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /utf8output "/out:$exe" "/win32icon:$ShellSource\arthub.ico" @references "$hostSource\ArtHubShell.cs" "$hostSource\PackServer.cs" "$hostSource\PackServer.Helpers.cs" "$hostSource\PackServer.Updater.cs"
if ($LASTEXITCODE -ne 0) { throw 'Companion shell compilation failed' }
if ((Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -ne '1.0 正式版') { throw 'Unexpected Windows version metadata' }
$zip = Join-Path $run 'ArtHub-Windows-1.0正式版.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($pc, $zip, [IO.Compression.CompressionLevel]::Optimal, $true)
$pcCount = Test-ReviewArchive $zip $pc 'ArtHub-Windows-1.0正式版/'
Write-Host "Verified $pcCount desktop files, $zip"
if ($DesktopOnly) { return }

$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent (Get-Command javac.exe).Source)
$env:CI = 'true'
$env:npm_config_offline = 'true'
$env:npm_config_update_notifier = 'false'
$tools = Join-Path $env:ANDROID_HOME 'build-tools\34.0.0'
$gradle = Get-ChildItem -LiteralPath "$HOME\.gradle\wrapper\dists\gradle-8.2.1-all" -Recurse -File -Filter gradle.bat | Select-Object -First 1
if (!$gradle -or !(Test-Path -LiteralPath "$HOME\.android\debug.keystore")) {
    throw 'Need cached Gradle 8.2.1 and the original Android debug signing environment'
}
if ((Get-FileHash -LiteralPath $baseApk).Hash -ne 'D1004A8C8D941A006B560CFA10DB7C3BA69431EA3C95AFE2F602FEE81180A789') {
    throw 'Unexpected baseline Android package'
}
$earlyApk = Join-Path $Baseline 'previous.apk'
if ((Get-FileHash -LiteralPath $earlyApk).Hash -ne '028DC7A53153B4427B7029922D816602162CB3D63CF043500EC0524909ED53DD') {
    throw 'Unexpected baseline for old installations'
}
$previousSigner = Get-ReviewSigner $baseApk
if ((Get-ReviewSigner $earlyApk) -ne $previousSigner) { throw 'The two installations need different signing keys' }
$mobile = (New-Item -ItemType Directory -Path (Join-Path $run 'mobile')).FullName
foreach ($piece in 'package.json','package-lock.json','capacitor.config.json') {
    Copy-Item -LiteralPath (Join-Path $Source "mobile\$piece") -Destination $mobile
}
$deps = Join-Path $Source 'mobile\node_modules'
if (!(Test-Path -LiteralPath "$deps\.bin\cap.cmd")) {
    $deps='E:\Arthub项目\ArtHub-local-1.3\mobile\node_modules'
    $cacheLock=Join-Path (Split-Path $deps -Parent) 'package-lock.json'
    if ((Get-FileHash $cacheLock).Hash -ne (Get-FileHash "$mobile\package-lock.json").Hash) { throw 'Install matching mobile dependencies first' }
}
Copy-ReviewTree $deps (Join-Path $mobile 'node_modules') @('build','.gradle')
foreach ($piece in 'scripts','mobile-overlay','android') {
    Copy-ReviewTree (Join-Path $Source "mobile\$piece") (Join-Path $mobile $piece) @('build','.gradle',"$Source\mobile\android\app\src\main\assets\public")
}
if (!(Test-Path -LiteralPath "$mobile\node_modules\.bin\cap.cmd") -or (Test-Path -LiteralPath "$mobile\www")) {
    throw 'Expected local Capacitor and an unused staging web directory'
}
$gradleApp = Join-Path $mobile 'android\app\build.gradle'
$settings = [IO.File]::ReadAllText($gradleApp)
if (!$settings.Contains('applicationId "skin.arthub.mobile"')) {throw 'Check companion app id'}

# Use the project's real HTML injection and Capacitor sync on the new copy.
# The source script quotes robocopy paths for Windows PowerShell 5.1.
& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$mobile\scripts\sync-from-desktop.ps1" -Source $pc
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath "$mobile\sync-report.json")) { throw 'Offline web sync failed' }
$www = Join-Path $mobile 'www'
foreach ($route in 'app','server','mobile-overlay') {
    $root = if ($route -eq 'mobile-overlay') { "$mobile\$route" } else { "$pc\$route" }
    foreach ($item in Get-ChildItem -LiteralPath $root -Recurse -File -Force) {
        $relative = [IO.Path]::GetRelativePath($root,$item.FullName)
        $target = if ($route -eq 'app') { "$www\$relative" } else { "$www\$route\$relative" }
        if ($item.Extension -eq '.html' -and $item.Name -ne '404.html') {
            $page = [IO.File]::ReadAllText($target)
            if ([regex]::Matches($page,'arthub-mobile-overlay:begin').Count -ne 1 -or !$page.Contains('mobile-overlay/mobile-bridge.js')) {
                throw "Missing mobile HTML bridge $relative"
            }
        } elseif ((Get-FileHash -LiteralPath $target).Hash -ne (Get-FileHash -LiteralPath $item.FullName).Hash) {
            throw "Web sync mismatch $relative"
        }
    }
}
# Override the native bridge config for the second, existing WebUI ID only.
$alternate = Join-Path $mobile 'android\app\src\webui\assets'
[void][IO.Directory]::CreateDirectory($alternate)
$config = Get-Content -LiteralPath "$mobile\android\app\src\main\assets\capacitor.config.json" -Raw | ConvertFrom-Json
$config.appId = 'skin.arthub.mobile.webui'
$config.appName = 'ArtHub WebUI'
$config | ConvertTo-Json -Depth 24 | Set-Content -LiteralPath "$alternate\capacitor.config.json" -Encoding utf8
$variants = @(
    @{ track='original'; id='skin.arthub.mobile'; label='ArtHub'; filename='ArtHub-Android-1.0正式版.apk' },
    @{ track='webui'; id='skin.arthub.mobile.webui'; label='ArtHub WebUI'; filename='ArtHub-Android-1.0正式版-WebUI覆盖更新.apk' }
)
$artifacts = @()
Push-Location "$mobile\android"
try {
    & $gradle.FullName --offline --console=plain --no-daemon --max-workers=3 -ParthubLocalUpgrade=true :app:packageOriginalRelease :app:packageWebuiRelease
    if ($LASTEXITCODE -ne 0) { throw 'Gradle build failed' }
    foreach ($variant in $variants) {
        $track = $variant.track
        $apkPath = "app\build\outputs\apk\$track\release\app-$track-release.apk"
        $badge = & "$tools\aapt.exe" dump badging $apkPath
        $identity = "name='$($variant.id)' versionCode='21' versionName='1.0'"
        if ($LASTEXITCODE -ne 0 -or !$badge[0].Contains($identity) -or
            ($badge -match '^application-debuggable') -or $badge -notcontains "application-label:'$($variant.label)'") {
            throw "APK metadata verification failed for $track"
        }
        Write-Host $badge[0]
        $builtApk = (Resolve-Path -LiteralPath $apkPath).Path
        if ((Get-ReviewSigner $builtApk) -ne $previousSigner) { throw "Signer mismatch for $track" }
        $package = [IO.Compression.ZipFile]::OpenRead($builtApk)
        try {
            $reader = [IO.StreamReader]::new($package.GetEntry('assets/capacitor.config.json').Open())
            try { $bridge = $reader.ReadToEnd() | ConvertFrom-Json }
            finally { $reader.Dispose() }
            if ($bridge.android.webContentsDebuggingEnabled -ne $false -or $bridge.appId -ne $variant.id -or $bridge.appName -ne $variant.label) {
                throw "Unexpected WebView config for $track"
            }
        } finally { $package.Dispose() }
        $count = Test-ReviewArchive $builtApk $www 'assets/public/'
        $apk = Join-Path $run $variant.filename
        Copy-Item -LiteralPath $builtApk -Destination $apk
        $digest = (Get-FileHash -LiteralPath $apk).Hash
        if ((Get-FileHash -LiteralPath $builtApk).Hash -ne $digest) { throw 'APK copy mismatch' }
        $artifacts += [ordered]@{applicationId=$variant.id;name=$variant.filename;sha256=$digest;mobileWebFiles=$count;matchesPreviousSigner=$true}
        Write-Host "Verified $count APK web files and matching signature, $apk"
    }
} finally { Pop-Location }
$report = [ordered]@{
    version='1.0'; edition='正式版'; versionCode=21; buildType='release'
    androidDebuggable=$false; webContentsDebuggingEnabled=$false
    desktopFiles=$pcCount; desktopSha256=(Get-FileHash -LiteralPath $zip).Hash
    android=$artifacts
}
$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $run 'verified.json') -Encoding utf8
$report | Format-List
