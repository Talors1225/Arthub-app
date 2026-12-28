<div align="center">

<img src="desktop/app/common/web-icons/arthub-icon.svg" alt="ArtHub Logo" width="84" height="84" />

# ArtHub

**Offline-First Local Spine & Live2D Viewer, Interaction Studio, and Exporter (Desktop & Mobile)**

[![Version](https://img.shields.io/badge/Release-v1.0-f2a663?style=flat-square)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Windows](https://img.shields.io/badge/Windows-x64-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Mobile](https://img.shields.io/badge/Android_%2F_HarmonyOS-APK-3DDC84?style=flat-square&logo=android&logoColor=white)](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0)
[![Offline](https://img.shields.io/badge/Privacy-100%25_Offline_by_Default-2ea44f?style=flat-square)](#built-in-updater--offline-privacy)
[![License](https://img.shields.io/badge/License-Source--Available_Noncommercial-8957e5?style=flat-square)](LICENSE)
[![Afdian](https://img.shields.io/badge/Support-Afdian-946ce6?style=flat-square)](https://afdian.com/a/talors)

[简体中文](README.md) · **English**

[Download](#quick-download) · [Features](#feature-overview) · [Previews](#previews--demo) · [Changelog](CHANGELOG.md) · [Build Guide](docs/BUILD.md) · [Support](#support-the-project)

</div>

---

## Quick Download

Download the official **v1.0** release from [Releases v1.0](https://github.com/Talors1225/Arthub-app/releases/tag/v1.0):

| Platform | Package | Supported Devices | Notes |
| --- | --- | --- | --- |
| **Desktop** | `arthub-desktop-1.0.zip` | Windows 10 / 11 (x64) | Extract the full directory and run `ArtHub.exe` |
| **Mobile** | `arthub-mobile-1.0.apk` | Android phones/tablets & APK-compatible HarmonyOS devices | Portrait & landscape layouts; overwrite-install preserves libraries (iOS not supported) |

> **Note**: ArtHub bundles **no** third-party models, artwork, or audio. All assets are imported locally by the user.

---

## Feature Overview

| Module | Capabilities |
| --- | --- |
| **Local Library Management** | One-click folder/ZIP import with automatic Spine & Live2D detection; All / Favorites / Recent filters, quick search, custom thumbnail cropping, and resume-last-viewed. |
| **Playback & Animation** | Switch animations and skins freely; play/pause, speed control, loop toggle, intro playback, configurable FPS limit, and auto-pause in background. |
| **Parts & Slot Visibility** | Virtualized part list with instant search and per-slot/layer visibility toggles for inspecting details or customizing outfits. |
| **Touch & Multi-Stage Interaction** | Supports tap, long-press, and drag gestures across multi-stage interactions; 3 hint modes (Hidden / Dots / Detailed); full pinch-to-zoom & pan even while interacting. |
| **Audio & Stage Subtitles** | Search voice lines by transcript, ID, name, or category; independent voice/BGM/ambient volume controls and toggleable stage subtitles. |
| **Post-Processing & Particle FX** | Unified framing & custom backgrounds, 12 color filter presets + manual grading, 10 real-time Canvas particle effects (stardust, snow, sakura, fireflies, embers, etc.), and image overlays. |
| **Export & Texture Modding** | High-resolution PNG snapshots and MP4 / WebM video recording with saved-path feedback; non-destructive local texture replacement with instant reset. |
| **Immersive & Cross-Device UI** | Auto-hiding immersive exit button (reveals on pointer/touch), remembered window bounds & fullscreen state on Desktop, and dedicated portrait/landscape layouts on Mobile. |
| **Backup & Storage Tools** | Export/import all preferences as JSON and reset to defaults; Mobile includes imported storage stats and one-click temporary file cleanup. |

---

## Previews & Demo

Play the jump animation, tap the figure’s hand to make it wave, then play a voice line with subtitles.

<p align="center">
  <a href="docs/media/tour-demo.gif"><img src="docs/media/tour-demo.gif" width="100%" alt="Motion, interaction and subtitles with the stick figure" /></a>
</p>

### Managing libraries

<table>
  <tr>
    <td width="50%" align="center">
      <a href="docs/media/tour-home.png"><img src="docs/media/tour-home.png" width="100%" alt="Home · Manage libraries and switch views" /></a><br />
      <b>Home</b> · Manage libraries and switch views
    </td>
    <td width="50%" align="center">
      <a href="docs/media/tour-library.png"><img src="docs/media/tour-library.png" width="100%" alt="Library · Sort models and generate thumbnails" /></a><br />
      <b>Library</b> · Sort models and generate thumbnails
    </td>
  </tr>
</table>

### Viewer controls

<table>
  <tr>
    <td width="50%" align="center">
      <a href="docs/media/tour-playback.png"><img src="docs/media/tour-playback.png" width="100%" alt="Playback · Choose a motion, speed and loop mode" /></a><br />
      <b>Playback</b> · Choose a motion, speed and loop mode
    </td>
    <td width="50%" align="center">
      <a href="docs/media/tour-parts.png"><img src="docs/media/tour-parts.png" width="100%" alt="Parts · Show or hide individual layers" /></a><br />
      <b>Parts</b> · Show or hide individual layers
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="docs/media/tour-interact.png"><img src="docs/media/tour-interact.png" width="100%" alt="Interaction · Find hotspots and trigger actions" /></a><br />
      <b>Interaction</b> · Find hotspots and trigger actions
    </td>
    <td width="50%" align="center">
      <a href="docs/media/tour-voice.png"><img src="docs/media/tour-voice.png" width="100%" alt="Audio · Play a line with subtitles" /></a><br />
      <b>Audio</b> · Play a line with subtitles
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="docs/media/tour-picture.png"><img src="docs/media/tour-picture.png" width="100%" alt="Picture · Set the frame and enable transparency" /></a><br />
      <b>Picture</b> · Set the frame and enable transparency
    </td>
    <td width="50%" align="center">
      <a href="docs/media/tour-export.png"><img src="docs/media/tour-export.png" width="100%" alt="Export · Choose a format and check file size" /></a><br />
      <b>Export</b> · Choose a format and check file size
    </td>
  </tr>
</table>

### Mobile layouts

Switch tools along the bottom in portrait or open a panel on the right in landscape.

<table>
  <tr>
    <td width="31%" align="center" valign="middle">
      <a href="docs/media/tour-portrait.png"><img src="docs/media/tour-portrait.png" width="100%" alt="Portrait viewer with bottom toolbar" /></a>
    </td>
    <td width="69%" align="center" valign="middle">
      <a href="docs/media/tour-landscape.png"><img src="docs/media/tour-landscape.png" width="100%" alt="Landscape viewer with right toolbar" /></a><br />
      <a href="docs/media/tour-landscape-tool.png"><img src="docs/media/tour-landscape-tool.png" width="100%" alt="Landscape interaction panel with hotspots" /></a>
    </td>
  </tr>
</table>

The previews use an original Spine model and sample data. Mobile views were captured using touch emulation in a browser.

---

## Built-in Updater & Offline Privacy

- **100% Offline by Default**: Makes zero external network requests unless you explicitly check for updates or opt in to startup checks.
- **Dedicated "Software Update" Tab**: Open **Settings → Software Update** to view your client/web version and check for updates on demand.
- **Instant Web Hot-Updates & Rollback**: Frontend/UI patches download ~1–2 MB without reinstalling or touching your libraries; every bundle is strictly **SHA-256 verified** with one-click **Restore Built-in Version** rollback.

---

## Support the Project

ArtHub is **source-available and free for personal use** with no paywalls or locked features. If you enjoy using it and would like to support maintenance and hosting costs, you can buy the author a coffee on Afdian:

<div align="center">

[![Support on Afdian](https://img.shields.io/badge/AFDIAN-Support_ArtHub-946ce6?style=for-the-badge)](https://afdian.com/a/talors)

</div>

---

## License & Disclaimer

- Released under **[PolyForm Noncommercial 1.0.0](LICENSE)** (**Source-Available / Noncommercial**): **free for personal, non-commercial use, study, and modification; commercial sale, resale, or commercial redistribution is strictly prohibited**.
- See [Build Guide (docs/BUILD.md)](docs/BUILD.md) to compile from source, and [CHANGELOG.md](CHANGELOG.md) for version history.
- ArtHub is solely a local viewer and export utility with no bundled assets. All imported models, images, and audio remain the property of their respective rights holders.
