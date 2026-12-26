const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { LaunchSession } = require('../lib/launch-session');
const { SettingsService } = require('../lib/settings-service');
const { memoryBudget } = require('../lib/memory-budget');
const { DiscordActivity } = require('../lib/discord-activity');
const { DiscordPresence } = require('../lib/discord-presence');

async function run() {
  let finished = 0;
  const preparation = new LaunchSession({ onFinish: () => finished++ });
  assert.equal((await preparation.stop()).stopped, false);
  assert.throws(() => preparation.checkpoint(), { code: 'LAUNCH_CANCELLED' });
  preparation.finish(); preparation.finish();
  assert.equal(finished, 1);

  const process = new EventEmitter();
  process.pid = 123; process.exitCode = null;
  process.kill = () => assert.fail('A normal close must not kill Minecraft');
  const running = new LaunchSession({
    platform: 'win32', onFinish: () => finished++,
    execute: (file, args, options, callback) => {
      assert.equal(file, 'powershell.exe');
      assert.match(args.at(-1), /CloseMainWindow/);
      assert.equal(options.windowsHide, true);
      callback(null, 'True');
    }
  });
  running.attach(process);
  assert.equal((await running.stop()).success, true);
  assert.equal(running.finished, false, 'wait for actual process exit');
  assert.equal(running.cancelled, false);
  process.emit('close', 0); running.finish();
  assert.equal(finished, 2);

  const disk = new Map();
  const makeSettings = () => new SettingsService({
    store: { get: (k, fallback) => structuredClone(disk.get(k) ?? fallback), set: (k, v) => disk.set(k, structuredClone(v)) },
    userKey: 'users', globalKey: 'settings', server: { name: 'Minecraft' },
    normalizeLoader: value => value || 'fabric', resolveServer: () => null
  });
  const settings = makeSettings();
  assert.equal(settings.getDefaultSettings().appearance.starBackground, false);
  settings.saveSettings({ appearance: { newYear: true, theme: 'light' } }, 'Winter');
  assert.equal(makeSettings().getSettings('Winter').appearance.newYear, true);
  settings.saveSettings({ appearance: { newYear: false } }, 'Winter');
  assert.equal(makeSettings().getSettings('Winter').appearance.theme, 'light');
  settings.saveSettings({ appearance: { starBackground: true } }, 'Stars');
  assert.equal(makeSettings().getSettings('Stars').appearance.starBackground, true);
  settings.saveSettings({ appearance: { starBackground: 'true' } }, 'Stars');
  assert.equal(makeSettings().getSettings('Stars').appearance.starBackground, false);
  const quiet = { muted: true, volume: 30, scenes: {} };
  const scene = { ...quiet, enabled: true, sceneId: '1271550451', dim: 20 };
  settings.saveSettings({ wallpaperEngine: scene, appearance: { newYear: true }, wallpaper: 'banner.png' }, 'Scene');
  settings.saveSettings({ appearance: { starBackground: true } }, 'Scene');
  const withScene = makeSettings().getSettings('Scene');
  assert.deepEqual(withScene.wallpaperEngine, scene);
  assert.equal(withScene.appearance.newYear, true);
  const horizonInstallations = { '26.4.1':{horizonExecutable:'C:/qa/horizon-client.exe',horizonResources:'C:/qa/assets'} };
  settings.saveSettings({ appearance:{ season:'auto', seasonOffer:'winter-2026', theme:'oled', snowSpeed:0 },
    personalization:{pickerRadius:22}, horizonInstallations }, 'Calendar');
  const reopened = makeSettings().getSettings('Calendar');
  assert.equal(reopened.appearance.season,'auto');
  assert.equal(reopened.appearance.seasonOffer,'winter-2026');
  assert.equal(reopened.appearance.theme,'oled');
  assert.equal(reopened.appearance.snowSpeed,0);
  assert.equal(reopened.personalization.pickerRadius,22);
  assert.deepEqual(reopened.horizonInstallations,horizonInstallations);
  assert.equal(withScene.wallpaper, 'banner.png');
  assert.deepEqual(makeSettings().getSettings('Other').wallpaperEngine, { ...quiet, enabled: false, sceneId: '', dim: 35 });
  settings.saveSettings({ wallpaperEngine: { dim: 999 } }, 'Scene');
  assert.deepEqual(makeSettings().getSettings('Scene').wallpaperEngine, { ...scene, dim: 90 });
  settings.saveSettings({ wallpaperEngine: { enabled: 'yes', sceneId: '../project.json', dim: null } }, 'Scene');
  assert.deepEqual(makeSettings().getSettings('Scene').wallpaperEngine, { ...quiet, enabled: false, sceneId: '', dim: 35 });
  settings.saveSettings({ sound: { clickVolume: 156, clicks: true }, wallpaperEngine: {
    volume: -4, muted: false, scenes: { bad: {}, '125': { rate: 900, properties: { clock: true, name: 'Hi', broken: {} } } }
  } }, 'Scene');
  const custom = makeSettings().getSettings('Scene');
  assert.equal(custom.sound.clicks, true);
  assert.equal(custom.sound.clickVolume, 100);
  assert.equal(custom.wallpaperEngine.volume, 0);
  assert.equal(custom.wallpaperEngine.muted, false);
  assert.deepEqual(custom.wallpaperEngine.scenes, { '125': { rate: 200, properties: { clock: true, name: 'Hi' } } });
  settings.saveSettings({ appearance: { theme: 'oled', transparency: 50, sidebarCollapsed: true } }, 'OLED');
  assert.deepEqual(makeSettings().getSettings('OLED').appearance, { theme: 'oled', accent: 'emerald', reduceMotion: false, newYear: false, snowSpeed: 100, starBackground: false, transparency: 50, sidebarCollapsed: true });
  for (const [input, expected] of [[-5, 0], [500, 70], ['invalid', 0], [Infinity, 70]]) {
    settings.saveSettings({ appearance: { transparency: input } }, 'Bounds');
    assert.equal(makeSettings().getSettings('Bounds').appearance.transparency, expected);
  }
  settings.saveSettings({ ...settings.getDefaultSettings(), memory: { max: 6144 }, appearance: { accent: '#abcdef', theme: 'deep' }, experiments: { spotifyTheme: true, visualizer: true } }, 'Player');
  const restored = makeSettings().getSettings('Player');
  assert.equal(restored.memory.max, Math.min(6144, memoryBudget()));
  assert.equal(restored.appearance.accent, '#abcdef');
  assert.deepEqual(restored.experiments, { spotifyTheme: true, visualizer: true, streamerMode: false, rustMinecraft: true });
  settings.saveSettings({ ...restored, experiments: { ...restored.experiments, rustMinecraft: false } }, 'OptOut');
  assert.equal(makeSettings().getSettings('OptOut').experiments.rustMinecraft, false);
  settings.saveSettings({ memory: { max: 4096 } }, 'OptOut');
  assert.equal(makeSettings().getSettings('OptOut').experiments.rustMinecraft, false);
  settings.saveSettings({ ...restored, experiments: { ...restored.experiments, rustMinecraft: true } }, 'Player');
  assert.equal(makeSettings().getSettings('Player').experiments.rustMinecraft, true);
  assert.equal(settings.saveSettings({ ...restored, experiments: { ...restored.experiments, streamerMode: true } }, 'Player').experiments.streamerMode, true);
  assert.equal(settings.saveSettings({ memory: { max: Infinity } }).memory.max, Math.min(4096, memoryBudget()));

  settings.saveSettings({ ...restored, activeInstanceId: 'test', hideLauncherDuringGame: false }, 'Partial');
  const partial = settings.saveSettings({ appearance: { sidebarCollapsed: true } }, 'Partial');
  assert.equal(partial.activeInstanceId, 'test'); assert.equal(partial.hideLauncherDuringGame, false);
  assert.equal(partial.appearance.theme, 'deep'); assert.equal(partial.experiments.spotifyTheme, true);

  const activity = new DiscordActivity('UNIQUE LAUNCHER');
  assert.match(activity.create({ nickname: 'Player', memoryMax: 6144, microsoft: true }).state, /Microsoft/);
  assert.match(activity.create({ nickname: 'Player', remote: true }).state, /Офлайн/);
  assert.equal(activity.create({ memoryMax: 6144 }).details, 'Играет в Minecraft');
  assert.doesNotMatch(activity.create({ nickname: 'Player', microsoft: true, guest: true }).state, /Лицензия/);
  const presence = new DiscordPresence({ clientId: '', launcherName: 'UNIQUE' });
  presence.rpcConnecting = true;
  presence.disconnectDiscordRpc();
  assert.equal(presence.rpcConnecting, false);
  console.log('PASS: cancellation, graceful close, idempotent completion, settings persistence, RAM, RPC account types');
  const { InstanceRepository } = require('../lib/instance-repository');
  let instanceDisk = {};
  const context = new InstanceRepository({
    key: 'instances', normalizeModLoader: value => value,
    store: { get: () => structuredClone(instanceDisk), set: (key, value) => { instanceDisk = structuredClone(value); } }
  });
  context.upsertBuildInstance('Player', { id: 'one', name: 'My pack', favorite: true, icon: 'data:image/png;base64,aGVsbG8=' }, false);
  const saved = context.getBuildInstances('Player')[0];
  assert.equal(saved.favorite, true);
  assert.equal(saved.icon, 'data:image/png;base64,aGVsbG8=');
  assert.equal(context.normalizeBuildInstance({ ...saved, updatedAt: '2020-01-01' }).updatedAt, '2020-01-01');
  context.upsertBuildInstance('Player', { ...saved, name: 'Renamed' }, false);
  assert.equal(context.getBuildInstances('Player')[0].icon, saved.icon);
  assert.equal(context.normalizeBuildInstance({ icon: 'https://untrusted.example/image.svg' }).icon, '');
  assert.equal(context.normalizeBuildInstance({}).favorite, false);
  console.log('PASS: instance avatar and favorites persist across normalization and rename');
  const { RequestCache } = require('../lib/request-cache');
  let time = 0, requests = 0;
  const cache = new RequestCache({ ttlMs: 10, maxEntries: 2, maxBytes: 100, now: () => time });
  const fetchValue = async () => { requests++; return { value: 1 }; };
  const results = await Promise.all(Array.from({ length: 20 }, () => cache.get('same', fetchValue)));
  assert.equal(requests, 1);
  results[0].value = 99;
  assert.equal((await cache.get('same', fetchValue)).value, 1);
  time = 11;
  await cache.get('same', fetchValue);
  assert.equal(requests, 2);
  await cache.get('b', fetchValue); await cache.get('c', fetchValue);
  assert.equal(cache.entries.size, 2);
  assert(cache.bytes <= 100);
  await assert.rejects(cache.get('error', async () => { throw new Error('offline'); }));
  assert.equal(cache.pending.size, 0);
  assert.equal((await cache.get('error', fetchValue)).value, 1);
  const { JavaService } = require('../lib/java-service');
  let probes = 0;
  const java = new JavaService({ processes: { spawnSync: () => { probes++; return { stderr: 'openjdk version "21.0.1"' }; } } });
  assert.equal(java.getJavaMajorVersion(__filename), 21);
  assert.equal(java.getJavaMajorVersion(__filename), 21);
  assert.equal(probes, 1);
  assert.equal(java.parseJavaMajorVersion('java version "1.8.0_100"'), 8);
  {
    const { ManagedJava } = require('../lib/managed-java');
    const AdmZip = require('adm-zip');
    const fs = require('node:fs');
    const path = require('node:path');
    const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'unique-java-'));
    try {
      let downloads = 0;
      const pkg = { link: 'https://github.com/adoptium/temurin21-binaries/releases/download/test/java.zip',
        size: 123, checksum: 'a'.repeat(64) };
      const managed = new ManagedJava({
        root, getText: async () => JSON.stringify([{ binary: { package: pkg } }]),
        downloadFile: async (url, file, progress, integrity) => {
          downloads++;
          assert.equal(url, pkg.link);
          assert.deepEqual(integrity, { size: 123, hashes: { sha256: pkg.checksum } });
          const zip = new AdmZip();
          zip.addFile('jdk-21+1-jre/bin/java.exe', Buffer.from('mock'));
          zip.writeZip(file);
        },
        probe: file => fs.readFileSync(file, 'utf8') === 'mock' ? 21 : 0
      });
      await assert.rejects(managed.install(99));
      const [first, second] = await Promise.all([managed.install(21), managed.install(21)]);
      assert.equal(first, second);
      assert.equal(await managed.install(21), first);
      assert.deepEqual(managed.candidates(), [first]);
      assert.equal(downloads, 1);
      assert.deepEqual(fs.readdirSync(root), ['temurin-21']);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }
  console.log('PASS: 20 concurrent metadata reads = 1 request; cache limits, expiry, retry; Java probe reuse');
  const { LoaderService } = require('../lib/loader-service');
  const loader = new LoaderService({ normalizeModLoader: value => value, path: require('node:path'), os: require('node:os') });
  const core = require('../lib/launcher-core.node');
  assert.deepEqual(core.parseMavenVersions('<versions><version>1.0</version><version>2.0</version></versions>'), ['1.0', '2.0']);
  assert.equal(core.loaderRulesAllow([], {}), true);
  assert.equal(core.loaderRulesAllow([{ action: 'disallow' }], {}), false);
  assert.equal(core.mavenPath('org.example:test:1.0', true), 'org/example/test/1.0/test-1.0.jar');
  await assert.rejects(loader.ensureSelectedLoaderVersion('test', { modLoader: 'unknown' }));
  const fs = require('node:fs');
  const vm = require('node:vm');
  let reduced = true, enabled = true, nextFrame = 1, observerCallback;
  const frames = new Map(), listeners = new Map();
  const events = { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  let textureBuilds = 0;
  const drawing = new Proxy({}, { get: (target, key) => key === 'createImageData' ? (width, height) => {
    textureBuilds++; return { data: new Uint8ClampedArray(width * height * 4) };
  } : /Gradient$/.test(key) ? () => ({ addColorStop() {} }) : () => {} });
  const document = { ...events, hidden: false, body: { dataset: {}, classList: { contains: () => reduced } }, createElement: () => ({ getContext: () => drawing }) };
  const browser = { ...events, innerWidth: 800, innerHeight: 600, devicePixelRatio: 1 };
  const sandbox = vm.createContext({ window: browser, document, MutationObserver: class { constructor(cb) { observerCallback = cb; } observe() {} disconnect() {} }, requestAnimationFrame: cb => { const id = nextFrame++; frames.set(id, cb); return id; }, cancelAnimationFrame: id => frames.delete(id) });
  vm.runInContext(fs.readFileSync('renderer/ambient-background.js', 'utf8'), sandbox);
  const canvas = { style: {}, getContext: () => drawing };
  const background = new browser.AmbientBackground(canvas, () => ['1,2,3', '3,2,1'], () => enabled);
  const frame = time => { const [id, callback] = frames.entries().next().value; frames.delete(id); callback(time); };
  background.start();
  assert.equal(frames.size, 0, 'reduced motion schedules no canvas frames');
  assert.equal(canvas.width * canvas.height, 0, 'reduced motion allocates no sky backing store');
  assert.equal(textureBuilds, 0, 'reduced motion does not generate a nebula');
  reduced = false; observerCallback(); frame(200);
  assert.equal(frames.size, 1);
  frame(240);
  assert.equal(textureBuilds, 1, 'nebula texture is cached between animation frames');
  frame(9200);
  assert.equal(textureBuilds, 1, 'moving glows, stars and meteors reuse the texture');
  listeners.get('resize')(); frame(280);
  assert.equal(textureBuilds, 2, 'nebula texture follows window size');
  document.hidden = true; listeners.get('visibilitychange')();
  assert.equal(frames.size, 0, 'hidden canvas does not schedule frames');
  assert.equal(canvas.width * canvas.height, 0, 'hidden sky releases its backing store');
  document.hidden = false; browser.innerWidth = 3840; browser.innerHeight = 2160; browser.devicePixelRatio = 2;
  listeners.get('visibilitychange')(); frame(10000);
  assert(canvas.width * canvas.height <= 1440000, 'HiDPI sky has a bounded backing store');
  reduced = true; observerCallback();
  assert.equal(canvas.width * canvas.height, 0, 'enabling reduced motion releases an already animated sky');
  assert.equal(frames.size, 0);
  observerCallback(); listeners.get('resize')();
  assert.equal(frames.size, 0, 'theme and resize changes cannot restart reduced-motion canvas');
  reduced = false; observerCallback(); frame(10100);
  assert(canvas.width * canvas.height > 0, 'disabling reduced motion restores the animated sky');
  document.body.dataset.windowHidden = 'true'; listeners.get('visibilitychange')();
  assert.equal(canvas.width * canvas.height, 0, 'native hide releases the sky even before browser visibility updates');
  document.body.dataset.windowHidden = 'false'; enabled = false; observerCallback();
  assert.equal(canvas.width * canvas.height, 0, 'disabled star background releases its backing store');
  assert.equal(frames.size, 0, 'disabled star background schedules no frames');
  enabled = true; observerCallback();
  assert(canvas.width * canvas.height > 0, 'star background can be enabled again without restarting');
  background.dispose();
  assert.equal(listeners.size, 0);
  console.log('PASS: loader dispatch and rules; background stops in hidden/reduced-motion modes and releases listeners');

  // A dropped reply must not keep the wallpaper pending. Even a late mapping
  // needs releasing, and a frame must never resolve an unrelated bridge call.
  {
    let request, receive, timeout, released = 0;
    const bridge = {
      __UNIQUE_RUST__: true, addEventListener() {},
      ipc: { postMessage: text => { request = JSON.parse(text); } },
      chrome: { webview: {
        addEventListener: (name, callback) => { if (name === 'sharedbufferreceived') receive = callback; },
        releaseBuffer: () => released++
      } }
    };
    vm.runInNewContext(fs.readFileSync('renderer/webview2-bridge.js', 'utf8'), {
      window: bridge, setTimeout: fn => { timeout = fn; }, clearTimeout() {},
      VideoFrame: class { constructor(_buffer, options) { this.format = options.format; } }
    });
    const deliver = id => receive({ additionalData: { type: 'wallpaper-engine', id, width: 1, height: 1 }, getBuffer: () => new ArrayBuffer(4) });
    const dropped = bridge.api.wallpaperEngine.frame('session');
    timeout();
    await assert.rejects(dropped, /stalled/);
    deliver(request.id);
    const settingsRequest = bridge.api.getSettings({});
    deliver(request.id);
    bridge.__uniqueDispatch({ type: 'invoke-result', id: request.id, ok: true, result: 'settings' });
    assert.equal(await settingsRequest, 'settings');
    const next = bridge.api.wallpaperEngine.frame('session');
    deliver(request.id);
    assert.equal((await next).format, 'BGRX');
    assert.equal(released, 3);
  }
  if (require('node:process').platform === 'win32') {
    const childProcess = require('node:child_process');
    const originalSpawn = childProcess.spawn;
    const { createElectronShim } = require('../webview2/electron-shim');
    const shell = createElectronShim({ root: require('node:process').cwd(), handlers: new Map(), emitEvent() {} }).shell;
    try {
      let called = 0;
      childProcess.spawn = (file, args, options) => {
        called++;
        assert.equal(file, 'explorer.exe'); assert.deepEqual(args, [__dirname]);
          assert.equal(options.windowsHide, false); assert.equal(options.shell, undefined);
        const child = new EventEmitter(); child.unref = () => {};
        queueMicrotask(() => child.emit('spawn')); return child;
      };
      assert.equal(await shell.openPath(__dirname), '');
      assert.notEqual(await shell.openPath(require('node:path').join(__dirname, 'not-a-folder')), '');
      assert.equal(called, 1, 'missing folders are rejected before opening Explorer');
      childProcess.spawn = () => {
        const child = new EventEmitter(); queueMicrotask(() => child.emit('error', Error('Explorer unavailable'))); return child;
      };
      assert.equal(await shell.openPath(__dirname), 'Explorer unavailable');
    } finally { childProcess.spawn = originalSpawn; }
    console.log('PASS: directory opening uses Explorer, validates folders and reports spawn errors');
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
