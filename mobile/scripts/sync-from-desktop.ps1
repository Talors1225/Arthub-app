#requires -version 5.1
<#
  ArtHub 手机版一键同步脚本
  作用：把桌面版 app\ 与 server\ 镜像到 www\，叠加 mobile-overlay\，
        幂等注入 bridge/css 引用，必要时 npm install / cap add android / cap sync，
        可选打 debug APK。并写出 sync-report.json。

  用法：
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\sync-from-desktop.ps1
    powershell ... -File scripts\sync-from-desktop.ps1 -Build
    powershell ... -File scripts\sync-from-desktop.ps1 -Probe

  特性：
    - 源目录只读，绝不写回。
    - /MIR 镜像 + 排除 *.exe / *.dll（白名单 server 下的 config.json 不受影响）。
    - 覆盖层叠加（mobile-overlay\* -> www\，仅新增/覆盖，不删除 www 里已有的桌面源文件）。
    - index.html 的 </head> 前自动注入引用；重复执行不重复注入。
    - 出错立即 throw，输出中文提示。
    - 不读取、不打印任何凭据；只统计文件数并计算 SHA-256 摘要。
#>
[CmdletBinding()]
param(
    # 不指定时自动选择「桌面上最新修改的 arthub* 文件夹」（需含 app\index.html 与 server\offline-ui.js）
    [string]$Source = '',
    [switch]$Build,
    [switch]$Probe
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

$script:ProjRoot     = Split-Path -Parent $PSScriptRoot
$script:WwwDir       = Join-Path $ProjRoot 'www'
$script:OverlayDir   = Join-Path $ProjRoot 'mobile-overlay'
$script:ReportPath   = Join-Path $ProjRoot 'sync-report.json'
$script:IndexPath    = Join-Path $WwwDir 'index.html'
$script:MarkerBegin  = '<!-- arthub-mobile-overlay:begin -->'
$script:MarkerEnd    = '<!-- arthub-mobile-overlay:end -->'
# 注入策略（自动发现）：
#   - 顶层 index.html：注入完整块（桌面版 offline-ui.js/css + shell + packs-service + bridge + css）
#   - www 下其它所有 .html（pack-viewer / engines/fated / local-mod/viewer 以及以后新增的页面）：
#     只注入 shell + packs-service + bridge。这些 iframe 页面同样会 fetch('/__packs…')，
#     而桌面 exe 不会给它们注入，必须在同步时补上；自动发现可避免新增引擎页漏注入。
$script:InjectExcludeNames = @('404.html')

function Fail {
    param([string]$Message)
    Write-Host ""
    Write-Host "[失败] $Message" -ForegroundColor Red
    throw $Message
}

function Info    { param([string]$m) Write-Host ("[信息] " + $m) -ForegroundColor Cyan }
function Ok      { param([string]$m) Write-Host ("[完成] " + $m) -ForegroundColor Green }

function Assert-Path {
    param([string]$Path, [string]$What)
    if (-not (Test-Path -LiteralPath $Path)) { Fail "$What 不存在：$Path" }
}

# 自动发现桌面源目录：桌面上最新修改、且确实包含 app\index.html + server\offline-ui.js 的 arthub* 文件夹
function Resolve-DefaultDesktopSource {
    $desktop = [Environment]::GetFolderPath('Desktop')
    if (-not $desktop -or -not (Test-Path -LiteralPath $desktop)) { $desktop = Join-Path $env:USERPROFILE 'Desktop' }
    if (-not (Test-Path -LiteralPath $desktop)) { return '' }
    $project = $script:ProjRoot.TrimEnd('\', '/')
    $candidates = @(Get-ChildItem -LiteralPath $desktop -Directory -ErrorAction SilentlyContinue |
        Where-Object {
            $_.FullName.TrimEnd('\', '/') -ne $project -and
            $_.Name -like 'arthub*' -and
            (Test-Path -LiteralPath (Join-Path $_.FullName 'app\index.html')) -and
            (Test-Path -LiteralPath (Join-Path $_.FullName 'server\offline-ui.js'))
        } |
        Sort-Object -Property LastWriteTime -Descending)
    if (-not $candidates.Count) { return '' }
    Info ("桌面候选源目录（按修改时间）：" + (($candidates | Select-Object -First 5 | ForEach-Object { $_.Name }) -join '、'))
    return $candidates[0].FullName
}

# 计算从某个 HTML 页面到 www 根的前缀（pack-viewer/index.html -> ../）
function Get-InjectionPrefix {
    param([string]$RelPath)
    $dir = Split-Path -Parent ($RelPath -replace '/', '\')
    if (-not $dir -or $dir -eq '.') { return '' }
    $depth = ($dir -split '\\').Count
    return ('../' * $depth)
}

# 生成注入块。顶栏页面注入完整桌面 UI；子页面只注入垫片与下载桥。
function Build-InjectBlock {
    param([string]$RelPath, [bool]$FullShell)
    $prefix = Get-InjectionPrefix $RelPath
    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add($script:MarkerBegin)
    $lines.Add("    <script src=`"${prefix}mobile-overlay/mobile-desktop-shell.js`"></script>")
    $lines.Add("    <script src=`"${prefix}mobile-overlay/mobile-packs-service.js`"></script>")
    if ($FullShell) {
        $lines.Add("    <link rel=`"stylesheet`" href=`"${prefix}server/offline-ui.css`" />")
        $lines.Add("    <script defer src=`"${prefix}server/offline-ui.js`"></script>")
        $lines.Add("    <link rel=`"stylesheet`" href=`"${prefix}mobile-overlay/mobile.css`" />")
    }
    $lines.Add("    <script defer src=`"${prefix}mobile-overlay/mobile-bridge.js`"></script>")
    $lines.Add($script:MarkerEnd)
    return ($lines -join "`r`n")
}

# 幂等注入：先删「标记块」与历史无标记标签，再插到 </head> 前
function Invoke-OverlayInjection {
    param([string]$RelPath, [bool]$FullShell)
    $file = Join-Path $script:WwwDir ($RelPath -replace '/', '\')
    if (-not (Test-Path -LiteralPath $file)) {
        Info "跳过注入（页面不存在）：$RelPath"
        return $false
    }
    $text = [System.IO.File]::ReadAllText($file, [System.Text.Encoding]::UTF8)
    $original = $text

    # 1) 删除带标记的旧注入块（跨行，非贪婪）
    $text = [System.Text.RegularExpressions.Regex]::Replace(
        $text,
        '(?s)\s*<!--\s*arthub-mobile-overlay:begin\s*-->.*?<!--\s*arthub-mobile-overlay:end\s*-->',
        ''
    )

    # 2) 删除历史版本注入过的单独标签（含上一版只有 mobile-bridge / mobile.css 的形态）
    $legacyPatterns = @(
        '(?m)^[ \t]*<script[^>]*\bsrc\s*=\s*"[^"]*mobile-bridge\.js"[^>]*>\s*</script>[ \t]*\r?\n?',
        '(?m)^[ \t]*<link[^>]*\bhref\s*=\s*"[^"]*mobile-overlay/mobile\.css"[^>]*/?>[ \t]*\r?\n?',
        '(?m)^[ \t]*<script[^>]*\bsrc\s*=\s*"[^"]*mobile-desktop-shell\.js"[^>]*>\s*</script>[ \t]*\r?\n?',
        '(?m)^[ \t]*<script[^>]*\bsrc\s*=\s*"[^"]*mobile-packs-service\.js"[^>]*>\s*</script>[ \t]*\r?\n?',
        '(?m)^[ \t]*<link[^>]*\bhref\s*=\s*"[^"]*server/offline-ui\.css"[^>]*/?>[ \t]*\r?\n?',
        '(?m)^[ \t]*<script[^>]*\bsrc\s*=\s*"[^"]*server/offline-ui\.js"[^>]*>\s*</script>[ \t]*\r?\n?'
    )
    foreach ($pattern in $legacyPatterns) {
        $text = [System.Text.RegularExpressions.Regex]::Replace($text, $pattern, '')
    }

    # 3) 插入到 </head> 之前
    $headClose = [System.Text.RegularExpressions.Regex]::Match(
        $text, '</head\s*>', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    )
    if (-not $headClose.Success) { Fail "无法在 $RelPath 中找到 </head>，注入失败。" }
    $block = Build-InjectBlock -RelPath $RelPath -FullShell $FullShell
    $before = $text.Substring(0, $headClose.Index).TrimEnd()
    $after = $text.Substring($headClose.Index)
    $newText = $before + "`r`n" + $block + "`r`n  " + $after

    if ($newText -ne $original) {
        [System.IO.File]::WriteAllText($file, $newText, [System.Text.UTF8Encoding]::new($false))
        return $true
    }
    return $false
}

function Run-Exe {
    param(
        [string]$Exe,
        [string[]]$Arguments,
        [string]$WorkDir = $script:ProjRoot,
        [int[]]$OkExit   = @(0)
    )
    Push-Location $WorkDir
    try {
        Write-Host ("  > {0} {1}" -f $Exe, ($Arguments -join ' ')) -ForegroundColor DarkGray
        & $Exe @Arguments
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($OkExit -notcontains $code) {
        Fail "命令执行失败（退出码 $code）：$Exe $($Arguments -join ' ')"
    }
    return $code
}

function Get-Sha256Hex {
    param([string]$Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $fs = [System.IO.File]::OpenRead($Path)
        try {
            $bytes = $sha.ComputeHash($fs)
        } finally { $fs.Dispose() }
    } finally { $sha.Dispose() }
    return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Get-Dir-Manifest {
    param([string]$Root, [string]$Filter = '*', [string[]]$ExcludeExt = @())
    if (-not (Test-Path -LiteralPath $Root)) { return @() }
    Get-ChildItem -LiteralPath $Root -Recurse -File -Filter $Filter -ErrorAction SilentlyContinue |
        Where-Object {
            $ext = $_.Extension.ToLowerInvariant()
            if ($ExcludeExt -contains $ext) { return $false }
            # 排除 www\ 目录自身（防止递归统计）
            if ($_.FullName -like (Join-Path $script:WwwDir '*')) { return $false }
            return $true
        } |
        ForEach-Object {
            $rel = $_.FullName.Substring($Root.Length).TrimStart('\','/')
            [pscustomobject]@{
                Path = $rel.Replace('\','/')
                Size = $_.Length
                Sha256 = (Get-Sha256Hex $_.FullName)
            }
        }
}

# ---------- 1. 校验源目录 ----------
if ($Probe) {
    Info "== Probe 模式：只报告差异，不修改任何文件 =="
} else {
    Info "== 开始同步 =="
}
if (-not $Source) {
    $Source = Join-Path (Split-Path -Parent $script:ProjRoot) 'desktop'
    if (-not $Source) {
        Fail "桌面上没有找到可用的 arthub* 源目录（需包含 app\index.html 与 server\offline-ui.js）。请用 -Source 显式指定。"
    }
    Info "未指定 -Source，已自动选择：$Source"
}
Info "桌面源目录：$Source"
Assert-Path $Source '桌面源目录'
$srcApp = Join-Path $Source 'app'
$srcSrv = Join-Path $Source 'server'
Assert-Path $srcApp '桌面源目录中的 app\'
Assert-Path $srcSrv '桌面源目录中的 server\'
$srcIndex = Join-Path $srcApp 'index.html'
Assert-Path $srcIndex '桌面源目录中的 app\index.html'

if ($Probe) {
    # 差异报告：对比桌面 app/ 与 www/ 文件名集合 + 是否已注入
    $srcFiles = Get-ChildItem -LiteralPath $srcApp -Recurse -File -ErrorAction SilentlyContinue
    $dstFiles = @()
    if (Test-Path -LiteralPath $script:WwwDir) {
        $dstFiles = Get-ChildItem -LiteralPath $script:WwwDir -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notlike (Join-Path $script:OverlayDir '*') }
    }
    $srcRel = $srcFiles | ForEach-Object { $_.FullName.Substring($srcApp.Length).TrimStart('\','/').Replace('\','/') }
    $dstRel = $dstFiles | ForEach-Object { $_.FullName.Substring($script:WwwDir.Length).TrimStart('\','/').Replace('\','/') }
    $onlySrc = $srcRel | Where-Object { $dstRel -notcontains $_ }
    $onlyDst = $dstRel | Where-Object { $srcRel -notcontains $_ -and $_ -notlike 'mobile-overlay/*' -and $_ -notlike 'server/*' }

    Write-Host ""
    Write-Host "== Probe 差异报告 ==" -ForegroundColor Cyan
    Write-Host ("桌面 app\ 文件数：{0}" -f $srcFiles.Count)
    Write-Host ("当前 www\ 文件数：{0}" -f $dstFiles.Count)
    if ($onlySrc) { Write-Host "仅在桌面存在（同步后会新增/更新）：" ; $onlySrc | ForEach-Object { Write-Host "  + $_" } }
    else          { Write-Host "桌面与 www 文件名完全对齐（无新增）。" }
    if ($onlyDst) { Write-Host "仅在 www 存在（可能是已删除的桌面文件或覆盖层产物）：" ; $onlyDst | ForEach-Object { Write-Host "  - $_" } }

    # 检查是否已注入（新标记块 + 各目标页面）
    if (Test-Path -LiteralPath $script:IndexPath) {
        $idx = Get-Content -LiteralPath $script:IndexPath -Raw
        $hasMarker = $idx.Contains('arthub-mobile-overlay:begin')
        $hasShell  = $idx.Contains('mobile-desktop-shell.js')
        $hasPacks  = $idx.Contains('mobile-packs-service.js')
        $hasUi     = $idx.Contains('server/offline-ui.js')
        $hasBridge = $idx.Contains('mobile-bridge.js')
        $hasCss    = $idx.Contains('mobile-overlay/mobile.css')
        Write-Host ("index.html 已注入标记块：{0}" -f ($(if($hasMarker){'是'}else{'否'})))
        Write-Host ("  desktop-shell={0}  packs-service={1}  offline-ui={2}  bridge={3}  css={4}" -f $hasShell,$hasPacks,$hasUi,$hasBridge,$hasCss)
    } else {
        Write-Host "www\index.html 不存在（尚未首次同步）。"
    }
    $probePages = @(Get-ChildItem -LiteralPath $script:WwwDir -Recurse -File -Filter *.html -ErrorAction SilentlyContinue |
        Where-Object { $script:InjectExcludeNames -notcontains $_.Name })
    foreach ($page in $probePages) {
        $rel = ($page.FullName.Substring($script:WwwDir.Length).TrimStart('\', '/')) -replace '\\', '/'
        $pageText = Get-Content -LiteralPath $page.FullName -Raw
        Write-Host ("{0}：已注入={1}" -f $rel, $(if($pageText.Contains('arthub-mobile-overlay:begin')){'是'}else{'否'}))
    }
    Write-Host ""
    Write-Host "Probe 结束，未改动任何文件。" -ForegroundColor Green
    return
}

# ---------- 2. rodocopy 镜像 ----------
if (-not (Test-Path -LiteralPath $script:WwwDir)) {
    New-Item -ItemType Directory -Path $script:WwwDir -Force | Out-Null
}
$srvDst = Join-Path $script:WwwDir 'server'

Info "镜像 app\ 到 www\ ..."
# /MIR = 镜像（删除目标中已不存在的项），/XD 排除，/XF 排除 exe/dll，/NFL /NDL 减少日志，/NJH /NJS 精简头尾
$args1 = @(
    "`"$srcApp`"", "`"$script:WwwDir`"",
    '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1',
    '/XF', '*.exe', '*.dll', '*.pdb', '*.so', '*.a',
    '/XD', "$script:OverlayDir", "$srvDst"
)
Run-Exe -Exe 'robocopy.exe' -Arguments $args1 -OkExit @(0,1,2,3,4,5,6,7)
Ok "app\ 镜像完成"

Info "镜像 server\ 到 www\server\ ..."
$args2 = @(
    "`"$srcSrv`"", "`"$srvDst`"",
    '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1',
    '/XF', '*.exe', '*.dll', '*.pdb', '*.so', '*.a'
)
Run-Exe -Exe 'robocopy.exe' -Arguments $args2 -OkExit @(0,1,2,3,4,5,6,7)
Ok "server\ 镜像完成"

# ---------- 3. 叠加覆盖层 ----------
Assert-Path $script:OverlayDir '覆盖层目录 mobile-overlay\'
$overlayFiles = Get-ChildItem -LiteralPath $script:OverlayDir -Recurse -File -ErrorAction SilentlyContinue
$overlayDstRoot = Join-Path $script:WwwDir 'mobile-overlay'
if (-not (Test-Path -LiteralPath $overlayDstRoot)) {
    New-Item -ItemType Directory -Path $overlayDstRoot -Force | Out-Null
}
Info "叠加 mobile-overlay\ 到 www\mobile-overlay\ ..."
foreach ($f in $overlayFiles) {
    $rel = $f.FullName.Substring($script:OverlayDir.Length).TrimStart('\','/')
    $dst = Join-Path $overlayDstRoot $rel
    $dstDir = Split-Path -Parent $dst
    if (-not (Test-Path -LiteralPath $dstDir)) {
        New-Item -ItemType Directory -Path $dstDir -Force | Out-Null
    }
    Copy-Item -LiteralPath $f.FullName -Destination $dst -Force
}
Ok ("覆盖层叠加完成，共 {0} 个文件" -f $overlayFiles.Count)

# ---------- 4. 幂等注入（顶栏 + 会 fetch('/__packs') 的 iframe 页面） ----------
# 覆盖层文件必须齐全，否则注入后运行时会 404
foreach ($overlayFile in @('mobile-desktop-shell.js', 'mobile-packs-service.js', 'mobile-bridge.js', 'mobile.css')) {
    Assert-Path (Join-Path $script:OverlayDir $overlayFile) "覆盖层文件 $overlayFile"
}
Assert-Path $script:IndexPath 'www\index.html（同步后）'
$injectedPages = @()
$htmlPages = @(Get-ChildItem -LiteralPath $script:WwwDir -Recurse -File -Filter *.html -ErrorAction SilentlyContinue |
    Where-Object { $script:InjectExcludeNames -notcontains $_.Name })
if (-not $htmlPages.Count) { Fail "www 下没有找到任何 HTML 页面，无法注入覆盖层。" }
foreach ($page in $htmlPages) {
    $rel = ($page.FullName.Substring($script:WwwDir.Length).TrimStart('\', '/')) -replace '\\', '/'
    $isIndex = ($rel -eq 'index.html')
    $changed = Invoke-OverlayInjection -RelPath $rel -FullShell $isIndex
    if ($changed) {
        Ok "$rel 覆盖层引用已注入"
        $injectedPages += $rel
    } else {
        Info "$rel 已包含最新注入，无需修改（幂等）"
    }
}

# ---------- 5. 首次依赖安装 / 平台初始化 ----------
$nodeModules = Join-Path $ProjRoot 'node_modules'
if (-not (Test-Path -LiteralPath $nodeModules)) {
    Info "首次同步：npm install ..."
    Run-Exe -Exe 'npm.cmd' -Arguments @('install', '--no-audit', '--no-fund')
    Ok "npm install 完成"
} else {
    Info "node_modules 已存在，跳过 npm install"
}

$androidDir = Join-Path $ProjRoot 'android'
if (-not (Test-Path -LiteralPath $androidDir)) {
    Info "首次同步：npx cap add android ..."
    Run-Exe -Exe 'npx.cmd' -Arguments @('cap', 'add', 'android')
    Ok "Android 平台已添加"
} else {
    Info "android\ 已存在，跳过 cap add"
}

Info "npx cap sync android ..."
Run-Exe -Exe 'npx.cmd' -Arguments @('cap', 'sync', 'android')
Ok "cap sync 完成"

# ---------- 6. 可选构建 debug APK ----------
$apkPath = $null
if ($Build) {
    $gradlew = Join-Path $androidDir 'gradlew.bat'
    Assert-Path $gradlew 'android\gradlew.bat'
    Info "构建 debug APK ..."
    Run-Exe -Exe $gradlew -Arguments @('assembleOriginalDebug') -WorkDir $androidDir
    $apkRel = 'app\build\outputs\apk\original\debug\app-original-debug.apk'
    $candidate = Get-ChildItem -LiteralPath (Join-Path (Join-Path (Join-Path $androidDir 'app') 'build\outputs\apk\original\debug') '') -Filter '*.apk' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($candidate) {
        $apkPath = $candidate.FullName
        Ok "APK 输出：$apkPath"
    } else {
        Fail "构建命令返回成功，但未在 android\app\build\outputs\apk\original\debug 找到 APK。"
    }
}

# 构建成功后把产物复制到工程根目录固定名称，便于直接安装/分发
$apkCopyPath = $null
if ($apkPath) {
    $apkCopyPath = Join-Path $script:ProjRoot 'ArtHub-mobile-debug.apk'
    Copy-Item -LiteralPath $apkPath -Destination $apkCopyPath -Force
    Ok "APK 已复制到：$apkCopyPath"
}

# ---------- 7. sync-report.json ----------
Info "生成 sync-report.json ..."
$appManifest = Get-Dir-Manifest -Root $srcApp -ExcludeExt @('.exe','.dll','.pdb')
$srvManifest = Get-Dir-Manifest -Root $srcSrv -ExcludeExt @('.exe','.dll','.pdb')
$manifestAll = @($appManifest) + ($srvManifest | ForEach-Object {
    [pscustomobject]@{
        Path   = ('server/' + $_.Path)
        Size   = $_.Size
        Sha256 = $_.Sha256
    }
})
$manifestAll = $manifestAll | Sort-Object Path
$aggregate = ($manifestAll | ForEach-Object { $_.Path + ':' + $_.Sha256 }) -join "`n"
$aggSha = ''
if ($aggregate) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($aggregate)
        $aggSha = (($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') }) -join '')
    } finally { $sha.Dispose() }
}

$versionTag = ''
$pkgJson = Join-Path $ProjRoot 'package.json'
# 尝试从桌面源找到版本线索（只读、仅读取 app/manifest.webmanifest 或 package.json，找不到就算了）
$candidates = @(
    (Join-Path $srcApp 'manifest.webmanifest'),
    (Join-Path $Source 'package.json')
)
foreach ($c in $candidates) {
    if (Test-Path -LiteralPath $c) {
        try {
            $raw = Get-Content -LiteralPath $c -Raw -Encoding UTF8
            if ($raw -match '"version"\s*:\s*"([^"]+)"') { $versionTag = $Matches[1]; break }
        } catch {}
    }
    if (-not $versionTag -and (Test-Path -LiteralPath $c)) {
        try {
            $raw = Get-Content -LiteralPath $c -Raw -Encoding UTF8
            if ($raw -match 'v=([0-9A-Za-z\-]+)') { $versionTag = $Matches[1]; break }
        } catch {}
    }
}

$report = [pscustomobject]@{
    syncedAt              = (Get-Date).ToString('o')
    sourceDir             = $Source
    projectRoot           = $ProjRoot
    injectedPages         = $injectedPages
    sourceAppFileCount    = $appManifest.Count
    sourceServerFileCount = $srvManifest.Count
    sourceTotalFiles      = $manifestAll.Count
    sourceVersionTag      = $versionTag
    manifestSha256        = $aggSha
    manifest              = $manifestAll
    buildApk              = $(if ($apkPath) { $apkPath } else { $null })
    apkCopy               = $(if ($apkCopyPath) { $apkCopyPath } else { $null })
}
$reportJson = $report | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($script:ReportPath, $reportJson, [System.Text.UTF8Encoding]::new($false))
Ok "sync-report.json 已写出：$script:ReportPath"

Write-Host ""
Write-Host "==== 同步完成 ====" -ForegroundColor Green
Write-Host ("源文件数：app={0}  server={1}  合计={2}" -f $appManifest.Count, $srvManifest.Count, $manifestAll.Count)
if ($versionTag)    { Write-Host ("桌面版本标记：{0}" -f $versionTag) }
if ($aggSha)        { Write-Host ("清单摘要 SHA-256：{0}" -f $aggSha) }
if ($injectedPages.Count) { Write-Host ("本次注入页面：{0}" -f ($injectedPages -join '、')) }
if ($apkPath)       { Write-Host ("Debug APK：{0}" -f $apkPath) -ForegroundColor Yellow }
if ($apkCopyPath)   { Write-Host ("APK 副本：{0}" -f $apkCopyPath) -ForegroundColor Yellow }
Write-Host "如需安装 APK：adb install -r `"<上面 APK 路径>`""
