<div align="center">

<img src="desktop/app/common/web-icons/arthub-icon.svg" alt="ArtHub Logo" width="84" height="84" />

# ArtHub

**本地离线 Spine / Live2D 动态立绘预览、互动与导出工具（电脑端 & 移动端）**

[![Version](https://img.shields.io/badge/版本-v1.0_正式版-f2a663?style=flat-square)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Windows](https://img.shields.io/badge/Windows-x64-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Mobile](https://img.shields.io/badge/Android_%2F_鸿蒙-APK-3DDC84?style=flat-square&logo=android&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Offline](https://img.shields.io/badge/隐私-默认纯离线零联网-2ea44f?style=flat-square)](#内置更新与纯离线隐私)
[![License](https://img.shields.io/badge/协议-非商用开源-8957e5?style=flat-square)](LICENSE)
[![Afdian](https://img.shields.io/badge/爱发电-支持作者-946ce6?style=flat-square)](https://afdian.com/a/talors)

**简体中文** · [English](README.en.md)

[快速下载](#快速下载) · [动态演示](#动态演示与界面预览) · [核心特性](#核心特性) · [内置更新](#内置更新与纯离线隐私) · [赞助支持](#支持项目)

</div>

---

## 快速下载

前往 [Releases v1.0 正式版](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0) 获取对应平台的安装包：

| 平台 | 文件名 | 适用设备 | 说明 |
| --- | --- | --- | --- |
| **电脑端** | `arthub-desktop-1.0.zip` | Windows 10 / 11 (x64) | 解压后直接运行 `ArtHub.exe`（需保留完整目录） |
| **移动端** | `arthub-mobile-1.0.apk` | 安卓手机 / 平板、支持 APK 的鸿蒙设备 | 竖屏与横屏全适配；旧正式版可直接**覆盖安装**，不丢资源（不支持 iOS） |

> 提示：程序本身**不包含任何第三方模型、图像或音频素材**，所有资源均由用户在本地自行导入。

---

## 动态演示与界面预览

### 滤镜预设与实时粒子特效演示

<div align="center">
  <img src="docs/media/demo-effects.gif" alt="ArtHub 滤镜与粒子特效实时演示" width="760" />
</div>

### 桌面端界面

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/desktop-home.png" alt="桌面端资源库首页" /><br />
      <sub><b>本地资源库首页</b> · 极简暗色顶栏、一键导入与收藏管理</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/desktop-viewer.png" alt="桌面端观赏与画面滤镜" /><br />
      <sub><b>毛玻璃观赏舞台</b> · 12 种滤镜预设 + 10 种实时粒子特效</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/media/desktop-updater.png" alt="设置与内置热更新" width="72%" /><br />
      <sub><b>应用设置与内置更新</b> · 默认纯离线零联网，按需一键热更新与版本回滚</sub>
    </td>
  </tr>
</table>

### 移动端竖屏 & 横屏全适配

<table>
  <tr>
    <td width="35%" align="center">
      <img src="docs/media/mobile-portrait.png" alt="移动端竖屏适配" width="240" /><br />
      <sub><b>手机竖屏</b> · 紧凑底部工具栏与自适应浮层</sub>
    </td>
    <td width="65%" align="center">
      <img src="docs/media/mobile-landscape.png" alt="移动端横屏适配" /><br />
      <sub><b>手机 / 平板横屏</b> · 等比例右侧功能栏，最大化舞台视野</sub>
    </td>
  </tr>
</table>

---

## 核心特性

- **双引擎与手势互动**：原生支持 **Spine** 与 **Live2D** 本地资源包（文件夹 / ZIP），支持单指拖动、滚轮/双指缩放以及点击/长按/拖拽多阶段互动。
- **画面后期与粒子特效**：内置 **12 种滤镜预设**（原图、鲜艳、柔和泛光、电影暗调、梦幻暖调、日系通透、赛博霓虹、复古胶片、清冷月光、落日余晖、柔美粉雾、灰度检查）与 **10 种实时 Canvas 粒子特效**（星屑、飘雪、樱花瓣、漂浮气泡、萤火、余烬火星、细雨、秋日落叶、爱心微光等），支持画幅与背景自由调节。
- **高清导出与贴图替换**：支持高清 PNG 截图与 MP4 / WebM 视频导出；内置本地贴图无损替换、部件显隐控制、语音检索与舞台字幕开关。
- **沉浸观赏体验**：沉浸模式下自动隐藏退出按钮，移动鼠标或轻触屏幕时浮现；电脑端自动记忆窗口位置与全屏状态。
- **双端统一设计**：桌面端紧凑毛玻璃侧边栏 + 移动端竖屏/横屏独立响应式布局。

---

## 内置更新与纯离线隐私

- **默认纯离线零联网**：启动与日常使用不发起任何外网请求。
- **前端热更新（秒级升级）**：在 **「设置 → 关于与帮助」** 中点击 **「检查更新」**（或自主开启「启动时自动检查更新」），前端脚本与界面修复仅需下载约 1~2 MB 热更新包，无需重装、不影响已导入资源。
- **安全与回滚**：所有更新包均强制校验 **SHA-256**，热更新生效后可随时点击 **「恢复内置版本」** 一键回退。

---

## 支持项目

ArtHub **完全免费开源，不设任何付费功能、会员或权限门槛**。如果这个工具对你有帮助，欢迎通过爱发电请作者喝杯咖啡，支持项目持续维护与更新服务开销：

<div align="center">

[![爱发电支持](https://img.shields.io/badge/爱发电_AFDIAN-请作者喝杯咖啡-946ce6?style=for-the-badge)](https://afdian.com/a/talors)

</div>

---

## 开源协议与免责声明

- 本项目源码采用 **[PolyForm Noncommercial 1.0.0](LICENSE)** 协议发布：**欢迎个人免费学习、使用与改进，严禁任何形式的商业售卖、倒卖或闭源商用**。
- ArtHub 仅作为本地预览与导出工具，程序本身不含任何第三方游戏素材。用户在本地导入的所有模型、图像、音频等资产均归其原权利人所有，请仅用于个人学习研究与合法授权用途，勿用于侵权传播或商业牟利。
