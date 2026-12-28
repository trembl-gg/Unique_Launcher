# UNIQUE LAUNCHER

**[Русский](README.md) · English · [Deutsch](README.de.md) · [Español](README.es.md)**

[![GitHub Stars](https://img.shields.io/github/stars/trembl-gg/Unique_Launcher?style=for-the-badge&logo=github&color=740091)](https://github.com/trembl-gg/Unique_Launcher/stargazers) [![Release Downloads](https://img.shields.io/github/downloads/trembl-gg/Unique_Launcher/total?style=for-the-badge&logo=github&label=Release%20downloads&color=740091)](https://github.com/trembl-gg/Unique_Launcher/releases)

**Minecraft for Windows · Java and Horizon · Rust + WebView2**

[Download](https://github.com/trembl-gg/Unique_Launcher/releases/latest) · [Installation](#installation) · [Changelog](CHANGELOG.md) · [Local QA](docs/local-1.1.0-qa.md)

> **1.2.0** · [What's new](CHANGELOG.md) · [Updating and recovery](docs/installer.md)

![Home screen with a winter overlay on OLED](docs/screenshots/winter-oled.webp)

- **Separate instances.** Switch between worlds and mod collections. Java instances can use the Modrinth catalog. The Rust client Horizon uses its own folders and checks resource versions.
- **Customization.** Choose a palette, button shape and panel opacity. Add a live Wallpaper Engine background or enable a seasonal overlay. In winter, shake off snow and build snowmen.
- **Pre-launch checks.** Find out whether Java is compatible and which files are missing. Log4j warnings depend on instance metadata; checks do not guarantee the safety of third-party mods.
- **Resource saving.** The economy mode pauses wallpaper capture and decorative effects. In a local debug test involving 20 switches, process-tree Private Bytes fell from 531 to 374 MiB after optimization. [Test conditions and limitations](docs/local-1.1.0-qa.md)

## Interface

| Home · Graphite | Customization · Light |
| --- | --- |
| [![Instance selection and launch](docs/screenshots/play.webp)](docs/screenshots/play.webp) | [![Palettes and seasonal themes](docs/screenshots/customization.webp)](docs/screenshots/customization.webp) |
| **Instance library** | **Storage and diagnostics** |
| [![Instances and mod management](docs/screenshots/profiles.webp)](docs/screenshots/profiles.webp) | [![Game folder, updates and diagnostics](docs/screenshots/diagnostics.webp)](docs/screenshots/diagnostics.webp) |

## Installation

1. Open [Releases](https://github.com/trembl-gg/Unique_Launcher/releases/latest) and download the Windows installer under **Assets**.
2. Install the launcher and sign in with Microsoft or choose guest mode.
3. Open **My instances**, create an instance and run the pre-launch check from the home screen.

Screenshots show version 1.2.0. Available features vary by release.

## Architecture

UNIQUE LAUNCHER is a desktop Minecraft launcher for Windows with a native Rust shell and WebView2. It brings together Microsoft and offline sign-in, local instance preparation, Modrinth, player profiles and Minecraft launch.

Rust handles the window and system integrations. The game backend uses the Rust module `core/` for profile storage, downloads, Modrinth search, mod loader preparation, world imports and exchanging Microsoft tokens for a game session. Node.js still handles IPC, launch orchestration and integrations. The interface uses HTML/CSS/JavaScript. [Migration scope and verification commands](docs/rust-migration.md).

The project aims to provide a controlled gaming environment: configure a profile, select client resources and launch a prepared Fabric instance without manually managing files.

## Versions and updates

Choose Java or Rust · Horizon when creating an instance. For Java, the launcher requests Mojang releases from 1.16 onward and caches the last list in case the connection is unavailable. Snapshots can be enabled in settings; the library can filter by engine.

For Rust, the launcher reads the `minecraft` field in `horizon-resources.json` from the distribution, installations under `%APPDATA%/horizon-launcher/versions` and the selected settings folder. Refreshing versions repeats discovery and the Mojang request. At launch the version must match the client's `--launch-api` response. Version 1.2.0 does not distribute the client or game resources: the launcher looks for a preinstalled or locally prepared version. New Rust instances have separate folders. Java instances show “Play”; Rust instances show “Play (RUST)”.

On installed Windows builds, an update button appears when a newer stable GitHub release is available. Exit the game before updating. The launcher verifies installer size and SHA-256, runs the installer and restarts after installation.

The pre-launch check identifies the required Java version, Horizon compatibility and resources to download. If Mojang metadata is unavailable, the estimated Java version is marked accordingly. This check does not launch the game.

In settings, enable the optional [live Wallpaper Engine background](docs/interface-design.md). Sliders support mouse input, arrow keys, Home and End. Reduce animations disables smooth transitions.

## Features

- Microsoft and offline sign-in, with the last active session remembered.
- Player profile settings and maximum RAM selection.
- Fabric, Forge, NeoForge, Quilt and vanilla instances.
- Separate local Horizon 26.3 and 26.4.1 profiles with version checks. A Java Edition license is required. Launching 26.4.1 with a real account has not yet been verified.
- Local Minecraft directory preparation before launch.
- Discord Activity and Spotify current-track integrations.
- GitHub latest-release check at startup and every 30 minutes, changelog and download link; current release notes are available offline in diagnostics.
- Custom skins and capes within the client instance.
- System Microsoft Edge WebView2 with custom window management; standalone Windows build without Electron runtime.

Some project details, internal protocols and server-side logic are intentionally not documented publicly.

## Spotify with your own Client ID

1. Create a Web API application in the [Spotify Dashboard](https://developer.spotify.com/dashboard).
2. Open **Profile → Spotify → Spotify connection settings** and register the displayed Redirect URI in your Spotify application. The default is `http://127.0.0.1:48128/spotify/callback`. [Redirect URI rules](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri)
3. Enter and save the **Client ID**, then connect Spotify. The launcher uses PKCE, so only a Client ID is needed. [PKCE documentation](https://developer.spotify.com/personal/documentation/web-api/concepts/authorization-code-pkce-flow)

The ID is saved for the current profile. Clear the field and save to restore the default ID. Reconnect Spotify after changing IDs. Personal-tier app owners need Spotify Premium; other users must be added in User Management. [Access tiers](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers)

## Core structure

- `core/src/`: Rust game logic; `npm run build:core` produces `lib/launcher-core.node`.
- `main.js`, `lib/`: IPC, launch orchestration and game-core adapters.
- `webview2/`: WinForms WebView2 host, local IPC bridge and packaging.
- `renderer/webview2-bridge.js`: secure interface/backend bridge.
- `renderer/`: launcher interface.
- `package.json`: dependencies, scripts and build configuration.
- `build/installer.nsh`: Windows installer uninstall behavior.

## Development

```powershell
npm install
npm start
```

Syntax checks and the complete Windows test suite:

```powershell
npm run check
npm test
```

Building requires NSIS 3, Rust and Node.js. [Windows CI](.github/workflows/windows.yml) builds without an external Horizon kit. [Client preparation and update verification](docs/local-1.1.0-qa.md).

```powershell
npm run dist
```
