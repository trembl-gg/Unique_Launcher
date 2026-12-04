# UNIQUE LAUNCHER

[Скачать для Windows](https://github.com/trembl-gg/Unique_Launcher/releases/latest) · [История версий](CHANGELOG.md)

UNIQUE LAUNCHER — настольный Minecraft-лаунчер для Windows с нативной оболочкой на Rust и WebView2. Он объединяет Microsoft- и офлайн-вход, подготовку локальных сборок, Modrinth, профиль игрока и запуск Minecraft.

Перенос выполняется по слоям: окно, IPC, системная информация, выбор и перетаскивание файлов, аудиометр, режим стримера и значки Minecraft реализованы на Rust. Игровой backend (`main.js`, `lib/`) пока работает в Node.js через stdin/stdout. Интерфейс остаётся HTML/CSS/JavaScript. Это промежуточная версия миграции, не полностью Rust backend. Подробности: [docs/rust-migration.md](docs/rust-migration.md).

Проект ориентирован на контролируемую игровую среду: игрок входит под своим ником, настраивает профиль, выбирает ресурсы для клиента и запускает подготовленную Fabric-сборку без ручной возни с файлами.

## Установка

1. Откройте [последний релиз](https://github.com/trembl-gg/Unique_Launcher/releases/latest) и скачайте `UNIQUE-Launcher-Setup-<версия>.exe` из списка Assets.
2. Запустите установщик. Для работы лаунчера нужен Microsoft Edge WebView2 Runtime. Если его нет, установите [Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Для запуска Minecraft через Horizon войдите в Microsoft-аккаунт с Minecraft: Java Edition.

## Возможности

- вход через Microsoft и офлайн-профиль;
- запоминание последней активной сессии;
- профиль игрока с персональными параметрами;
- выбор максимального объёма ОЗУ;
- запуск Fabric, Forge, NeoForge, Quilt и vanilla-сборок;
- отдельный запуск Minecraft на Rust через Horizon: клиент и основные ресурсы Minecraft 26.3 включены в компактный установщик, звуки и музыка (~377 МБ) скачиваются при первом запуске и сохраняются; требуется Microsoft-аккаунт с Java Edition;
- подготовка локальной Minecraft-директории перед стартом;
- интеграция Discord Activity;
- интеграция Spotify для отображения текущей музыки;
- автоматическая проверка GitHub latest при входе и каждые 30 минут, список изменений новой версии и переход к скачиванию; описание текущего релиза доступно без сети в диагностике;
- поддержка пользовательских скинов и плащей в рамках клиентской сборки;
- интерфейс на системном Microsoft Edge WebView2 с собственным управлением окном;
- автономная Windows-сборка без Electron runtime.

Некоторые проектные детали, внутренние протоколы и серверная логика намеренно не описаны публично.

## Структура ядра

- `rust/` — активная оболочка на Rust: окно, IPC и системные интеграции.
- `main.js`, `lib/` — Node.js backend: настройки, аккаунты, сборки и запуск Minecraft.
- `renderer/` — интерфейс HTML/CSS/JavaScript и мост WebView2.
- `native/` — экспериментальные реализации компонентов backend на Rust. Они не заменяют основной backend при обычном запуске.
- `webview2/` — мост Node.js и прежняя C#-оболочка; её можно запустить отдельно командой `npm run start:legacy` с .NET 8 SDK.

Общий обзор: [архитектура](docs/architecture.md), [миграция на Rust](docs/rust-migration.md) и [сборка установщика](docs/installer.md).

## Разработка

Для запуска из исходников нужны Windows x64, Node.js/npm, Rust stable, WebView2 Runtime и инструменты сборки MSVC с Windows SDK либо MinGW-w64. Для установщика дополнительно понадобится NSIS 3.

```powershell
npm ci
npm start
```

Проверки перед изменением:

```powershell
npm run check       # синтаксис JavaScript
npm test            # регрессионные проверки JavaScript
npm run check:rust  # тесты Rust-оболочки
```

Сборка установщика: `npm run dist`. Команды проверки не заменяют ручной запуск игры и проверку входа Microsoft на Windows.
