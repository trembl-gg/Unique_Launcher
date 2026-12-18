const { mergeSettings, prepareSettings } = require('./launcher-core.node');
const { isDeepStrictEqual } = require('node:util');
const { memoryBudget } = require('./memory-budget');
const { findHorizonInstallation, resolveHorizonPaths } = require('./horizon-client');
const horizonDefaults = findHorizonInstallation();

class SettingsService {
  constructor({ store, userKey, globalKey, server, normalizeLoader, resolveServer }) {
    Object.assign(this, { store, USER_SETTINGS_KEY: userKey, SETTINGS_KEY: globalKey, PROJECT_SERVER: server, normalizeModLoader: normalizeLoader, getProjectServerFromCache: resolveServer });
  }

  getDefaultSettings() {
    return {
      minecraftVersion: '1.20.1',
      activeInstanceId: '',
      buildProfile: 'normal',
      projectId: 'unique',
      loader: 'Fabric',
      modLoader: 'fabric',
      loaderVersion: 'latest',
      fabricLoaderVersion: 'latest',
      forgeVersion: 'latest',
      neoforgeVersion: 'latest',
      quiltLoaderVersion: 'latest',
      memory: { min: 1024, max: Math.min(4096, memoryBudget()) },
      wallpaper: null,
      skin: null,
      skinModel: 'auto',
      cape: null,
      javaPath: '',
      hideLauncherDuringGame: true,
      showSnapshots: false,
      useUniqueMods: true,
      language: 'ru',
      ...horizonDefaults,
      experiments: { spotifyTheme: false, visualizer: false, streamerMode: false, rustMinecraft: true },
      appearance: {
        theme: 'cosmic',
        accent: 'emerald',
        reduceMotion: false,
        newYear: false,
        snowSpeed: 100,
        starBackground: false,
        transparency: 0,
        sidebarCollapsed: false
      },
      server: this.PROJECT_SERVER
    };
  }

  normalizeSettings(settings = {}, base = this.getDefaultSettings()) {
    const defaults = this.getDefaultSettings();

    const next = mergeSettings(defaults, base, settings, memoryBudget());
    Object.assign(next, resolveHorizonPaths(next, horizonDefaults));
    next.language = this.store.get('uiLanguage', next.language || 'ru');
    return next;
  }

  getUserSettingsMap() {
    return this.store.get(this.USER_SETTINGS_KEY, {});
  }

  getSettings(nickname = '') {
    const globalSettings = this.normalizeSettings(this.store.get(this.SETTINGS_KEY, {}));
    const normalizedNickname = String(nickname || '').trim();
    if (!normalizedNickname) {
      return globalSettings;
    }

    const userSettings = this.getUserSettingsMap()[normalizedNickname];
    const userBase = {
      ...globalSettings,
      skin: null,
      skinModel: 'auto',
      cape: null
    };
    return this.normalizeSettings(userSettings || {}, userBase);
  }

  saveSettings(settings, nickname = '') {
    const normalizedNickname = String(nickname || '').trim();
    const previous = this.getSettings(normalizedNickname);
    const merged = { ...previous, ...settings,
      appearance: { ...previous.appearance, ...settings.appearance },
      experiments: { ...previous.experiments, ...settings.experiments },
      memory: { ...previous.memory, ...settings.memory }
    };
    // Infinity isn't JSON; clamp before crossing the native boundary.
    merged.appearance.transparency = Math.max(0, Math.min(70, Number(merged.appearance.transparency) || 0));
    if (!Number.isFinite(Number(merged.memory.max))) merged.memory.max = 4096;
    const next = prepareSettings(merged, this.normalizeModLoader(settings.modLoader || settings.loader || previous.modLoader), memoryBudget());
    next.server = this.getProjectServerFromCache(next.projectId) || this.PROJECT_SERVER;
    this.store.set('uiLanguage', next.language);
    if (isDeepStrictEqual(previous, next)) return previous;
    if (normalizedNickname) {
      const userSettings = this.getUserSettingsMap();
      userSettings[normalizedNickname] = next;
      this.store.set(this.USER_SETTINGS_KEY, userSettings);
    } else {
      this.store.set(this.SETTINGS_KEY, next);
    }
    return next;
  }
}

module.exports = { SettingsService };
