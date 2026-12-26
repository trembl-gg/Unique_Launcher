'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { horizonCatalog, inspectHorizonClient, resourceVersion } = require('./horizon-client');
const { readCompactResources, AUDIO_PREFIX } = require('./horizon-resources');

async function present(file, size) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size > 0 && (size == null || stat.size === size);
  } catch { return false; }
}

async function json(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch { return null; }
}

// Stop at the first missing batch. A complete Minecraft index has thousands of objects.
async function complete(entries, check) {
  for (let i = 0; i < entries.length; i += 32) {
    if (!(await Promise.all(entries.slice(i, i + 32).map(check))).every(Boolean)) return false;
  }
  return true;
}

async function javaAssets(root, id) {
  if (!/^[\w.-]+$/.test(id || '')) return false;
  const index = await json(path.join(root, 'assets', 'indexes', id + '.json'));
  const objects = Object.values(index?.objects || {});
  return objects.length > 0 && complete(objects, object => {
    const hash = object?.hash;
    return /^[a-f0-9]{40}$/.test(hash) && present(path.join(root, 'assets', 'objects', hash.slice(0, 2), hash), object.size);
  });
}

function estimatedJava(version) {
  if (/^26\.\d+/.test(version)) return 25;
  const release = /^1\.(\d+)(?:\.(\d+))?$/.exec(version);
  if (!release) return null;
  const minor = Number(release[1]);
  if (minor > 20 || (minor === 20 && Number(release[2]) >= 5)) return 21;
  if (minor === 17) return 16;
  return minor < 17 ? 8 : 17;
}

async function checkJava({ root, sharedRoot = root, settings, resolveJava, manifestUrl, getJson }, version, add) {
  const base = path.join(root, 'versions', version, version);
  const local = await json(base + '.json');
  let metadata = local?.id === version ? local : null;
  if (!metadata) {
    try {
      const manifest = await getJson(manifestUrl);
      const entry = manifest.versions.find(item => item.id === version);
      if (!entry) return add('unknownVersion', 'error');
      if (new URL(entry.url).origin === new URL(manifestUrl).origin) {
        const remote = await getJson(entry.url);
        if (remote?.id === version) metadata = remote;
      }
    } catch { /* Offline first launch. Label the estimate explicitly. */ }
  }
  const major = Number(metadata?.javaVersion?.majorVersion);
  const minimum = Number.isSafeInteger(major) && major > 0 ? major : (metadata ? 17 : estimatedJava(version));
  if (!metadata && minimum) add('offline', 'info');
  if (minimum) {
    try {
      const java = resolveJava(settings.javaPath, minimum);
      add('java', 'ok', { minimum, installed: java.major });
    } catch (error) {
      if (error.code !== 'JAVA_REQUIRED') throw error;
      add('javaMissing', 'error', { minimum });
    }
  } else add('javaUnknown', 'info');
  const ready = local?.id === version && await present(base + '.jar', metadata?.downloads?.client?.size)
    && await javaAssets(require('./minecraft-runtime').assetStorage(root, sharedRoot), metadata.assetIndex?.id || metadata.assets);
  add(ready ? 'files' : 'download', ready ? 'ok' : 'info');
}

async function checkRust({ settings, session, cacheRoot, catalog = horizonCatalog, inspect = inspectHorizonClient }, version, add) {
  const client = catalog(settings).get(version);
  const { horizonExecutable, horizonResources } = client || settings;
  if (!horizonExecutable || !await present(horizonExecutable)) add('clientMissing', 'error');
  else {
    try {
      const actual = await inspect(horizonExecutable);
      if (actual === version) add('client', 'ok');
      else if (actual) add('clientVersion', 'error', { actual });
      else add('clientInvalid', 'error');
    } catch { add('clientInvalid', 'error'); }
  }

  const resourcesVersion = horizonResources && resourceVersion(horizonResources);
  if (resourcesVersion !== version) {
    if (resourcesVersion) add('resourceVersion', 'error', { actual: resourcesVersion });
    else add('resourcesMissing', 'error');
  } else {
    try {
      const compact = await readCompactResources(horizonResources);
      let folder = horizonResources;
      if (compact) {
        const target = path.join(cacheRoot, compact.manifest.coreHash);
        if (await present(path.join(target, '.unique-core-ready'))) folder = target;
      }
      const index = await json(path.join(folder, 'asset-index.json'));
      const objects = Object.entries(index?.objects || {});
      const files = ['facts.json', 'registries.json', 'items.json', 'assets/pack.mcmeta'];
      if (!client || !objects.length || resourceVersion(folder) !== version ||
          !await complete(files, file => present(path.join(folder, file)))) {
        add('resourcesMissing', 'error');
      } else {
        add('files', 'ok');
        const audio = compact?.audio || objects.filter(([name]) => name.startsWith(AUDIO_PREFIX));
        const ready = await complete(audio, ([name, object]) => /^minecraft\/sounds\/(?:[\w-]+\/)*[\w.-]+\.ogg$/.test(name)
          && present(path.join(folder, 'assets', name), object?.size));
        if (!ready) add(compact ? 'audio' : 'audioMissing', compact ? 'info' : 'error');
      }
    } catch { add('resourcesMissing', 'error'); }
  }
  if (!settings.experiments?.rustMinecraft) add('rustDisabled', 'error');
  if (session.guest || !session.microsoft) add('account', 'error');
}

async function checkBuild(options) {
  const { minecraftVersion: version, engine } = options.instance;
  const checks = [];
  const add = (code, level, details) => checks.push({ code, level, ...details });
  if (typeof version !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(version || '')) add('unknownVersion', 'error');
  else if (engine === 'horizon') await checkRust(options, version, add);
  else await checkJava(options, version, add);
  return checks;
}

module.exports = { checkBuild };
