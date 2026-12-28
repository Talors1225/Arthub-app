<div align="center">

<img src="desktop/app/common/web-icons/arthub-icon.svg" alt="ArtHub Logo" width="84" height="84" />

# ArtHub

**Offline-First Local Spine & Live2D Viewer, Interaction Studio, and Exporter (Desktop & Mobile)**

[![Version](https://img.shields.io/badge/Release-v1.0-f2a663?style=flat-square)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Windows](https://img.shields.io/badge/Windows-x64-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Mobile](https://img.shields.io/badge/Android_%2F_HarmonyOS-APK-3DDC84?style=flat-square&logo=android&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Offline](https://img.shields.io/badge/Privacy-100%25_Offline_by_Default-2ea44f?style=flat-square)](#built-in-updater--offline-privacy)
[![License](https://img.shields.io/badge/License-PolyForm_Noncommercial_1.0-8957e5?style=flat-square)](LICENSE)
[![Afdian](https://img.shields.io/badge/Support-Afdian-946ce6?style=flat-square)](https://afdian.com/a/talors)

[简体中文](README.md) · **English**

[Download](#quick-download) · [Previews](#demo--screenshots) · [Features](#key-features) · [Built-in Updater](#built-in-updater--offline-privacy) · [Support](#support-the-project)

</div>

---

## Quick Download

Grab the official **v1.0** release binaries from [Releases v1.0](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0):

| Platform | Package | Supported Devices | Notes |
| --- | --- | --- | --- |
| **Desktop** | `arthub-desktop-1.0.zip` | Windows 10 / 11 (x64) | Extract the full folder and launch `ArtHub.exe` |
| **Mobile** | `arthub-mobile-1.0.apk` | Android phones/tablets & APK-compatible HarmonyOS devices | Full portrait & landscape layouts; overwrite-install preserves libraries (iOS not supported) |

> **Note**: ArtHub does **not** bundle any third-party models, artwork, or audio. All assets are imported locally by the user.

---

## Demo & Screenshots

### Live Filter Presets & Real-Time Particle Effects

<div align="center">
  <img src="docs/media/demo-effects.gif" alt="ArtHub Filter Presets and Particle Effects Demo" width="760" />
</div>

### Desktop Experience

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/desktop-home.png" alt="Desktop Library Home" /><br />
      <sub><b>Local Library Home</b> · Clean dark top bar, one-click import & favorites</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/desktop-viewer.png" alt="Desktop Viewer and Filters" /><br />
      <sub><b>Frosted-Glass Stage</b> · 12 filter presets & 10 real-time particle effects</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/media/desktop-updater.png" alt="Settings and Built-in Updater" width="72%" /><br />
      <sub><b>Settings & Built-in OTA Updater</b> · Zero external requests by default, SHA-256 verified hot updates & rollback</sub>
    </td>
  </tr>
</table>

### Mobile Portrait & Landscape

<table>
  <tr>
    <td width="35%" align="center">
      <img src="docs/media/mobile-portrait.png" alt="Mobile Portrait UI" width="240" /><br />
      <sub><b>Portrait</b> · Compact bottom bar & adaptive floating inspector</sub>
    </td>
    <td width="65%" align="center">
      <img src="docs/media/mobile-landscape.png" alt="Mobile Landscape UI" /><br />
      <sub><b>Landscape</b> · Evenly proportioned right rail maximizing stage viewport</sub>
    </td>
  </tr>
</table>

---

## Key Features

- **Dual-Engine & Interactive Gestures**: Native support for local **Spine** and **Live2D** asset folders/ZIPs, including pan/zoom (even during interaction mode) and tap/drag/hold multi-stage interactions.
- **Post-Processing & Particle FX**: Includes **12 filter presets** (Original, Vivid, Soft Bloom, Cinematic Dark, Warm Dream, Anime Clear, Cyber Neon, Vintage Film, Cool Moonlight, Sunset Glow, Soft Mist, Grayscale) and **10 real-time Canvas particle effects** (Stardust, Snow, Sakura Petals, Bubbles, Fireflies, Embers, Rain, Autumn Leaves, Hearts, etc.).
- **High-Res Export & Texture Modding**: Export crisp PNG snapshots and MP4 / WebM videos; supports non-destructive local texture replacement, slot/part visibility toggles, searchable voice lines, and stage subtitle toggles.
- **Immersive Mode & Window Memory**: Auto-hiding exit button in immersive mode (reveals on pointer/touch movement); Desktop remembers window bounds and fullscreen state across restarts.
- **Cross-Device Polish**: Compact frosted-glass desktop rail and dedicated portrait/landscape mobile layouts.

---

## Built-in Updater & Offline Privacy

- **Zero External Requests by Default**: ArtHub stays 100% offline unless you manually check for updates or opt in to startup checks.
- **Instant Web Hot-Updates (OTA)**: Open **Settings → About & Updates** and click **Check for Updates**. Frontend/UI fixes download a lightweight ~1–2 MB patch without reinstalling or touching your imported libraries.
- **Integrity & Rollback**: Every update package is strictly **SHA-256 verified** before applying, with a one-click **Restore Built-in Version** rollback button.

---

## Support the Project

ArtHub is **100% free and open-source** with no paywalls, memberships, or locked features. If you enjoy using it and would like to support ongoing maintenance and hosting costs, you can sponsor the project on Afdian:

<div align="center">

[![Support on Afdian](https://img.shields.io/badge/AFDIAN-Support_ArtHub-946ce6?style=for-the-badge)](https://afdian.com/a/talors)

</div>

---

## License & Disclaimer

- Released under the **[PolyForm Noncommercial 1.0.0](LICENSE)** license: **free for personal, non-commercial use, study, and modification; commercial sale, resale, or commercial redistribution is strictly prohibited**.
- ArtHub is solely a local preview and export utility and includes no third-party assets. All user-imported models, images, and audio remain the property of their respective rights holders.
