const { mergeSettings, prepareSettings } = require('./launcher-core.node');
const { isDeepStrictEqual } = require('node:util');
const { memoryBudget } = require('./memory-budget');
const { findHorizonInstallation, resolveHorizonPaths } = require('./horizon-client');
const horizonDefaults = findHorizonInstallation();

function horizonInstallations(value) {
  const result = {};
  for (const version of ['26.3','26.4.1']) {
    const pair = value?.[version];
    if (!pair) continue;
    result[version] = Object.fromEntries(['horizonExecutable','horizonResources'].map(key =>
      [key, typeof pair[key] === 'string' ? pair[key].slice(0, 2048) : '']));
  }
  return result;
}

function volume(value, fallback) {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : fallback;
}

function soundSettings(value) {
  return {
    clicks: value?.clicks === true, clickVolume: volume(value?.clickVolume, 35),
    videoMuted: value?.videoMuted !== false, videoVolume: volume(value?.videoVolume, 30)
  };
}

function wallpaperEngineSettings(value) {
  const sceneId = typeof value?.sceneId === 'string' && /^[0-9]{1,20}$/.test(value.sceneId) ? value.sceneId : '';
  const dim = Number.isFinite(value?.dim) ? Math.min(90, Math.max(0, value.dim)) : 35;
  const scenes = {};
  for (const [id, options] of Object.entries(value?.scenes || {})) {
    if (!/^[0-9]{1,20}$/.test(id) || !options || typeof options !== 'object') continue;
    const entries = Object.entries(options.properties || {}).filter(([key, item]) =>
      /^[a-z0-9_]{1,96}$/i.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key) &&
      (typeof item === 'boolean' || Number.isFinite(item) || (typeof item === 'string' && item.length <= 512)));
    const rate = Number.isFinite(options.rate) ? Math.round(Math.max(10, Math.min(200, options.rate))) : 100;
    scenes[id] = { rate, properties: Object.fromEntries(entries.slice(0, 512)) };
  }
  return { enabled: value?.enabled === true, sceneId, dim,
    muted: value?.muted !== false, volume: volume(value?.volume, 30), scenes };
}

function personalization(value) {
  const number = (key, min, max, fallback) => Number.isFinite(value?.[key])
    ? Math.max(min, Math.min(max, Math.round(value[key]))) : fallback;
  return {
    radius: number('radius', 0, 24, 12),
    pickerRadius: number('pickerRadius', 0, 24, 12),
    stars: number('stars', 10, 100, 100),
    banner: number('banner', 180, 340, 208),
    logSize: number('logSize', 11, 18, 12),
    font: ['system', 'mono', 'manrope'].includes(value?.font) ? value.font : 'manrope',
    compact: value?.compact === true,
    economy: value?.economy === true,
    pill: value?.pill === true
  };
}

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
      personalization: personalization(),
      sound: soundSettings(),
      wallpaperEngine: wallpaperEngineSettings(),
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
    next.personalization = personalization(next.personalization);
    next.horizonInstallations = horizonInstallations(settings.horizonInstallations ?? base.horizonInstallations);
    next.sound = soundSettings(next.sound);
    next.wallpaperEngine = wallpaperEngineSettings(next.wallpaperEngine);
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
      personalization: personalization({ ...previous.personalization, ...settings.personalization }),
      sound: soundSettings({ ...previous.sound, ...settings.sound }),
      wallpaperEngine: wallpaperEngineSettings({ ...previous.wallpaperEngine, ...settings.wallpaperEngine }),
      appearance: { ...previous.appearance, ...settings.appearance },
      experiments: { ...previous.experiments, ...settings.experiments },
      memory: { ...previous.memory, ...settings.memory }
    };
    // Infinity isn't JSON; clamp before crossing the native boundary.
    merged.appearance.transparency = Math.max(0, Math.min(70, Number(merged.appearance.transparency) || 0));
    if (!Number.isFinite(Number(merged.memory.max))) merged.memory.max = 4096;
    const next = prepareSettings(merged, this.normalizeModLoader(settings.modLoader || settings.loader || previous.modLoader), memoryBudget());
    next.horizonInstallations = horizonInstallations(merged.horizonInstallations);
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
