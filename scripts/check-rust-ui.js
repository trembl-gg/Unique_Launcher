const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { chromium } = require(process.env.UNIQUE_PLAYWRIGHT_MODULE);

// Explicit opt-in. The normal UI suite never opens a user's Workshop scene.
async function checkWallpaperEngine(page, sceneId, pid) {
  assert.match(sceneId, /^[0-9]{1,20}$/);
  await page.check('#wallpaper-engine-enabled');
  const picker = page.locator('[data-select-id="wallpaper-engine-scene"]');
  await picker.locator('.custom-select-button').click();
  await picker.locator(`[data-value="${sceneId}"]`).click();
  await page.waitForFunction(() => document.body.dataset.wallpaperEngine === 'live');
  assert(await page.isChecked('#wallpaper-engine-muted'));
  assert(await page.isVisible('#scene-settings'));
  await page.locator('#scene-rate').press('ArrowLeft');
  await page.waitForFunction(id => currentSettings.wallpaperEngine.scenes[id]?.rate === 95, sceneId);
  await page.click('#scene-reset');
  await page.waitForFunction(id => currentSettings.wallpaperEngine.scenes[id]?.rate === 100, sceneId);
  const changed = await page.evaluate(async () => {
    const source = document.querySelector('#wallpaper-engine-frame');
    const sample = Object.assign(document.createElement('canvas'), { width: 128, height: 72 });
    const context = sample.getContext('2d', { willReadFrequently: true });
    let previous, changed = 0;
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      context.drawImage(source, 0, 0, sample.width, sample.height);
      const { data } = context.getImageData(0, 0, sample.width, sample.height);
      if (previous && data.some((value, index) => value !== previous[index])) changed++;
      previous = data;
    }
    return changed;
  });
  assert(changed > 1, 'Expected motion in the captured Workshop scene');
  await page.evaluate(() => setLaunchActive(true, true));
  await page.waitForFunction(() => !document.body.dataset.wallpaperEngine && !document.querySelector('#wallpaper-engine-frame').width);
  await page.evaluate(() => setLaunchActive(false));
  await page.waitForFunction(() => document.body.dataset.wallpaperEngine === 'live');
  await page.uncheck('#wallpaper-engine-enabled');
  assert(await page.isHidden('#wallpaper-engine-frame'));
  if (process.env.UNIQUE_TEST_WALLPAPER_HANDLES === '1') {
    const handles = async () => {
      await page.waitForTimeout(1500);
      return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command',
        '(Get-Process -Id ' + pid + ').HandleCount'], { windowsHide: true, encoding: 'utf8' }));
    };
    let warm;
    for (let cycle = 1; cycle <= 25; cycle++) {
      await page.check('#wallpaper-engine-enabled');
      await page.waitForFunction(() => document.body.dataset.wallpaperEngine === 'live');
      await page.uncheck('#wallpaper-engine-enabled');
      await page.waitForFunction(() => !document.querySelector('#wallpaper-engine-frame').width);
      if (cycle === 5) warm = await handles();
    }
    const final = await handles();
    console.log('Launcher handles after warm-up and 20 cycles:', warm, final);
    assert(final > 0 && final <= warm);
  }
  console.log(`PASS: Workshop ${sceneId}, ${changed}/9 changing samples, pause and resume`);
}

(async () => {
  const root = process.cwd();
  const executable = path.resolve(process.argv[2] || 'target/debug/unique-launcher.exe');
  const resources = path.resolve(process.argv[3] || root);
  const reference = process.argv[4] && path.resolve(process.argv[4]);
  assert(fs.existsSync(executable), 'Build the Rust executable first');
  assert(fs.existsSync(path.join(resources, 'renderer/index.html')), 'Launcher resources are missing');
  assert(fs.existsSync(path.join(path.dirname(executable), 'WebView2Loader.dll')), 'Place WebView2Loader.dll beside the Rust executable, as in the packaged build');
  if (reference) {
    const renderer = path.join(reference, 'renderer');
    const files = fs.readdirSync(renderer, { recursive: true }).filter(file => fs.statSync(path.join(renderer, file)).isFile());
    for (const file of files) {
      const hash = filename => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
      assert.equal(hash(path.join(resources, 'renderer', file)), hash(path.join(renderer, file)), `1.0.0 renderer changed: ${file}`);
    }
    console.log(`PASS: all ${files.length} renderer assets match the 1.0.0 reference byte for byte`);
  }
  fs.mkdirSync('.tools', { recursive: true });
  const profile = fs.mkdtempSync(path.join(root, '.tools/rust-ui-qa-'));
  const roaming = path.join(profile, 'roaming');
  fs.mkdirSync(path.join(roaming, 'minecraft-launcher/minecraft'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'roaming/minecraft-launcher/launcher-data.json'),
    JSON.stringify({ gameStorageRoot: path.join(profile, 'roaming/minecraft-launcher/minecraft') }));
  const client = path.join(roaming, 'horizon-launcher/versions/ui-test');
  const resourcesDir = path.join(client, '.local/horizon-client/1.21.1');
  fs.mkdirSync(resourcesDir, { recursive: true });
  fs.writeFileSync(path.join(client, 'horizon-client.exe'), 'UI fixture, never executed');
  fs.writeFileSync(path.join(resourcesDir, 'horizon-resources.json'), '{"minecraft":"1.21.1"}');
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const child = spawn(executable, [], { cwd: resources, windowsHide: false, stdio: 'ignore', env: {
    ...process.env,
    APPDATA: roaming,
    LOCALAPPDATA: path.join(profile, 'local'),
    UNIQUE_NATIVE_DATA: path.join(profile, 'native'),
    UNIQUE_NODE_PATH: process.execPath,
    UNIQUE_WEBVIEW2_ROOT: resources,
    UNIQUE_DISCORD_CLIENT_ID: '0',
    UNIQUE_UI_TEST_PORT: String(port)
  } });
  let spawnError, exited = false, browser, passed = false;
  console.log(`Rust UI test PID=${child.pid}, CDP port=${port}`);
  const exit = new Promise(resolve => {
    child.once('error', error => { spawnError = error; exited = true; resolve(); });
    child.once('exit', () => { exited = true; resolve(); });
  });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      if (spawnError) throw spawnError;
      assert(!exited, `Rust launcher exited before WebView2 was ready (code ${child.exitCode})`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) });
        if (response.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(ready, 'Rust WebView2 startup timed out');
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    let page;
    for (let attempt = 0; attempt < 200; attempt++) {
      page = browser.contexts()[0].pages().find(page => page.url().includes('unique.localhost/renderer/index.html'));
      if (page) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(page, `Original renderer did not load; open pages: ${browser.contexts()[0].pages().map(p => p.url()).join(', ')}`);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('#startup-screen').waitFor({ state: 'hidden' });
    await page.fill('#guest-nick', 'RustUIQA');
    await page.click('#guest-button');
    await page.locator('#launcher-screen').waitFor({ state: 'visible' });
    await page.waitForFunction(() => systemInfo && currentSettings);
    await page.evaluate(() => document.fonts.ready);
    assert(await page.locator('.app-rail').isVisible());
    assert(await page.locator('.window-titlebar').isVisible());
    assert.equal(await page.evaluate(() => systemInfo.appVersion), require('../package.json').version);
    const capture = async name => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: `.tools/qa-rust-original-${name}.png` });
    };
    await capture('home');
    await page.click('#rail-open-library');
    assert(await page.locator('#instance-name').isHidden());
    await page.click('#rail-create-instance');
    assert(await page.locator('#instance-list').isHidden());
    await capture('create');
    await page.fill('#instance-name', 'Rust UI 1.0.1');
    await page.click('#create-instance');
    await page.waitForFunction(() => document.querySelector('#instance-list').textContent.includes('Rust UI 1.0.1'));
    await page.locator('#instance-list').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#launcher-screen').getAttribute('data-active-section'), 'library');
    await capture('library');
    await page.click('#rail-create-instance');
    await page.click('#engine-picker [data-engine="horizon"]');
    await page.waitForFunction(() => !document.getElementById('refresh-versions').disabled);
    await page.evaluate(() => {
      const field = document.getElementById('instance-version');
      field.value = '1.21.1';
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.fill('#instance-name', 'Horizon QA');
    await page.click('#create-instance');
    await page.locator('#instance-list').waitFor({ state: 'visible' });
    await page.click('#engine-filter [data-engine="horizon"]');
    assert.equal(await page.locator('.instance-card').count(), 1);
    assert((await page.locator('.instance-card').textContent()).includes('Horizon QA'));
    await page.click('#engine-filter [data-engine="java"]');
    assert.equal(await page.locator('.instance-card').count(), 1);
    await page.locator('[data-section="main"]:visible').first().click();
    const play = page.locator('#launch-button');
    assert.equal(await page.locator('.game-launch-buttons button').count(), 1);
    assert.equal(await play.textContent(), 'Играть (RUST)');
    await page.click('#check-build');
    await page.locator('#action-dialog[open]').waitFor();
    assert.match(await page.innerText('#build-check-results'), /Microsoft/);
    assert.match(await page.innerText('#build-check-results'), /Horizon/);
    await capture('check-horizon');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement.id === 'check-build');
    await play.click();
    await page.waitForFunction(() => document.getElementById('horizon-status').textContent.includes('Microsoft'));
    assert.equal(await play.textContent(), 'Играть (RUST)');
    await page.evaluate(() => setLaunchActive(true, true));
    assert.equal(await play.textContent(), 'Остановить');
    await page.evaluate(() => setLaunchActive(false));
    assert.equal(await play.textContent(), 'Играть (RUST)');
    await capture('horizon-instance');
    await page.click('#rail-open-library');
    await page.click('#engine-filter [data-engine="java"]');
    await page.click('.instance-select');
    await page.waitForFunction(() => document.getElementById('launch-button').textContent === 'Играть');
    await page.locator('[data-section="settings"]:visible').first().click();
    for (const tab of ['game', 'debug', 'experiments', 'info']) await page.click(`[data-settings-tab="${tab}"]`);
    assert.equal(await page.locator('[data-settings-tab="technical"], #repair-game').count(), 0);
    await page.click('[data-settings-tab="game"]');
    assert(await page.isHidden('#wallpaper-engine-frame'));
    if (process.env.UNIQUE_TEST_WORKSHOP_SCENE) await checkWallpaperEngine(page, process.env.UNIQUE_TEST_WORKSHOP_SCENE, child.pid);
    await page.evaluate(async () => { fields.reduceMotion.checked = true; await saveSettings(); });
    assert.equal(await page.locator('#space-canvas').evaluate(canvas => canvas.width * canvas.height), 0);
    await capture('settings');
    await page.click('#active-user');
    await page.waitForFunction(() => document.querySelector('#launcher-screen').dataset.activeSection === 'profile');
    await capture('profile');
    await page.locator('[data-section="main"]:visible').first().click();
    await capture('reduced-motion');
    assert.equal(await page.evaluate(() => window.__UNIQUE_RUST__), true);
    assert.deepEqual(errors, []);
    console.log('PASS: actual Rust EXE, original renderer, separate instance menus, offline login, instance creation, settings, profile, fonts and reduced motion');
    await page.evaluate(() => window.api.windowControl('close')).catch(() => {});
    await Promise.race([exit, new Promise((_, reject) => setTimeout(() => reject(Error('Rust launcher failed to close')), 5000).unref())]);
    passed = true;
  } finally {
    if (!exited) { child.kill(); await exit; }
    if (browser) await browser.close().catch(() => {});
    if (passed) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    else console.error(`Test profile and logs retained: ${profile}`);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
