'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// https://www.minecraft.net/en-us/article/important-message--security-vulnerability-java-edition
// Mojang object 02937d122c86ce73319ef9975b58896fc1b491d1. Verify the bundled
// bytes before handing Java an absolute path, even during offline play.
// Apache Logging Services security advisories. Only canonical Core coordinates
// establish a version. This says nothing about shaded jars or runtime overrides.
function loggingRisk(...sources) {
  const versions = new Set();
  for (const metadata of sources) {
    if (!Array.isArray(metadata?.libraries)) return { level: 'unknown' };
    for (const lib of metadata.libraries) {
      const match = /^org\.apache\.logging\.log4j:log4j-core:([^:]+)$/.exec(lib?.name);
      if (match) versions.add(match[1]);
    }
  }
  if (versions.size !== 1) return { level: 'unknown' };
  const [version] = versions;
  if (/^2\.0-beta9$/.test(version)) return {level:'affected', version, cve:'CVE-2021-44228'};
  const match = /^2\.(0|[1-9]\d{0,3})(?:\.(0|[1-9]\d{0,3}))?$/.exec(version);
  if (!match) return { level: 'unknown' };
  const minor = Number(match[1]), patch = Number(match[2] || 0);
  const fixed = minor === 3 && patch >= 1 || minor === 12 && patch >= 3;
  if (fixed || minor >= 17) return { level: 'patched', version };
  const cve = minor < 15 && !(minor === 12 && patch === 2) ? 'CVE-2021-44228'
    : minor < 16 ? 'CVE-2021-45046' : 'CVE-2021-45105';
  return { level: 'affected', version, cve };
}

function loggingOptions(metadata, jvm, config = path.join(__dirname, 'log4j2_112-116.xml')) {
  const legacy = /^1\.16(?:\.|$)/.test(metadata.id);
  const noLookups = /^1\.17(?:\.|$)|^1\.18$/.test(metadata.id);
  // Weekly snapshots do not have a dotted release ID. Check their library
  // coordinates as well, including cached, pre-hotfix vanilla metadata.
  const oldLibrary = metadata.libraries?.some(lib =>
    /^org\.apache\.logging\.log4j:log4j-core:2\.(?:[7-9]|1[0-4])(?:\.|$)/.test(lib.name));
  if (!legacy && !noLookups && !oldLibrary) return {};
  if (jvm.some(arg => /^-Dlog4j2?\.(?:configurationFile|formatMsgNoLookups|enableJndi\w*)(?:=|$)/i.test(arg))) {
    throw new Error('Remove conflicting Log4j overrides from the profile JVM options.');
  }
  if (noLookups) return {}; // MCLC 3 supplies formatMsgNoLookups for 1.17 and 1.18.
  const hash = crypto.createHash('sha256').update(fs.readFileSync(config)).digest('hex');
  if (hash !== '29534615b561487bccd3f2ec859b172bc642096cef4f8606754ead7eca5050dd') {
    throw new Error('Invalid Mojang Log4j configuration. Reinstall UNIQUE Launcher.');
  }
  return { logj4ConfigurationFile: config }; // MCLC option spelling
}

// Keep existing profiles offline-capable. New profiles use MCLC's assetRoot
// override and one verified, content-addressed object tree per storage root.
function assetStorage(root, shared) {
  return fs.existsSync(path.join(root, 'assets', 'indexes')) ? root : shared;
}

async function prepareAssetIndex(root, metadata, custom, downloadFile) {
  const aliasId = custom || metadata.id;
  if (typeof aliasId !== 'string') throw new Error('Invalid asset alias');
  if (!/^[a-z0-9][a-z0-9._+-]*$/i.test(aliasId)) throw new Error('Invalid asset alias');
  const index = metadata.assetIndex;
  if (!index?.url || !/^[a-z0-9._-]+$/i.test(index.id) || !/^[a-f0-9]{40}$/i.test(index.sha1)) {
    throw new Error('Invalid Minecraft asset index metadata');
  }
  const folder = path.join(root, 'assets', 'indexes');
  const canonical = path.join(folder, index.id + '.json');
  const alias = path.join(folder, (custom || metadata.id) + '.json');
  const valid = async file => {
    try {
      return crypto.createHash('sha1').update(await fs.promises.readFile(file)).digest('hex') === index.sha1;
    } catch { return false; }
  };
  await fs.promises.mkdir(folder, { recursive: true });
  if (!await valid(canonical)) {
    if (alias !== canonical && await valid(alias)) await fs.promises.copyFile(alias, canonical);
    else await downloadFile(index.url, canonical, null, { size: index.size, hashes: { sha1: index.sha1 } });
  }
  return index.id;
}

// MCLC 3.18 opens every asset simultaneously and enumerates the full index
// on every completion. Keep verification and repair bounded per launch.
async function verifyAssets(root, id, downloadFile, checkpoint, progress) {
  const folder = path.join(root, 'assets');
  const index = JSON.parse(await fs.promises.readFile(path.join(folder, 'indexes', id + '.json'), 'utf8'));
  const unique = new Map();
  for (const asset of Object.values(index.objects)) {
    if (!/^[a-f0-9]{40}$/.test(asset.hash)) throw new Error('Invalid Minecraft asset hash');
    if (!Number.isSafeInteger(asset.size) || asset.size < 0 ||
        (unique.has(asset.hash) && unique.get(asset.hash).size !== asset.size)) {
      throw new Error('Invalid Minecraft asset size');
    }
    unique.set(asset.hash, asset);
  }
  const objects = [...unique.values()];
  if (!objects.length) throw new Error('Empty Minecraft asset index');
  let next = 0, finished = 0, failure;
  async function worker() {
    let buffer;
    try {
      while (!failure && next < objects.length) {
        checkpoint();
        const { hash, size } = objects[next++];
        const relative = hash.slice(0, 2) + '/' + hash;
        const file = path.join(folder, 'objects', relative);
        // One reusable buffer per worker, even if a damaged file is much larger
        // than its declared size. Read one extra byte to detect trailing data.
        const handle = await fs.promises.open(file, 'r').catch(() => null);
        let valid = false;
        if (handle) {
          try {
            buffer ||= Buffer.allocUnsafe(256 * 1024);
            const digest = crypto.createHash('sha1');
            let offset = 0;
            while (offset <= size) {
              if (offset) checkpoint();
              const chunk = await handle.read(buffer, 0, Math.min(buffer.length, size-offset+1), offset).catch(() => null);
              if (!chunk) break;
              if (!chunk.bytesRead) {
                valid = offset === size && digest.digest('hex') === hash;
                break;
              }
              digest.update(buffer.subarray(0, chunk.bytesRead));
              offset += chunk.bytesRead;
            }
          } finally { await handle.close(); }
        }
        if (!valid) {
          checkpoint();
          await downloadFile('https://resources.download.minecraft.net/' + relative, file, null, { size, hashes: { sha1: hash } });
        }
        if (++finished % 128 === 0 || finished === objects.length) progress(Math.floor(100 * finished / objects.length));
      }
    } catch (error) { failure ||= error; }
  }
  progress(0);
  await Promise.all(Array.from({ length: Math.min(12, objects.length) }, worker));
  if (failure) throw failure;
}

function createClient(Client, assets) {
  return new class extends Client {
    createGameDirectory() {
      super.createGameDirectory();
      this.handler.getAssets = assets;
    }
  }();
}

module.exports = { assetStorage, loggingRisk, loggingOptions, prepareAssetIndex, verifyAssets, createClient };
