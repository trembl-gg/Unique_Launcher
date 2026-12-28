# UNIQUE LAUNCHER

**[Русский](README.md) · [English](README.en.md) · [Deutsch](README.de.md) · Español**

[![GitHub Stars](https://img.shields.io/github/stars/trembl-gg/Unique_Launcher?style=for-the-badge&logo=github&color=740091)](https://github.com/trembl-gg/Unique_Launcher/stargazers) [![Release Downloads](https://img.shields.io/github/downloads/trembl-gg/Unique_Launcher/total?style=for-the-badge&logo=github&label=Release%20downloads&color=740091)](https://github.com/trembl-gg/Unique_Launcher/releases)

**Minecraft para Windows · Java y Horizon · Rust + WebView2**

[Descargar](https://github.com/trembl-gg/Unique_Launcher/releases/latest) · [Instalación](#instalación) · [Cambios](CHANGELOG.md) · [Pruebas locales](docs/local-1.1.0-qa.md)

> **1.2.0** · [Novedades](CHANGELOG.md) · [Actualización y recuperación](docs/installer.md)

![Pantalla principal con tema invernal sobre OLED](docs/screenshots/winter-oled.webp)

- **Instancias independientes.** Cambia entre mundos y colecciones de mods. Para Java está disponible el catálogo de Modrinth. El cliente Rust Horizon utiliza sus propias carpetas y comprueba la versión de sus recursos.
- **Personalización.** Elige la paleta, la forma de los botones y la transparencia de los paneles. Añade un fondo animado de Wallpaper Engine o activa una capa estacional. En invierno puedes quitar la nieve y hacer muñecos de nieve.
- **Comprobación antes de jugar.** Identifica la versión de Java necesaria y los archivos que faltan. Los avisos de Log4j dependen de los metadatos de la instancia; esta comprobación no garantiza la seguridad de los mods de terceros.
- **Ahorro de recursos.** El modo de ahorro pausa la captura del fondo y los efectos decorativos. En una prueba local de depuración con 20 cambios, los Private Bytes del árbol de procesos bajaron de 531 a 374 MiB tras la optimización. [Condiciones y límites de las pruebas](docs/local-1.1.0-qa.md)

## Interfaz

| Inicio · Graphite | Personalización · Light |
| --- | --- |
| [![Selección de instancia y lanzamiento](docs/screenshots/play.webp)](docs/screenshots/play.webp) | [![Paletas y temas estacionales](docs/screenshots/customization.webp)](docs/screenshots/customization.webp) |
| **Biblioteca de instancias** | **Almacenamiento y diagnóstico** |
| [![Instancias y gestión de mods](docs/screenshots/profiles.webp)](docs/screenshots/profiles.webp) | [![Carpeta del juego, actualizaciones y diagnóstico](docs/screenshots/diagnostics.webp)](docs/screenshots/diagnostics.webp) |

## Instalación

1. Abre [Releases](https://github.com/trembl-gg/Unique_Launcher/releases/latest) y descarga el instalador de Windows en **Assets**.
2. Instala el launcher e inicia sesión con Microsoft o elige el modo invitado.
3. Abre **Mis instancias**, crea un perfil y ejecuta la comprobación previa desde la pantalla principal.

Las capturas muestran la versión 1.2.0. Las funciones disponibles dependen de la versión instalada.

## Arquitectura

UNIQUE LAUNCHER es un launcher de Minecraft para Windows con una interfaz de escritorio nativa en Rust y WebView2. Integra el acceso mediante Microsoft o sin conexión, la preparación de instancias locales, Modrinth, perfiles y el inicio de Minecraft.

Rust gestiona la ventana y las integraciones con el sistema. El módulo Rust `core/` se encarga de los perfiles, las descargas, la búsqueda en Modrinth, la preparación de cargadores, la importación de mundos y el intercambio de tokens de Microsoft por una sesión de juego. Node.js sigue gestionando IPC, el lanzamiento del juego y las integraciones. La interfaz utiliza HTML/CSS/JavaScript. [Alcance de la migración y comandos de verificación](docs/rust-migration.md).

## Versiones y actualizaciones

Al crear una instancia, elige Java o Rust · Horizon. Para Java se consultan las versiones de Mojang desde Minecraft 1.16, y se guarda la última lista para cuando no haya conexión. Las snapshots se activan en los ajustes; la biblioteca permite filtrar por motor.

Para Horizon, el launcher lee el campo `minecraft` de `horizon-resources.json` en la distribución, las instalaciones de `%APPDATA%/horizon-launcher/versions` y la carpeta seleccionada. La versión debe coincidir con la respuesta de `--launch-api` al iniciar. La versión 1.2.0 no incluye el cliente Horizon ni los recursos del juego: busca una instalación existente o preparada localmente. Las instancias Rust nuevas tienen carpetas independientes.

En Windows aparece un botón de actualización cuando hay una versión estable más reciente en GitHub. Cierra el juego antes de actualizar. El launcher comprueba el tamaño y SHA-256 del instalador, lo ejecuta y se reinicia después de la instalación.

La comprobación previa indica la versión de Java requerida, la compatibilidad con Horizon y los recursos que faltan. Si no se dispone de metadatos de Mojang, la estimación de Java se marca por separado. La comprobación no inicia el juego.

En los ajustes se puede activar el [fondo animado de Wallpaper Engine](docs/interface-design.md), desactivado por defecto. Los controles deslizantes admiten el ratón, las flechas y las teclas Inicio y Fin. Reducir animaciones desactiva las transiciones suaves.

## Funciones

- Inicio de sesión con Microsoft o perfil sin conexión; recuperación de la última sesión activa.
- Perfil de jugador y selección de RAM máxima.
- Instancias Fabric, Forge, NeoForge, Quilt y vanilla.
- Perfiles independientes de Horizon 26.3 y 26.4.1 para clientes locales, con comprobación de versión. Se requiere una licencia de Java Edition. El lanzamiento de 26.4.1 con una cuenta real aún no se ha verificado.
- Preparación del directorio local de Minecraft, Discord Activity e integración de Spotify para mostrar la reproducción actual.
- Consulta de la última versión de GitHub al iniciar y cada 30 minutos, cambios y enlace de descarga; notas de la versión actual disponibles sin conexión en el diagnóstico.
- Skins y capas personalizadas dentro de la instancia del cliente.
- Microsoft Edge WebView2 del sistema con gestión propia de ventanas; aplicación autónoma de Windows sin Electron.

Algunos detalles del proyecto, protocolos internos y lógica del servidor no se documentan públicamente de forma deliberada.

## Conectar Spotify con tu propio Client ID

1. Crea una aplicación Web API en [Spotify Dashboard](https://developer.spotify.com/dashboard).
2. Abre **Perfil → Spotify → Ajustes de conexión**. Registra la Redirect URI que muestra el launcher en el panel de Spotify; por defecto es `http://127.0.0.1:48128/spotify/callback`. [Reglas de Redirect URI](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri)
3. Escribe y guarda el **Client ID** y conecta Spotify. El launcher usa PKCE, por lo que solo necesita el Client ID. [Documentación de PKCE](https://developer.spotify.com/personal/documentation/web-api/concepts/authorization-code-pkce-flow)

El ID se guarda para el perfil actual. Borra el campo y guarda para recuperar el ID predeterminado; vuelve a conectar Spotify después de cambiarlo. El propietario de una aplicación de nivel Personal necesita Spotify Premium; los demás usuarios deben añadirse en User Management. [Niveles de acceso](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers)

## Estructura del núcleo

- `core/src/`: lógica de juego en Rust; `npm run build:core` genera `lib/launcher-core.node`.
- `main.js`, `lib/`: IPC, coordinación del lanzamiento y adaptadores.
- `webview2/`: host WinForms WebView2, puente IPC y empaquetado.
- `renderer/webview2-bridge.js`: puente seguro entre interfaz y backend local.
- `renderer/`: interfaz.
- `package.json`: dependencias, scripts y configuración de compilación.
- `build/installer.nsh`: comportamiento de desinstalación en Windows.

## Desarrollo

```powershell
npm install
npm start
```

Comprobación de sintaxis y pruebas de Windows:

```powershell
npm run check
npm test
```

Para compilar se requiere NSIS 3, Rust y Node.js. [CI de Windows](.github/workflows/windows.yml) compila sin un paquete externo de Horizon. [Preparación del cliente y verificación de actualizaciones](docs/local-1.1.0-qa.md).

```powershell
npm run dist
```
