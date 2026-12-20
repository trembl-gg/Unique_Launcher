const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkBuild } = require('../lib/build-check');
const { COMPACT_MANIFEST } = require('../lib/horizon-resources');
const { createHash } = require('node:crypto');

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unique-check-'));
  const save = (name, value) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  try {
    const java = {
      root, settings: { javaPath: 'selected' }, instance: { engine: 'java', minecraftVersion: '26.3' },
      getJson: async () => { throw Error('offline'); },
      resolveJava: (file, minimum) => {
        assert.equal(file, 'selected');
        assert.equal(minimum, 25);
        throw Object.assign(Error(), { code: 'JAVA_REQUIRED' });
      }
    };
    const codes = async options => (await checkBuild(options)).map(item => item.code);
    assert.deepEqual(await codes(java), ['offline', 'javaMissing', 'download']);
    assert.deepEqual(fs.readdirSync(root), []);
    const meta = { id: '26.3', javaVersion: { majorVersion: 25 }, assetIndex: { id: '42' } };
    java.manifestUrl = 'https://example.test/manifest';
    java.getJson = async url => url === java.manifestUrl ? { versions: [{ id: '26.3', url: 'https://example.test/26' }] } : meta;
    assert.deepEqual(await codes(java), ['javaMissing', 'download']);
    save('versions/26.3/26.3.json', meta);
    save('versions/26.3/26.3.jar', 'jar');
    const hash = 'a'.repeat(40);
    save('assets/indexes/42.json', { objects: { asset: { hash, size: 3 } } });
    java.resolveJava = () => ({ major: 25 });
    assert.deepEqual(await codes(java), ['java', 'download']);
    save('assets/objects/aa/' + hash, 'abc');
    assert.deepEqual(await codes(java), ['java', 'files']);
    assert.deepEqual(await codes({ ...java, instance: { minecraftVersion: '../bad' } }), ['unknownVersion']);
    const client = { horizonExecutable: path.join(root, 'horizon-client.exe'), horizonResources: root };
    const rust = {
      root, cacheRoot: path.join(root, 'cache'), instance: { engine: 'horizon', minecraftVersion: '26.3' },
      session: { guest: true }, settings: {}, catalog: () => new Map(), inspect: async () => '1.21.1'
    };
    assert.deepEqual(await codes(rust), ['clientMissing', 'resourcesMissing', 'rustDisabled', 'account']);
    rust.settings = { ...client, experiments: { rustMinecraft: true } };
    rust.session = { microsoft: true };
    save('horizon-client.exe', 'fixture');
    save('horizon-resources.json', { minecraft: '1.21.1' });
    assert.deepEqual(await codes(rust), ['clientVersion', 'resourceVersion']);
    rust.catalog = () => new Map([['26.3', client]]);
    rust.inspect = async () => '26.3';
    save('horizon-resources.json', { minecraft: '26.3' });
    assert.deepEqual(await codes(rust), ['client', 'resourcesMissing']);
    for (const file of ['facts.json', 'registries.json', 'items.json', 'assets/pack.mcmeta']) save(file, {});
    const index = JSON.stringify({ objects: { 'minecraft/sounds/one.ogg': { hash, size: 3 } } });
    save('asset-index.json', index);
    assert.deepEqual(await codes(rust), ['client', 'files', 'audioMissing']);
    save(COMPACT_MANIFEST, { schema: 1, indexHash: createHash('sha256').update(index).digest('hex'), coreHash: 'b'.repeat(64) });
    assert.deepEqual(await codes(rust), ['client', 'files', 'audio']);
    assert(!fs.existsSync(rust.cacheRoot));
    save('asset-index.json', {});
    assert.deepEqual(await codes(rust), ['client', 'resourcesMissing']);
    console.log('PASS: read-only Java and Horizon checks, offline, version mismatches, missing assets and compact audio');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
