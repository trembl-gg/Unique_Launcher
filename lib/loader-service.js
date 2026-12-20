'use strict';
const core = require('./launcher-core.node');

// Rust plans and publishes the profile; this adapter supplies launcher-core's vanilla
// client and the existing download callbacks used by the progress UI.
class LoaderService {
  constructor(dependencies) { this.dependencies = dependencies; }

  async ensureVanillaVersion(root, game) {
    const { fs, path, MOJANG_VERSION_MANIFEST_URL, getJson, downloadFile, ensureDir, hashFile } = this.dependencies;
    const dir = path.join(root, 'versions', core.safeName(game));
    ensureDir(dir);
    const jarPath = path.join(dir, game + '.jar');
    const manifest = path.join(dir, game + '.json');
    let versionFile;
    try { versionFile = JSON.parse(fs.readFileSync(manifest, 'utf8')); } catch { /* Fetch below. */ }
    if (versionFile?.id !== game || !versionFile.downloads?.client?.sha1) {
      const versions = await getJson(MOJANG_VERSION_MANIFEST_URL);
      const entry = versions.versions.find(item => item.id === game);
      if (!entry?.url || !entry.sha1) throw new Error('Missing Minecraft version: ' + game);
      await downloadFile(entry.url, manifest, null, { hashes: { sha1: entry.sha1 } });
      versionFile = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    }
    const client = versionFile.downloads?.client;
    if (versionFile.id !== game || !client?.url || !client.sha1) throw new Error('Invalid Minecraft metadata: ' + game);
    if (!fs.existsSync(jarPath) || fs.statSync(jarPath).size !== client.size || hashFile(jarPath, 'sha1') !== client.sha1) {
      await downloadFile(client.url, jarPath, null, { size: client.size, hashes: { sha1: client.sha1 } });
    }
    return { versionFile, jarPath };
  }

  async metaProfile(kind, game, requested) {
    const { FABRIC_META_URL, QUILT_META_URL, getJson } = this.dependencies;
    const base = kind === 'fabric' ? `${FABRIC_META_URL}/v2` : `${QUILT_META_URL}/v3`;
    const list = `${base}/versions/loader/${encodeURIComponent(game)}`;
    const version = requested === 'latest' ? core.metaLoaderVersion(await getJson(list), kind, game) : core.safeName(requested);
    const profile = await getJson(`${list}/${encodeURIComponent(version)}/profile/json`);
    return { version, profile };
  }

  async forgeArtifact(kind, game, requested) {
    const { NEOFORGE_MAVEN_URL, FORGE_MAVEN_URL, getText } = this.dependencies;
    const neo = kind === 'neoforge';
    const filePrefix = neo && game !== '1.20.1' ? 'neoforge' : 'forge';
    const base = neo ? `${NEOFORGE_MAVEN_URL}/net/neoforged/${filePrefix}` : `${FORGE_MAVEN_URL}/net/minecraftforge/forge`;
    const xml = requested === 'latest' ? await getText(`${base}/maven-metadata.xml`, 15000) : '';
    return { version: core.forgeVersion(game, requested, neo, xml), base, filePrefix };
  }

  async forgeProfile(root, kind, game, requested) {
    const { fs, path, downloadFile } = this.dependencies;
    const { version, base, filePrefix } = await this.forgeArtifact(kind, game, requested);
    const name = `${filePrefix}-${version}-installer.jar`;
    const file = path.join(root, 'loaders', kind, version, name);
    if (fs.existsSync(file)) {
      try { return { version, profile: core.installerProfile(file) }; } catch { /* Retry a damaged cached installer. */ }
    }
    await downloadFile(`${base}/${version}/${name}`, file);
    return { version, profile: core.installerProfile(file) };
  }

  async ensureSelectedLoaderVersion(root, settings) {
    const { fs, path, os, normalizeModLoader, hashFile, downloadFile, ensureDir } = this.dependencies;
    const game = core.safeName(settings.minecraftVersion || '1.20.1');
    const kind = normalizeModLoader(settings.modLoader || settings.loader);
    if (kind === 'vanilla') {
      await this.ensureVanillaVersion(root, game);
      return { id: '', loaderVersion: 'vanilla', jvmArgs: [], name: 'Vanilla' };
    }
    const names = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
    if (!Object.hasOwn(names, kind)) throw new Error(`Unsupported mod loader: ${kind}`);
    const key = { fabric: 'fabricLoaderVersion', quilt: 'quiltLoaderVersion', forge: 'forgeVersion', neoforge: 'neoforgeVersion' }[kind];
    const requested = String(settings[key] || settings.loaderVersion || 'latest').trim() || 'latest';
    const { profile, version } = ['fabric', 'quilt'].includes(kind)
      ? await this.metaProfile(kind, game, requested) : await this.forgeProfile(root, kind, game, requested);
    const vanilla = await this.ensureVanillaVersion(root, game);
    const platform = { name: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux', arch: process.arch, release: os.release() };
    const plan = core.loaderPlan(root, game, profile, vanilla.versionFile, kind, version, platform);
    for (const artifact of plan.downloads) {
      if (!fs.existsSync(artifact.path) || (artifact.sha1 && hashFile(artifact.path, 'sha1') !== artifact.sha1.toLowerCase())) {
        await downloadFile(artifact.url, artifact.path, null, { hashes: { sha1: artifact.sha1 } });
      }
      if (artifact.alias) { ensureDir(path.dirname(artifact.alias)); fs.copyFileSync(artifact.path, artifact.alias); }
    }
    core.publishLoader(root, plan.id, plan.profile, vanilla.jarPath);
    return { id: plan.id, jvmArgs: plan.jvmArgs, loaderVersion: version, name: names[kind] };
  }
}
function createLoaderService(dependencies) { return new LoaderService(dependencies); }
module.exports = { LoaderService, createLoaderService };
