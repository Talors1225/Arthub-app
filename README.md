<div align="center">

<img src="desktop/app/common/web-icons/arthub-icon.svg" alt="ArtHub Logo" width="84" height="84" />

# ArtHub

**本地离线 Spine / Live2D 动态立绘预览、互动与导出工具（电脑端 & 移动端）**

[![Version](https://img.shields.io/badge/版本-v1.0_正式版-f2a663?style=flat-square)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Windows](https://img.shields.io/badge/Windows-x64-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Mobile](https://img.shields.io/badge/Android_%2F_鸿蒙-APK-3DDC84?style=flat-square&logo=android&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Offline](https://img.shields.io/badge/隐私-默认纯离线零联网-2ea44f?style=flat-square)](#内置更新与离线隐私)
[![License](https://img.shields.io/badge/协议-非商用开源-8957e5?style=flat-square)](LICENSE)
[![Afdian](https://img.shields.io/badge/爱发电-支持作者-946ce6?style=flat-square)](https://afdian.com/a/talors)

**简体中文** · [English](README.en.md)

[快速下载](#快速下载) · [完整功能一览](#完整功能一览) · [界面预览](#界面预览与演示) · [内置更新](#内置更新与离线隐私) · [赞助支持](#支持项目)

</div>

---

## 快速下载

前往 [Releases v1.0 正式版](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0) 下载对应安装包：

| 平台 | 文件名 | 适用设备 | 说明 |
| --- | --- | --- | --- |
| **电脑端** | `arthub-desktop-1.0.zip` | Windows 10 / 11 (x64) | 解压后运行 `ArtHub.exe`（移动时请保留整个文件夹） |
| **移动端** | `arthub-mobile-1.0.apk` | 安卓手机 / 平板、支持 APK 的鸿蒙设备 | 竖屏与横屏全适配；旧正式版直接**覆盖安装**不丢资源（不支持 iOS） |

> **说明**：程序本身不包含任何第三方模型、图片或音频素材，所有内容均由用户在本地导入管理。

---

## 完整功能一览

| 模块 | 主要能力 |
| --- | --- |
| **本地资源库管理** | 支持文件夹 / ZIP 一键导入，自动识别 Spine 与 Live2D 目录结构；提供「全部 / 收藏 / 最近」分类、快捷搜索、自定义封面裁切与继续上次浏览。 |
| **播放与动作控制** | 自由切换骨骼动作与皮肤，支持播放暂停、倍速调节、循环播放与入场演出控制；帧率上限与后台自动暂停可在设置中按需调整。 |
| **部件与层级显隐** | 按可见区域加载部件列表，支持按名称搜索与一键显隐任意骨骼插槽或图层，方便观察细节或自定义展示组合。 |
| **触摸与多阶段互动** | 支持点击、长按、拖拽等多阶段手势互动；提供「不提示 / 点提示 / 详细提示」三档互动提示；互动状态下同样支持双指缩放与拖动。 |
| **声音与舞台字幕** | 支持按台词、编号、名称与分类检索语音，提供独立音量与环境音/BGM 开关，以及可自由开关的舞台字幕。 |
| **画面后期与粒子特效** | 整合画幅取景、自定义背景、12 种滤镜预设与手动调色、10 种实时 Canvas 粒子特效（星屑、飘雪、樱花瓣、萤火、余烬等）以及自定义图片叠加。 |
| **高清导出与贴图替换** | 支持高清 PNG 截图与 MP4 / WebM 视频导出（自动匹配可用编码并显示保存路径）；支持本地贴图无损替换与一键恢复原贴图。 |
| **沉浸模式与跨端适配** | 沉浸模式下退出按钮自动隐藏（移动鼠标或轻触浮现）；电脑端自动记忆窗口位置与全屏状态；移动端针对竖屏与横屏分别定制紧凑交互布局。 |
| **设置备份与存储管理** | 支持全部偏好设置的 JSON 导入/导出备份与一键恢复默认；移动端提供导入存储占用统计与一键清理临时文件。 |

---

## 界面预览与演示

<div align="center">
  <img src="docs/media/demo-effects.gif" alt="ArtHub 实时舞台与画面后期演示" width="760" />
</div>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/desktop-home.png" alt="桌面端资源库首页" /><br />
      <sub><b>本地资源库</b> · 暗色顶栏、一键导入与多库管理</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/desktop-viewer.png" alt="桌面端观赏舞台" /><br />
      <sub><b>桌面端舞台</b> · 紧凑毛玻璃侧栏与实时后期调节</sub>
    </td>
  </tr>
  <tr>
    <td width="35%" align="center">
      <img src="docs/media/mobile-portrait.png" alt="移动端竖屏适配" width="230" /><br />
      <sub><b>移动端竖屏</b> · 紧凑底栏与自适应浮层</sub>
    </td>
    <td width="65%" align="center">
      <img src="docs/media/mobile-landscape.png" alt="移动端横屏适配" /><br />
      <sub><b>移动端横屏</b> · 等比例右侧功能栏，最大化观赏视野</sub>
    </td>
  </tr>
</table>

---

## 内置更新与离线隐私

- **默认纯离线零联网**：程序默认不发起任何外网请求，保护隐私且无网络依赖。
- **独立「软件更新」设置页**：在 **「应用设置 → 软件更新」** 中可手动点击 **「检查更新」**，或按需开启「启动时自动检查更新」。
- **秒级前端热更新 + 安全回滚**：界面与脚本修复仅需下载约 1~2 MB 热更新包即可生效，无需重装且不影响已导入资源；所有更新包均强制校验 **SHA-256**，并随时支持一键 **「恢复内置版本」**。

---

## 支持项目

ArtHub **完全免费开源，不设任何付费会员或收费功能**。如果本工具对你有帮助，欢迎通过爱发电请作者喝杯咖啡，支持项目持续维护与托管开销：

<div align="center">

[![爱发电支持](https://img.shields.io/badge/爱发电_AFDIAN-请作者喝杯咖啡-946ce6?style=for-the-badge)](https://afdian.com/a/talors)

</div>

---

## 开源协议与免责声明

- 本项目源码采用 **[PolyForm Noncommercial 1.0.0](LICENSE)** 协议发布：**欢迎个人免费学习、使用与改进，严禁任何形式的商业售卖、倒卖或闭源商用**。
- ArtHub 仅作为本地预览与导出工具，不含任何第三方素材。用户导入的所有资源均归其原权利人所有，请仅用于个人学习研究与合法授权用途，勿用于侵权传播或商业牟利。
