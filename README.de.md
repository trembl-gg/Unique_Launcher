# UNIQUE LAUNCHER

**[Русский](README.md) · [English](README.en.md) · Deutsch · [Español](README.es.md)**

[![GitHub Stars](https://img.shields.io/github/stars/trembl-gg/Unique_Launcher?style=for-the-badge&logo=github&color=740091)](https://github.com/trembl-gg/Unique_Launcher/stargazers) [![Release Downloads](https://img.shields.io/github/downloads/trembl-gg/Unique_Launcher/total?style=for-the-badge&logo=github&label=Release%20downloads&color=740091)](https://github.com/trembl-gg/Unique_Launcher/releases)

**Minecraft für Windows · Java und Horizon · Rust + WebView2**

[Download](https://github.com/trembl-gg/Unique_Launcher/releases/latest) · [Installation](#installation) · [Änderungen](CHANGELOG.md) · [Lokale Tests](docs/local-1.1.0-qa.md)

> **1.2.0** · [Änderungen](CHANGELOG.md) · [Update und Wiederherstellung](docs/installer.md)

![Startseite mit Winterdesign auf OLED](docs/screenshots/winter-oled.webp)

- **Separate Instanzen.** Zwischen Welten und Mod-Sammlungen wechseln. Für Java steht der Modrinth-Katalog zur Verfügung. Der Rust-Client Horizon verwendet eigene Ordner und prüft die Ressourcenversion.
- **Anpassung.** Farben, Schaltflächenform und Transparenz der Bereiche einstellen. Wallpaper Engine als animierten Hintergrund oder saisonale Dekoration aktivieren. Im Winter lassen sich Schnee abschütteln und Schneemänner bauen.
- **Prüfung vor dem Start.** Java-Kompatibilität und fehlende Dateien erkennen. Log4j-Warnungen hängen von den Metadaten ab; die Prüfung garantiert nicht die Sicherheit von Drittanbieter-Mods.
- **Ressourcensparmodus.** Hält die Hintergrundaufnahme und dekorative Effekte an. In einem lokalen Debug-Test mit 20 Wechseln sanken die Private Bytes des Prozessbaums nach der Optimierung von 531 auf 374 MiB. [Testbedingungen und Einschränkungen](docs/local-1.1.0-qa.md)

## Oberfläche

| Startseite · Graphite | Anpassung · Light |
| --- | --- |
| [![Instanzauswahl und Spielstart](docs/screenshots/play.webp)](docs/screenshots/play.webp) | [![Farben und saisonales Design](docs/screenshots/customization.webp)](docs/screenshots/customization.webp) |
| **Instanzbibliothek** | **Speicher und Diagnose** |
| [![Instanzen und Mod-Verwaltung](docs/screenshots/profiles.webp)](docs/screenshots/profiles.webp) | [![Spielordner, Updates und Diagnose](docs/screenshots/diagnostics.webp)](docs/screenshots/diagnostics.webp) |

## Installation

1. [Releases](https://github.com/trembl-gg/Unique_Launcher/releases/latest) öffnen und den Windows-Installer unter **Assets** herunterladen.
2. Launcher installieren und sich mit Microsoft anmelden oder den Gastmodus wählen.
3. Unter **Meine Instanzen** ein Profil erstellen und auf der Startseite die Prüfung vor dem Start ausführen.

Die Bildschirmfotos zeigen Version 1.2.0. Der Funktionsumfang hängt von der jeweiligen Version ab.

## Architektur

UNIQUE LAUNCHER ist ein Desktop-Minecraft-Launcher für Windows mit nativer Rust-Oberfläche und WebView2. Er verbindet Microsoft- und Offline-Anmeldung, lokale Instanzen, Modrinth, Spielerprofile und den Minecraft-Start.

Rust übernimmt das Fenster und die Systemintegration. Das Rust-Modul `core/` übernimmt Profilspeicherung, Downloads, Modrinth-Suche, Vorbereitung der Modloader, Weltimporte und den Austausch von Microsoft-Token gegen eine Spielsitzung. Node.js bedient weiterhin IPC, Spielstart und Integrationen. Die Oberfläche basiert auf HTML/CSS/JavaScript. [Umfang der Migration und Prüfkommandos](docs/rust-migration.md).

## Versionen und Updates

Beim Erstellen einer Instanz Java oder Rust · Horizon auswählen. Java-Releases ab Minecraft 1.16 werden von Mojang abgerufen und für den Offline-Zugriff zwischengespeichert. Snapshots lassen sich in den Einstellungen aktivieren; die Bibliothek kann nach Engine gefiltert werden.

Für Horizon liest der Launcher das Feld `minecraft` aus `horizon-resources.json` in der Distribution, in Installationen unter `%APPDATA%/horizon-launcher/versions` und im ausgewählten Ordner. Beim Start muss die Version mit der Antwort von `--launch-api` übereinstimmen. Version 1.2.0 enthält weder den Horizon-Client noch Spielressourcen; ein vorhandener oder lokal vorbereiteter Client ist erforderlich. Neue Rust-Instanzen erhalten eigene Ordner.

Bei einem neuen stabilen GitHub-Release erscheint in der installierten Windows-Version eine Update-Schaltfläche. Das Spiel vor dem Update schließen. Der Launcher prüft Größe und SHA-256 des Installers, startet ihn und wird anschließend neu gestartet.

Die Startprüfung zeigt die benötigte Java-Version, Horizon-Kompatibilität und fehlende Ressourcen. Ohne Mojang-Metadaten wird die Java-Schätzung entsprechend markiert. Das Spiel wird dabei nicht gestartet. Der optionale [Wallpaper-Engine-Hintergrund](docs/interface-design.md) ist standardmäßig deaktiviert. Regler unterstützen Maus, Pfeiltasten, Home und End; reduzierte Animationen deaktivieren weiche Übergänge.

## Funktionen

- Microsoft- und Offline-Anmeldung, Wiederherstellung der letzten aktiven Sitzung.
- Spielerprofile und Auswahl der maximalen RAM-Menge.
- Fabric, Forge, NeoForge, Quilt und Vanilla-Instanzen.
- Separate Profile für die lokalen Horizon-Clients 26.3 und 26.4.1 mit Versionsprüfung. Eine Java-Edition-Lizenz ist erforderlich. Ein echter Spielstart mit 26.4.1 und einem realen Konto wurde noch nicht bestätigt.
- Vorbereitung des lokalen Minecraft-Verzeichnisses sowie Discord Activity und Spotify-Anzeige.
- Prüfung des aktuellen GitHub-Releases beim Start und alle 30 Minuten, Änderungsübersicht und Downloadlink; aktuelle Release-Hinweise offline in der Diagnose.
- Individuelle Skins und Umhänge innerhalb der Client-Instanz.
- System-WebView2 von Microsoft Edge mit eigener Fensterverwaltung; eigenständige Windows-Version ohne Electron-Laufzeit.

Einige Projektdetails, interne Protokolle und Serverlogik sind bewusst nicht öffentlich dokumentiert.

## Spotify mit eigener Client ID

1. Eine Web-API-Anwendung im [Spotify Dashboard](https://developer.spotify.com/dashboard) erstellen.
2. **Profil → Spotify → Verbindungseinstellungen** öffnen. Die vom Launcher angezeigte Redirect URI registrieren; standardmäßig `http://127.0.0.1:48128/spotify/callback`. [Regeln für Redirect URIs](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri)
3. **Client ID** eingeben und speichern, dann Spotify verbinden. Dank PKCE reicht die Client ID. [PKCE-Dokumentation](https://developer.spotify.com/personal/documentation/web-api/concepts/authorization-code-pkce-flow)

Die ID wird pro Profil gespeichert. Zum Wiederherstellen der Standard-ID das Feld leeren und speichern; nach einer Änderung Spotify erneut verbinden. Der Inhaber einer Personal-Anwendung benötigt Spotify Premium; weitere Nutzer müssen in User Management hinzugefügt werden. [Zugriffsstufen](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers)

## Kernstruktur

- `core/src/`: Spiellogik in Rust; `npm run build:core` erzeugt `lib/launcher-core.node`.
- `main.js`, `lib/`: IPC, Startsteuerung und Adapter.
- `webview2/`: WinForms-WebView2-Host, IPC-Brücke, Paketierung.
- `renderer/webview2-bridge.js`: sichere Schnittstelle zum lokalen Backend.
- `renderer/`: Benutzeroberfläche.
- `package.json`: Abhängigkeiten, Skripte und Build-Konfiguration.
- `build/installer.nsh`: Deinstallationsverhalten des Windows-Installers.

## Entwicklung

```powershell
npm install
npm start
```

Syntaxprüfung und Windows-Tests:

```powershell
npm run check
npm test
```

Für den Build werden NSIS 3, Rust und Node.js benötigt. [Windows CI](.github/workflows/windows.yml) erstellt den Launcher ohne externes Horizon-Paket. [Client-Vorbereitung und Update-Tests](docs/local-1.1.0-qa.md).

```powershell
npm run dist
```
