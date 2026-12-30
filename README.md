# UNIQUE LAUNCHER

[![GitHub Stars](https://img.shields.io/github/stars/trembl-gg/Unique_Launcher?style=for-the-badge&logo=github&color=740091)](https://github.com/trembl-gg/Unique_Launcher/stargazers) [![Release Downloads](https://img.shields.io/github/downloads/trembl-gg/Unique_Launcher/total?style=for-the-badge&logo=github&label=Release%20downloads&color=740091)](https://github.com/trembl-gg/Unique_Launcher/releases)

**Minecraft для Windows · Java и Horizon · Rust + WebView2**

[Скачать / Download](https://github.com/trembl-gg/Unique_Launcher/releases/latest) · [Установка](#установка) · [Изменения](CHANGELOG.md) · [Локальные проверки](docs/local-1.1.0-qa.md)

> **1.2.0** · [Что изменилось](CHANGELOG.md) · [Обновление и восстановление](docs/installer.md)

![Главный экран с зимним оформлением поверх OLED](docs/screenshots/winter-oled.webp)

- **Отдельные сборки.** Переключайтесь между мирами и наборами модов. Для Java доступен каталог Modrinth. Rust-клиент Horizon использует собственные папки и проверку версии ресурсов.
- **Оформление.** Выберите палитру, форму кнопок и прозрачность панелей. Добавьте живые обои Wallpaper Engine или включите сезонный слой. Зимой можно стряхивать снег и лепить снеговиков.
- **Проверка перед игрой.** Узнайте, подходит ли Java и каких файлов не хватает. Предупреждения о Log4j зависят от метаданных выбранной сборки. Проверка не гарантирует безопасность сторонних модов.
- **Экономия ресурсов.** Режим приостанавливает захват обоев и декоративные эффекты. В локальном отладочном тесте после 20 переключений объём Private Bytes дерева процессов снизился с 531 до 374 МиБ после оптимизации. [Условия и ограничения](docs/local-1.1.0-qa.md)

## Интерфейс

| Главная · Graphite | Кастомизация · Light |
| --- | --- |
| [![Выбор сборки и запуск](docs/screenshots/play.webp)](docs/screenshots/play.webp) | [![Палитры и сезонная тема](docs/screenshots/customization.webp)](docs/screenshots/customization.webp) |
| **Библиотека профилей** | **Хранилище и диагностика** |
| [![Сборки и управление модами](docs/screenshots/profiles.webp)](docs/screenshots/profiles.webp) | [![Папка игры, обновления и диагностика](docs/screenshots/diagnostics.webp)](docs/screenshots/diagnostics.webp) |

## Установка

1. Откройте [Releases](https://github.com/trembl-gg/Unique_Launcher/releases/latest) и скачайте установщик Windows из **Assets**.
2. Установите лаунчер, войдите в Microsoft или выберите гостевой режим.
3. Откройте **Мои сборки**, создайте профиль и нажмите **Проверить сборку** на главной.

**English** · Download the Windows installer from Releases. Sign in or use guest mode, create an instance and run the pre-launch check. Screenshots show the 1.2.0 interface. Available features vary by release.

## Архитектура

UNIQUE LAUNCHER — настольный Minecraft-лаунчер для Windows с нативной оболочкой на Rust и WebView2. Он объединяет Microsoft- и офлайн-вход, подготовку локальных сборок, Modrinth, профиль игрока и запуск Minecraft.

Окно и системные интеграции работают на Rust. Игровой backend использует Rust-модуль `core/` для хранения профилей, загрузок, поиска в Modrinth, подготовки загрузчиков, импорта миров и обмена Microsoft-токена на игровую сессию. Node.js по-прежнему обслуживает IPC, управляет запуском игры и интеграциями. Интерфейс остался на HTML/CSS/JavaScript. [Границы переноса и команды проверки](docs/rust-migration.md).

Проект ориентирован на контролируемую игровую среду: игрок входит под своим ником, настраивает профиль, выбирает ресурсы для клиента и запускает подготовленную Fabric-сборку без ручной возни с файлами.

## Выбор версии и обновления

В меню «Создать сборку» выберите Java или Rust · Horizon. Для Java лаунчер запрашивает релизы Mojang начиная с 1.16 и сохраняет последний список на случай потери связи. Снапшоты включаются в настройках. В библиотеке есть фильтры по движку.

Для Rust лаунчер читает поле minecraft из horizon-resources.json в комплекте поставки, установках %APPDATA%/horizon-launcher/versions и выбранной в настройках папке. «Обновить версии» повторяет поиск и запрос к Mojang. При запуске версия должна совпасть с ответом клиента на --launch-api. В 1.2.0 клиент и игровые ресурсы не распространяются. Лаунчер ищет ранее установленный комплект или локально подготовленную версию. Новые Rust-сборки имеют собственные папки. На главной странице у Java-сборок отображается «Играть», у Rust-сборок — «Играть (RUST)».

В установленной Windows-версии кнопка «Обновить лаунчер» появляется при наличии нового стабильного релиза GitHub. Закройте игру перед обновлением. Лаунчер проверит размер и SHA-256 установщика из релиза, запустит его и перезапустится после установки.

На главной нажмите **Проверить сборку**. Лаунчер проверит выбранный профиль и подскажет, какая Java нужна, подходит ли клиент Horizon и какие ресурсы предстоит загрузить. Если метаданные Mojang недоступны, оценка версии Java помечается отдельно. Проверка не запускает игру.

Во вкладке **Настройки** можно включить [живой фон из Wallpaper Engine](docs/interface-design.md). По умолчанию он выключен. Для изменения ползунков используйте мышь, стрелки, Home и End. Настройка «Уменьшить анимации» отключает плавные переходы.

## Возможности

- вход через Microsoft и офлайн-профиль;
- запоминание последней активной сессии;
- профиль игрока с персональными параметрами;
- выбор максимального объёма ОЗУ;
- запуск Fabric, Forge, NeoForge, Quilt и vanilla-сборок;
- отдельные профили Horizon для локальных клиентов 26.3 и 26.4.1 с проверкой версии. Для игры нужна лицензия Java Edition. Запуск 26.4.1 на реальном аккаунте пока не подтверждён.
- подготовка локальной Minecraft-директории перед стартом;
- интеграция Discord Activity;
- интеграция Spotify для отображения текущей музыки;
- автоматическая проверка GitHub latest при входе и каждые 30 минут, список изменений новой версии и переход к скачиванию; описание текущего релиза доступно без сети в диагностике;
- поддержка пользовательских скинов и плащей в рамках клиентской сборки;
- интерфейс на системном Microsoft Edge WebView2 с собственным управлением окном;
- автономная Windows-сборка без Electron runtime.

Некоторые проектные детали, внутренние протоколы и серверная логика намеренно не описаны публично.

## Подключение Spotify со своим Client ID

1. Создайте приложение для Web API. [Spotify Dashboard](https://developer.spotify.com/dashboard)
2. Откройте **Профиль → Spotify → Настройки подключения Spotify**. В настройках приложения в Spotify Dashboard добавьте Redirect URI, который показывает лаунчер. По умолчанию это `http://127.0.0.1:48128/spotify/callback`. [Правила Redirect URI в Spotify](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri)
3. Вставьте **Client ID**, нажмите **Сохранить Client ID**, затем **Привязать Spotify**. Лаунчер использует PKCE, поэтому для настройки достаточно Client ID. [Документация Spotify по PKCE](https://developer.spotify.com/personal/documentation/web-api/concepts/authorization-code-pkce-flow)

Client ID сохраняется для текущего профиля. Очистите поле и сохраните его, чтобы вернуть стандартный Client ID. После смены ID Spotify нужно привязать заново. Для приложения уровня Personal владелец должен иметь Spotify Premium, а других пользователей нужно добавить в User Management. [Уровни доступа Spotify Web API](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers)

## Структура ядра

- `core/src/` — игровая логика на Rust; `npm run build:core` собирает `lib/launcher-core.node`.
- `main.js`, `lib/` — IPC, оркестрация запуска и адаптеры к игровому ядру.
- `webview2/` — WinForms-хост WebView2, локальный IPC-мост и сценарий упаковки.
- `renderer/webview2-bridge.js` — безопасный мост между интерфейсом и локальным backend.
- `renderer/` - интерфейс лаунчера.
- `package.json` - зависимости, скрипты и конфигурация сборки.
- `build/installer.nsh` - минимальная настройка uninstall-поведения Windows-установщика.

## Разработка

```powershell
npm install
npm start
```

Проверка синтаксиса и полный набор тестов на Windows

```powershell
npm run check
npm test
```

Для сборки нужны NSIS 3, Rust и Node.js. [Windows CI](.github/workflows/windows.yml) собирает лаунчер без внешнего комплекта Horizon. [Подготовка клиента и проверка обновления](docs/local-1.1.0-qa.md).

```powershell
npm run dist
```

## Linux x86_64 · тестовая сборка

Ветка `feature/linux-x64` основана на PR #8. Целевая среда — Ubuntu 24.04 amd64, X11 или XWayland, WebKitGTK 4.1 и разблокированная служба Secret Service. Это отдельный предварительный пакет. Для проверки используйте временный профиль Linux.

1. Скачайте артефакт `linux-amd64-preview` из успешной проверки Linux для нужного коммита и распакуйте его.
2. В каталоге артефакта выполните `sha256sum -c unique-launcher-amd64.deb.sha256`, затем `sudo apt install ./unique-launcher-amd64.deb`.
3. Откройте UNIQUE Launcher из меню приложений или командой `unique-launcher` от обычного пользователя. Если вход недоступен, проверьте разблокировку связки ключей. Не запускайте лаунчер через sudo.
4. Установите подходящую для своей версии игры Java из пакетного менеджера. В настройках укажите путь к исполняемому файлу Java, например `/usr/bin/java`.

Данные новой установки находятся в `$XDG_DATA_HOME/minecraft-launcher` (по умолчанию `~/.local/share/minecraft-launcher`). Для ключей шифрования нужен Secret Service. Восстановление одного JSON без связки ключей не восстановит сессию. Пакет не содержит Minecraft, игровых ресурсов или Horizon. Обновления лаунчера устанавливаются через APT из нового локального пакета.

| Компонент | Статус Linux |
| --- | --- |
| Интерфейс | Общий HTML/CSS/JS, Rust/Wry с WebKitGTK, Node по stdio и Rust N-API |
| Проверка CI | Загрузка модуля, проверка выбора Linux-библиотеки и разделителя classpath, тестовая сессия, IPC из окна установленного пакета |
| Minecraft и OAuth | Полноценный игровой вход, Microsoft и Spotify с реальными аккаунтами требуют отдельной проверки |
| Интеграции Windows | Horizon, захват Wallpaper Engine, защита окна от записи, системный аудиометр и установщик Windows недоступны |

Для сборки на чистой Ubuntu используйте зависимости и версии из [Linux CI](.github/workflows/linux.yml), стабильный Rust и официальный Node.js x64. В корне чистого checkout выполните:

```bash
npm ci --ignore-scripts --omit=dev --no-audit --no-fund
bash scripts/build-linux-core.sh
cargo test --locked
cargo build --locked --release
bash scripts/package-linux.sh
```

После установки в одноразовой тестовой системе запустите `bash scripts/smoke-linux.sh /usr/bin/unique-launcher /usr/lib/unique-launcher`. Скрипт использует временный HOME, Xvfb, отдельную D-Bus сессию и тестовую связку ключей.
