const { normalizeInstance } = require('./launcher-core.node');
const crypto = require('node:crypto');

class InstanceRepository {
  constructor({ store, key, normalizeModLoader, getSettings, saveSettings }) {
    Object.assign(this, { store, BUILD_INSTANCES_KEY: key, normalizeModLoader, getSettings, saveSettings });
  }
  normalizeInstanceOwner(nickname = '') {
    return String(nickname || 'global').trim() || 'global';
  }

  getBuildInstanceStore() {
    return this.store.get(this.BUILD_INSTANCES_KEY, {});
  }

  saveBuildInstanceStore(value) {
    this.store.set(this.BUILD_INSTANCES_KEY, value);
  }

  createBuildInstanceId() {
    return `inst_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  }

  normalizeBuildInstance(instance = {}) {
    return normalizeInstance(instance, String(instance.id || this.createBuildInstanceId()),
      this.normalizeModLoader(instance.loader || instance.modLoader || 'fabric'), new Date().toISOString());
  }

  getBuildInstances(nickname = '') {
    const storeValue = this.getBuildInstanceStore();
    const owner = this.normalizeInstanceOwner(nickname);
    const list = Array.isArray(storeValue[owner]) ? storeValue[owner] : [];
    return list.map(instance => {
      const item = this.normalizeBuildInstance(instance);
      // Rejoin only the original per-owner installation receipt. A slug or
      // display name cannot establish the installed version or file ownership.
      if (item.source === 'modrinth' && item.engine !== 'horizon' && !item.modrinthProjectId && instance.id === item.id) {
        const key = 'pack-' + crypto.createHash('sha256').update(JSON.stringify([owner,item.id])).digest('hex');
        const receipt = this.store.get(key, null);
        const validId = value => typeof value === 'string' && /^[a-zA-Z0-9]{1,64}$/.test(value);
        if (receipt && receipt.game === item.minecraftVersion && receipt.loader === item.loader &&
            validId(receipt.project) && validId(receipt.version) && receipt.files &&
            !Array.isArray(receipt.files) && typeof receipt.files === 'object' &&
            Object.keys(receipt.files).length && Object.values(receipt.files).every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/i.test(hash))) {
          item.modrinthProjectId = receipt.project;
        }
      }
      return item;
    }).filter(instance => instance.id);
  }

  saveBuildInstances(nickname = '', instances = []) {
    const storeValue = this.getBuildInstanceStore();
    const owner = this.normalizeInstanceOwner(nickname);
    storeValue[owner] = instances.map(instance => this.normalizeBuildInstance(instance));
    this.saveBuildInstanceStore(storeValue);
    return storeValue[owner];
  }

  findBuildInstance(nickname = '', instanceId = '') {
    const id = String(instanceId || '').trim();
    if (!id) return null;
    return this.getBuildInstances(nickname).find((instance) => instance.id === id) || null;
  }

  upsertBuildInstance(nickname = '', instance = {}, select = true) {
    const normalized = this.normalizeBuildInstance(instance);
    const instances = this.getBuildInstances(nickname);
    const index = instances.findIndex((entry) => entry.id === normalized.id);
    if (index >= 0) {
      instances[index] = { ...instances[index], ...normalized, updatedAt: new Date().toISOString() };
    } else {
      instances.unshift(normalized);
    }
    this.saveBuildInstances(nickname, instances);

    if (select) {
      const current = this.getSettings(nickname);
      this.saveSettings({
        ...current,
        activeInstanceId: normalized.id,
        minecraftVersion: normalized.minecraftVersion,
        modLoader: normalized.loader,
        loader: normalized.loader === 'fabric' ? 'Fabric' : normalized.loader,
        loaderVersion: normalized.loaderVersion,
        fabricLoaderVersion: normalized.fabricLoaderVersion,
        forgeVersion: normalized.forgeVersion,
        neoforgeVersion: normalized.neoforgeVersion,
        quiltLoaderVersion: normalized.quiltLoaderVersion
      }, nickname);
    }

    return normalized;
  }

  applySelectedInstanceToSettings(nickname = '', settings = {}) {
    const instance = this.findBuildInstance(nickname, settings.activeInstanceId);
    if (!instance) return settings;

    return {
      ...settings,
      minecraftVersion: instance.minecraftVersion || settings.minecraftVersion,
      modLoader: instance.loader || settings.modLoader,
      loader: instance.loader === 'fabric' ? 'Fabric' : instance.loader,
      loaderVersion: instance.loaderVersion || settings.loaderVersion,
      fabricLoaderVersion: instance.fabricLoaderVersion || settings.fabricLoaderVersion,
      forgeVersion: instance.forgeVersion || settings.forgeVersion,
      neoforgeVersion: instance.neoforgeVersion || settings.neoforgeVersion,
      quiltLoaderVersion: instance.quiltLoaderVersion || settings.quiltLoaderVersion
    };
  }
}
module.exports = { InstanceRepository };
