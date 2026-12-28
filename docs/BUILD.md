# 从源码构建 ArtHub / Build From Source

本文档说明如何在任意干净环境中从本仓库源码独立构建 **Windows 电脑端** 与 **移动端 APK**，无需任何作者本机私有目录或历史安装包。

---

## 一、构建 Windows 电脑端（`ArtHub.exe`）

### 环境要求
- Windows 10 / 11 (x64)
- .NET Framework 4.x（Windows 自带 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`）
- Node.js 18+（仅用于编译旧版 WebView 兼容 CSS，可选）
- **Microsoft.Web.WebView2** 运行时 DLL：从 NuGet 获取 `Microsoft.Web.WebView2` 包，提取其中的：
  - `Microsoft.Web.WebView2.Core.dll`
  - `Microsoft.Web.WebView2.WinForms.dll`
  - `runtimes/win-x64/native/WebView2Loader.dll`

### 构建步骤
1. 将上述 3 个 WebView2 DLL 放入一个目录（例如 `.\webview2-sdk\`）。
2. 编译 `ArtHub.exe`：
   ```powershell
   $csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
   $csFiles = Get-ChildItem .\win-src -Filter *.cs | Select-Object -ExpandProperty FullName
   & $csc /nologo /target:winexe /platform:x64 /optimize+ /out:.\dist\ArtHub.exe `
     /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
     /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll `
     /r:.\webview2-sdk\Microsoft.Web.WebView2.Core.dll `
     /r:.\webview2-sdk\Microsoft.Web.WebView2.WinForms.dll `
     $csFiles
   ```
3. 将 `desktop\app\`、`desktop\server\` 与上述 3 个 WebView2 DLL 一并复制到 `.\dist\` 目录，双击 `.\dist\ArtHub.exe` 即可运行。

---

## 二、构建移动端（APK）

### 环境要求
- Node.js 18+ 与 npm
- JDK 17
- Android SDK（`compileSdk 34` / `build-tools 34.x`，设置 `ANDROID_HOME` 环境变量）

### 构建步骤
1. 将桌面前端资源同步到 `mobile\www\` 并注入移动端覆盖层：
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\mobile\scripts\sync-from-desktop.ps1 -Source .\desktop
   ```
2. 使用 Gradle 编译 Debug 或 Release APK：
   ```powershell
   cd .\mobile\android
   .\gradlew.bat assembleOriginalDebug
   # 若需签名 Release 包，请在 gradle.properties 或本地签名配置中提供您自己的 keystore 后执行：
   # .\gradlew.bat assembleOriginalRelease
   ```
3. 编译产物位于 `mobile\android\app\build\outputs\apk\original\`。

---

## 三、生成前端热更新包（可选）

如果您自建更新源，可使用内置打包脚本一键生成双端通用热更新包与 `update.json`：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\pack-ota-release.ps1 `
  -WebVersion "20261229.1" `
  -Notes @("自定义更新说明")
```
