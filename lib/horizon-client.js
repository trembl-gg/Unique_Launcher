const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

function resourceVersion(folder) {
  try {
    const { minecraft } = JSON.parse(fs.readFileSync(path.join(folder, 'horizon-resources.json'), 'utf8'));
    if (typeof minecraft === 'string' && /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(minecraft)) return minecraft;
  } catch { /* Missing or incomplete installation. */ }
  return '';
}

function directories(root) {
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => path.join(root, entry.name)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  } catch { return []; }
}

function horizonCatalog(settings = {}, root = path.join(__dirname, '..'), versionsRoot = path.join(process.env.APPDATA || '', 'horizon-launcher', 'versions')) {
  const versions = new Map();
  function add(horizonExecutable, horizonResources) {
    if (!horizonExecutable || !horizonResources || !fs.existsSync(horizonExecutable)) return;
    const version = resourceVersion(horizonResources);
    if (version && !versions.has(version)) versions.set(version, { horizonExecutable, horizonResources });
  }
  for (const id of ['26.3', '26.4.1']) {
    const pair = settings.horizonInstallations?.[id];
    if (pair?.horizonResources && resourceVersion(pair.horizonResources) === id) add(pair.horizonExecutable, pair.horizonResources);
  }
  add(settings.horizonExecutable, settings.horizonResources);
  function scan(dir, resources) {
    for (const folder of directories(resources)) add(path.join(dir, 'horizon-client.exe'), folder);
  }
  scan(path.join(root, 'horizon'), path.join(root, 'horizon', 'resources'));
  for (const dir of directories(versionsRoot)) scan(dir, path.join(dir, '.local', 'horizon-client'));
  return versions;
}

function findHorizonInstallation(root, versionsRoot) {
  return horizonCatalog({}, root, versionsRoot).values().next().value || { horizonExecutable: '', horizonResources: '' };
}

function resolveHorizonPaths(settings, fallback) {
  const executable = typeof settings.horizonExecutable === 'string' ? settings.horizonExecutable : '';
  const resources = typeof settings.horizonResources === 'string' ? settings.horizonResources : '';
  return {
    horizonExecutable: executable && fs.existsSync(executable) ? executable : fallback.horizonExecutable,
    horizonResources: resources && fs.existsSync(resources) ? resources : fallback.horizonResources
  };
}

async function inspectHorizonClient(executable, execute = execFile) {
  if (typeof executable !== 'string' || !path.isAbsolute(executable) || !/^horizon-client(?:\.exe)?$/i.test(path.basename(executable)) || (!fs.existsSync(executable) || !fs.statSync(executable).isFile())) {
    throw new Error('Выберите horizon-client.exe в настройках Horizon.');
  }
  const api = await new Promise((resolve, reject) => {
    execute(executable, ['--launch-api'], { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) return reject(new Error('Клиент не поддерживает Horizon Launch API. Обновите Horizon.'));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Horizon вернул некорректное описание Launch API.')); }
    });
  });
  const required = ['--resources', '--game-dir', '--home', '--session-stdin'];
  if (!/^0\.1\./.test(api.launch_api || '') || !required.every(name => api.options?.some(option => option.name === name))) {
    throw new Error('Несовместимый Horizon Launch API: требуется 0.1 с передачей сессии через stdin.');
  }
  return api.minecraft;
}

async function prepareHorizonLaunch({ executable, resources, root, auth, minecraftVersion }, execute = execFile) {
  if (!auth?.access_token || !auth?.uuid || !auth?.name) throw new Error('Для Horizon войдите в Microsoft-аккаунт с Minecraft Java Edition.');
  if (typeof resources !== 'string' || !path.isAbsolute(resources) || (!fs.existsSync(resources) || !fs.statSync(resources).isDirectory())) throw new Error('Выберите папку подготовленных ресурсов Horizon.');
  const version = await inspectHorizonClient(executable, execute);
  const assetsVersion = resourceVersion(resources);
  if (minecraftVersion && (version !== minecraftVersion || assetsVersion !== minecraftVersion)) {
    throw new Error('Для Minecraft ' + minecraftVersion + ' нужен совместимый клиент Horizon и его ресурсы. Версия клиента: ' + (version || 'неизвестна') +
      '. Версия ресурсов: ' + (assetsVersion || 'неизвестна') + '. В настройках Horizon выберите клиент и папку ресурсов для ' + minecraftVersion + '.');
  }
  fs.mkdirSync(root, { recursive: true });
  return {
    executable, root,
    args: ['--resources', resources, '--game-dir', root, '--home', root, '--session-stdin'],
    session: { name: auth.name, uuid: auth.uuid, access_token: auth.access_token, user_type: 'msa' }
  };
}

function startHorizon(plan, createProcess = spawn) {
  return createProcess(plan.executable, plan.args, { cwd: plan.root, windowsHide: false, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
}

module.exports = { inspectHorizonClient, resourceVersion, horizonCatalog, prepareHorizonLaunch, startHorizon, findHorizonInstallation, resolveHorizonPaths };
