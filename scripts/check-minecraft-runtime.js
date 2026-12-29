'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { Client, Authenticator } = require('minecraft-launcher-core');
const { createClient, loggingOptions, prepareAssetIndex, verifyAssets } = require('../lib/minecraft-runtime');
const advice = require('../renderer/version-advice');

// Optional JDK 17+ smoke test. Only our own test class receives the game
// arguments. No Minecraft binaries, account files or external server are used.
async function runJavaProbe(root, command, port, stop) {
  const entry = command.indexOf('Modded');
  assert(entry >= 0);
  const source = path.join(root,'Modded.java');
  fs.writeFileSync(source,`import java.net.*;
import java.util.*;
class Modded {
  public static void main(String[] args) throws Exception {
    var flags = Arrays.asList(args);
    int modern = flags.indexOf("--quickPlayMultiplayer");
    String target = modern >= 0 ? args[modern + 1]
      : args[flags.indexOf("--server")+1] + ":" + args[flags.indexOf("--port")+1];
    int port = Integer.parseInt(System.getProperty("fixture.port"));
    if (!target.equals("127.0.0.1:" + port)) throw new IllegalArgumentException();
    try (var socket = new Socket()) {
      socket.connect(new InetSocketAddress("127.0.0.1",port),2000);
      socket.setSoTimeout(2000);
      if (!new String(socket.getInputStream().readAllBytes()).equals("fixture")) throw new AssertionError();
    }
    var jar = java.nio.file.Path.of(Modded.class.getProtectionDomain().getCodeSource().getLocation().toURI());
    if (!java.nio.file.Files.isSameFile(jar, java.nio.file.Path.of(System.getProperty("fixture.jar")))) {
      throw new AssertionError(jar);
    }
    if (!java.nio.file.Files.isSameFile(java.nio.file.Path.of(System.getProperty("java.library.path")),
        java.nio.file.Path.of(System.getProperty("fixture.natives")))) throw new AssertionError("Native search path");
    System.out.println("READY " + ProcessHandle.current().pid());
    if (Boolean.getBoolean("fixture.wait")) Thread.sleep(30_000);
  }
}`);
  const run = require('node:util').promisify(require('node:child_process').execFile);
  const jar = command[command.indexOf('-cp') + 1].split(path.delimiter).at(-1);
  assert(path.isAbsolute(jar) && jar.startsWith(root + path.sep));
  const classes = fs.mkdtempSync(path.join(root, 'probe classes '));
  await run('javac', ['-d', classes, source], { cwd: root, windowsHide: true, timeout: 15000 });
  await run('jar', ['--create', '--file', jar, '-C', classes, '.'], { cwd: root, windowsHide: true, timeout: 15000 });
  const client = new Client();
  client.options = { root, overrides: { detached: false } };
  const output = [];
  client.on('data', chunk => output.push(chunk));
  const args = command.map(arg => /^-Xm[sx]/.test(arg) ? arg.slice(0, 4) + '96m' : arg);
  args.splice(entry, 0, '-Dfixture.port=' + port, '-Dfixture.jar=' + jar,
    '-Dfixture.natives=' + root, '-Dfixture.wait=' + stop);
  const child = client.startMinecraft(args);
  const { once } = require('node:events');
  const closed = once(child, 'close');
  let stoppedOnReady = false;
  const timer = setTimeout(() => child.kill(), 15000);
  try {
    const expected = 'READY ' + child.pid;
    if (stop) {
      child.stdout.on('data', () => {
        if (!stoppedOnReady && output.join('').includes(expected)) stoppedOnReady = child.kill();
      });
    }
    const [code, signal] = await closed;
    assert(output.join('').includes(expected), output.join(''));
    if (stop) {
      assert(stoppedOnReady, 'The stop must be triggered by the running fixture');
      // HotSpot on POSIX handles SIGTERM and exits with 128 + SIGTERM.
      if (process.platform !== 'win32' && signal === null) assert.equal(code, 143);
      else assert.deepEqual([code, signal], [null, 'SIGTERM']);
    }
    else assert.deepEqual([code, signal], [0, null]);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

async function argumentsFor(root, id, custom, quickPlay) {
  const metadata = { id, mainClass: 'Vanilla', libraries: [], arguments: {
    game: ['--username', '${auth_player_name}', '--assetIndex', '${assets_index_name}', '--userType', '${user_type}',
      '--version', '${version_name}', '--gameDir', '${game_directory}', '--uuid', '${auth_uuid}']
  } };
  const dir = path.join(root, 'versions', custom || id);
  const versionJson = path.join(root, id + '.json');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(versionJson, JSON.stringify(metadata));
  fs.writeFileSync(path.join(dir, (custom || id) + '.jar'), 'test');
  if (custom) fs.writeFileSync(path.join(dir, custom + '.json'), JSON.stringify({ ...metadata, id: custom, mainClass: 'Modded' }));
  let checked = false;
  const client = createClient(Client, async () => { checked = true; });
  // Exercise the real 3.x argument builder without a network or JRE dependency in CI.
  client.printVersion = () => {
    client.handler.checkJava = async () => ({ run: true });
    client.handler.getNatives = async () => root;
    client.handler.downloadAsync = async () => { throw Error('Unexpected online fallback'); };
  };
  client.startMinecraft = args => args;
  const auth = await Authenticator.getAuth('Guest');
  const args = await client.launch({
    quickPlay, root, version: { number: id, type: 'release', custom },
    memory: { min: 1024, max: 10240 }, authorization: auth,
    overrides: { versionJson, classes: [], assetIndex: '34', ...loggingOptions(metadata, []) },
    customLaunchArgs: ['--width', '900']
  });
  assert(checked && args, 'MCLC must prepare resources and produce a command for ' + id);
  assert(args.includes(custom ? 'Modded' : 'Vanilla'));
  assert(args.includes('-Xmx10240M') && args.includes('-Xms1024M'));
  assert.equal(args[args.indexOf('--assetIndex') + 1], '34');
  assert.equal(args[args.indexOf('--username') + 1], 'Guest');
  assert.equal(args[args.indexOf('--width')+1],'900');
  if(quickPlay)return args;
  assert(!args.includes('--quickPlayMultiplayer')&&!args.includes('--server'));
  assert.deepEqual(args.slice(-2), ['--width', '900']);
  return args.filter(arg => arg.startsWith('-Dlog4j'));
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unique runtime '));
  try {
    const favorite=require('../lib/favorite-server');
    const net=require('node:net');
    const server=net.createServer(socket=>socket.end('fixture'));
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const address=server.address();
    async function dial(host,port){
      assert.equal(host,'127.0.0.1');
      assert.equal(Number(port),address.port);
      return new Promise((resolve,reject)=>{
        const socket=net.connect({host,port},()=>{socket.end();resolve();});
        socket.setTimeout(2000,()=>socket.destroy(Error('timeout')));
        socket.once('error',reject);
      });
    }
    try{
      for(const minecraftVersion of ['1.19.4','1.20.1']){
        const instance={id:'local',minecraftVersion};
        const saved=favorite.normalize(instance,{name:'QA',host:address.address,port:address.port});
        const quick=favorite.quick(instance,saved,{...saved,id:instance.id},[]);
        const command=await argumentsFor(root,minecraftVersion,'fabric-local-'+minecraftVersion,quick);
        if(process.argv.includes('--java-probe')){
          await runJavaProbe(root,command,address.port,quick.type !== 'legacy');
          console.log('PASS local JVM startup, classpath, native search path and exit',minecraftVersion);
        }
        if(quick.type==='legacy'){
          assert(command.includes('--server')&&command.includes('--port'));
          await dial(command[command.indexOf('--server')+1],command[command.indexOf('--port')+1]);
        }else{
          assert(command.includes('--quickPlayMultiplayer'));
          await dial(...command[command.indexOf('--quickPlayMultiplayer')+1].split(':'));
        }
      }
    }finally{await new Promise(resolve=>server.close(resolve));}
    await assert.rejects(dial(address.address,address.port),{code:'ECONNREFUSED'});
    console.log('PASS loopback fixture receives legacy and Quick Play destinations from MCLC, offline refusal');
    const { loggingRisk } = require('../lib/minecraft-runtime');
    const source = version => ({ libraries: [{ name: 'org.apache.logging.log4j:log4j-core:' + version }] });
    for (const version of ['2.0-beta9','2.3','2.8.1','2.12.1','2.14.1']) assert.equal(loggingRisk(source(version)).cve, 'CVE-2021-44228');
    for (const version of ['2.3.1','2.12.3','2.17.0','2.23.1']) assert.equal(loggingRisk(source(version)).level, 'patched');
    for (const version of ['2.12.2','2.15.0']) assert.equal(loggingRisk(source(version)).cve, 'CVE-2021-45046');
    assert.equal(loggingRisk(source('2.16.0')).cve, 'CVE-2021-45105');
    assert.equal(loggingRisk(source('2.16.0-custom')).level, 'unknown');
    assert.equal(loggingRisk(source('2.17.1'), source('2.8.1')).level, 'unknown');
    assert.equal(loggingRisk({libraries:[]}).level, 'unknown');
    await assert.rejects(prepareAssetIndex(root, {}, '../escape'), /alias/);
    const xml = path.resolve(__dirname, '../lib/log4j2_112-116.xml');
    const sha1 = data => createHash('sha1').update(data).digest('hex');
    assert.equal(sha1(fs.readFileSync(xml)), '02937d122c86ce73319ef9975b58896fc1b491d1');
    assert.deepEqual(await argumentsFor(root, '1.16.5', 'fabric-test'), ['-Dlog4j.configurationFile=' + xml]);
    for (const id of ['1.17', '1.17.1', '1.18']) {
      assert.deepEqual(await argumentsFor(root, id), ['-Dlog4j2.formatMsgNoLookups=true']);
    }
    for (const id of ['1.18.1', '1.20.1', '26.3']) assert.deepEqual(await argumentsFor(root, id), []);
    assert.throws(() => loggingOptions({ id: '1.16' }, [], __filename), /Invalid Mojang/);
    assert.throws(() => loggingOptions({ id: '1.18' }, ['-Dlog4j2.formatMsgNoLookups=false']), /conflicting/);
    assert.equal(loggingOptions({ id: '21w01a', libraries: [{ name: 'org.apache.logging.log4j:log4j-core:2.8.1' }] }, []).logj4ConfigurationFile, xml);

    const data = Buffer.from('asset');
    const hash = sha1(data);
    const object = { hash, size: data.length };
    const index = Buffer.from(JSON.stringify({ objects: { a: object, b: object } }));
    const metadata = { id: '26.3', assetIndex: { id: '34', sha1: sha1(index), size: index.length, url: 'index' } };
    let transfers = 0;
    async function download(url, file, progress, integrity) {
      transfers++;
      const bytes = url === 'index' ? index : data;
      assert.equal(integrity.hashes.sha1, sha1(bytes));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
    }
    const assets = () => verifyAssets(root, '34', download, () => {}, () => {});
    assert.equal(await prepareAssetIndex(root, metadata, '', download), '34');
    await assets();
    await assets();
    assert.equal(transfers, 2);
    const {assetStorage} = require('../lib/minecraft-runtime');
    const fresh = path.join(root,'instances','new');
    const shared = assetStorage(fresh, root);
    assert.equal(shared, root);
    await prepareAssetIndex(shared, metadata, '', download);
    await verifyAssets(shared, '34', download, () => {}, () => {});
    assert.equal(transfers,2);
    assert(!fs.existsSync(path.join(fresh,'assets')));
    fs.mkdirSync(path.join(fresh,'assets','indexes'), {recursive:true});
    assert.equal(assetStorage(fresh,root),fresh);
    fs.writeFileSync(path.join(root, 'assets', 'objects', hash.slice(0, 2), hash), 'wrong');
    await assets();
    assert.equal(transfers, 3);
    const large=Buffer.alloc(1024*1024+17,7);
    const asset={hash:sha1(large),size:large.length};
    const file=path.join(root,'assets','objects',asset.hash.slice(0,2),asset.hash);
    const idx=path.join(root,'assets','indexes','large.json');
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,large);
    fs.writeFileSync(idx,JSON.stringify({objects:{one:asset,two:asset}}));
    let repairs=0;
    const verify=(stop=()=>{})=>verifyAssets(root,'large',async()=>{
      repairs++;
      fs.writeFileSync(file,large);
    },stop,()=>{});
    await verify();
    assert.equal(repairs,0);
    let checks=0;
    await assert.rejects(verify(()=>{if(++checks===3)throw Error('cancel');}),/cancel/);
    assert.equal(repairs,0);
    fs.appendFileSync(file,'extra');
    await verify();
    assert.equal(repairs,1);
    fs.writeFileSync(file,Buffer.alloc(large.length));
    await verify();
    assert.equal(repairs,2);
    fs.writeFileSync(idx,JSON.stringify({objects:{one:asset,two:{...asset,size:1}}}));
    await assert.rejects(verify(),/asset size/);
    await assert.rejects(verifyAssets(root, '34', download, () => { throw Error('cancel'); }, () => {}), /cancel/);

    for (const id of ['1.16', '1.16.5', '1.17.1', '1.18']) assert.equal(advice(id, 'ru').level, 'security');
    for (const id of ['1.18.1', '1.19.2', '1.20.4', '1.20.6', '1.21.1', '26.3']) assert.equal(advice(id, 'ru').level, 'neutral');
    for (const id of ['1.19.1', '1.20.3', '1.20.5']) assert.equal(advice(id, 'es').level, 'warning');
    assert.equal(advice('1.21', 'en').level, 'server');
    assert.equal(advice('26.3-snapshot-1', 'ru').level, 'preview');
    console.log('PASS: MCLC launch arguments, protected Log4j settings, assets, repair, cancellation and version advisories');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
