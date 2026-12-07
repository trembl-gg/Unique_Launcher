const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('../lib/launcher-core.node');
const { LauncherStore } = require('../lib/launcher-store');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unique-core-contract-'));
try {
  const profile = path.join(dir, 'launcher-data.json');
  fs.writeFileSync(profile, JSON.stringify({ lastSession: { nickname: 'Player' }, unknown: { nested: [null, 'ёж'] } }));
  const store = new LauncherStore(profile);
  assert.equal(store.get('lastSession.nickname'), 'Player');
  store.set('settings', { wallpaper: null });
  assert.deepEqual(new LauncherStore(profile).get('unknown'), { nested: [null, 'ёж'] });
  assert.equal(store.get('settings.wallpaper', 'fallback'), null);
  store.delete('settings'); assert.equal(store.get('settings', 'missing'), 'missing');
  fs.writeFileSync(profile, '{'); assert.throws(() => store.set('settings', {}));
  assert.equal(fs.readFileSync(profile, 'utf8'), '{', 'corrupt profile must not be reset');

  const platform = { name: 'windows', arch: 'x64', release: '10.0.22631' };
  const rule = { action: 'allow', os: { name: 'windows', arch: 'x86_64', version: '^10' } };
  const lib = { name: 'org.example:example:1.0:natives@zip', rules: [rule] };
  const p = { id: 'my-loader', libraries: [lib, { ...lib, rules: [{ action: 'disallow' }] }], arguments: {
    jvm: [{ rules: [rule], value: ['-Dpath=${library_directory}', '-Dsep=${classpath_separator}'] }], game: ['--loader', '${version_name}']
  } };
  const plan = core.loaderPlan(dir, '1.20.1', p, { minecraftArguments: '--legacy yes' }, 'forge', '1', platform);
  assert.deepEqual(plan.profile.libraries, [lib]); assert.deepEqual(plan.jvmArgs, [`-Dpath=${dir.replaceAll('\\', '/')}/libraries`, '-Dsep=;']);
  assert.deepEqual(plan.profile.arguments.game, ['--loader', 'my-loader', '--legacy', 'yes']);
  assert.equal(plan.downloads.length, 1); assert.equal(path.basename(plan.downloads[0].path), 'example-1.0-natives.zip');
  assert.equal(path.basename(plan.downloads[0].alias), 'example-1.0.zip');
  assert.throws(() => core.loaderPlan(dir, '1.20.1', { id: 'bad', arguments: [] }, {}, 'forge', '1', platform));

  const q = core.catalogueQuery({ minecraftVersion: '1.20.2', query: 'shader', limit: 500 }, 'mod', 'fabric');
  assert.equal(q.index, 'relevance'); assert.equal(q.limit, 24);
  assert.deepEqual(JSON.parse(q.facets)[1], ['versions:1.20.2', 'versions:1.20.1', 'versions:1.20']);
  assert.deepEqual(core.compatibleVersions('1.20.999999999'), ['1.20.999999999']);
  assert.equal(core.catalogueQuery({}, 'mod', ''), null);
  assert.equal(core.javaMajor('openjdk version "25-ea"'), 25);

  const options = path.join(dir, 'options.txt'); fs.writeFileSync(options, 'music:0.5\r\nmaxFps:30\r\nmaxFps:60\r\n');
  core.writePerformanceOptions(dir, 144);
  const result = fs.readFileSync(options, 'utf8'); assert.ok(result.includes('music:0.5\r\n')); assert.deepEqual(result.match(/maxFps:\d+/g), ['maxFps:144']);
  const servers = path.join(dir, 'servers.dat'); fs.writeFileSync(servers, 'broken');
  assert.throws(() => core.writeServers(dir, [], 'Minecraft', false)); assert.equal(fs.readFileSync(servers,'utf8'), 'broken');
  core.writeServers(dir, [], 'Minecraft', true); assert.equal(fs.readFileSync(servers+'.unique-backup','utf8'), 'broken');
  assert.doesNotThrow(() => core.writeServers(dir, [], 'Minecraft', false));
  console.log('PASS: native profile compatibility, loader plan, catalog filters, Java version, options and server-list recovery');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
