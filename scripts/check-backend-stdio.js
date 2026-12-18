const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { PREFIX } = require('../lib/stdio-transport');

async function check() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'unique-rust-ipc-'));
  const root = path.resolve(process.argv[2] || '.');
  fs.mkdirSync(path.join(profile, 'roaming/minecraft-launcher/minecraft'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'roaming/minecraft-launcher/launcher-data.json'),
    JSON.stringify({ gameStorageRoot: path.join(profile, 'roaming/minecraft-launcher/minecraft') }));
  const child = spawn(process.execPath, [path.join(root, 'webview2/node-backend.js')], {
    cwd: root, windowsHide: true,
    env: { ...process.env, APPDATA: path.join(profile, 'roaming'), LOCALAPPDATA: path.join(profile, 'local'),
      UNIQUE_WEBVIEW2_ROOT: root, UNIQUE_BACKEND_TRANSPORT: 'stdio' },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const pending = new Map();
  child.once('exit', () => {
    for (const entry of pending.values()) entry.reject(new Error('Backend exited before replying.'));
    pending.clear();
  });
  let nextId = 1;
  const invoke = (channel, payload = null) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, channel, payload }) + '\n');
  });
  let ready;
  const started = new Promise(resolve => { ready = resolve; });
  let errors = '';
  child.stderr.on('data', bytes => { errors += bytes; });
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', line => {
    if (!line.startsWith(PREFIX)) return;
    const message = JSON.parse(line.slice(PREFIX.length));
    if (message.type === 'ready') ready(message);
    if (message.type === 'invoke-result') {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.ok) entry.resolve(message.result);
      else entry.reject(new Error(message.error));
    }
  });
  const deadline = setTimeout(() => {
    console.error('Backend integration timed out:', errors);
    child.kill();
  }, 15000);
  try {
    const startedOrExited = await Promise.race([started, exited.then(() => { throw new Error('Backend exited before readiness: ' + errors); })]);
    assert(startedOrExited.handlers > 60);
    const client = path.join(profile, 'roaming/horizon-launcher/versions/test');
    const resources = path.join(client, '.local/horizon-client/1.21.1');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(client, 'horizon-client.exe'), 'fixture');
    fs.writeFileSync(path.join(resources, 'horizon-resources.json'), '{"minecraft":"1.21.1"}');
    const settings = await invoke('get-settings');
    assert.equal(typeof settings.language, 'string');
    for (const language of ['ru', 'en', 'es']) {
      const notes = await invoke('updates-current-release', { language });
      assert.equal(notes.success, true);
      assert.equal(notes.release.version, require('../package.json').version);
      assert.equal(notes.release.notes, require('../lib/release-notes.json')[language]);
    }
    const logs = await invoke('open-logs-folder');
    assert.equal(logs.folder, path.join(root, 'logs'));
    const accounts = await invoke('auth-accounts-list');
    assert.equal(accounts.success, true);
    assert.deepEqual(accounts.accounts, []);
    const guest = await invoke('auth-guest', { nickname: 'RustSmoke' });
    assert.equal(guest.success, true);
    const versions = await invoke('game-versions', { nickname: 'RustSmoke' });
    assert(versions.rustVersions.includes('1.21.1'));
    assert(versions.supportedVersions.includes('1.20.1'));
    console.log('Minecraft versions:', versions.supportedVersions.length, 'snapshots:', versions.snapshotVersions.length, 'offline:', versions.offline);
    const payload = { nickname: 'RustSmoke', engine: 'horizon', minecraftVersion: '1.21.1' };
    const rust = await invoke('build-instance-create', payload);
    assert.equal(rust.instance.engine, 'horizon');
    assert.equal(rust.instance.loader, 'vanilla');
    assert.equal((await invoke('build-instance-create', { ...payload, minecraftVersion: 'missing' })).success, false);
    const java = await invoke('build-instance-create', { ...payload, engine: 'java' });
    assert.equal(java.instance.engine, 'java');
    assert.equal(java.instances.find(item => item.id === rust.instance.id).engine, 'horizon');
    assert.notEqual(java.instance.id, rust.instance.id);
    const session = await invoke('auth-current-session');
    assert.equal(session.user.nickname, 'RustSmoke');
    await assert.rejects(invoke('unknown-smoke-channel'), /Unknown backend channel/);
    child.stdin.end();
    assert.equal(await exited, 0);
    console.log('PASS: real backend stdio startup, null payload, empty profile, guest login, session and EOF shutdown');
  } finally {
    clearTimeout(deadline);
    child.kill();
    await exited;
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
