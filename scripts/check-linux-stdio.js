'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(process.argv[2] || '.');
const data = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'unique-linux-'));
const core = require(path.join(root,'lib/launcher-core.node'));
const library = name => ({name:'org.example:test:1:natives-'+name, rules:[{action:'allow',os:{name}}]});
const plan = core.loaderPlan(data,'1.20.1',{
  id:'linux-fixture',libraries:['windows','linux','osx'].map(library),
  arguments:{jvm:['-Dcp=a${classpath_separator}b'],game:[]}
},{},'forge','1',{name:'linux',arch:process.arch,release:require('node:os').release()});
assert.deepEqual(plan.jvmArgs,['-Dcp=a:b']);
assert.deepEqual(plan.downloads.map(item=>path.basename(item.path)),['test-1-natives-linux.jar']);
const profile = path.join(data,'minecraft-launcher','launcher-data.json');
const { LauncherStore } = require(path.join(root,'lib/launcher-store'));
fs.mkdirSync(path.dirname(profile));
const store = new LauncherStore(profile);
store.set('gameStorageRoot',path.join(data,'game'));
store.set('profiles',{ fixture:{refreshToken:'synthetic-refresh-marker'} });
assert(!fs.readFileSync(profile,'utf8').includes('synthetic-refresh-marker'));
assert.equal(store.get('profiles.fixture').refreshToken,'synthetic-refresh-marker');

async function invoke(channel,payload) {
  const child = spawn(process.execPath,[path.join(root,'webview2/node-backend.js')], {
    cwd:root,timeout:30000,stdio:['pipe','pipe','inherit'],
    env:{...process.env,APPDATA:data,UNIQUE_WEBVIEW2_ROOT:root,UNIQUE_BACKEND_TRANSPORT:'stdio'}
  });
  const exited = require('node:events').once(child,'exit');
  const lines = require('node:readline').createInterface({input:child.stdout});
  let reply;
  for await (const line of lines) {
    if (!line.startsWith('UNIQUE_RPC:')) continue;
    const m = JSON.parse(line.slice(11));
    if (m.type==='ready') child.stdin.write(JSON.stringify({id:1,channel,payload})+'\n');
    if (m.id===1) { reply=m; child.stdin.end(); }
  }
  assert.equal((await exited)[0],0);
  assert(reply?.ok,reply?.error || 'No stdio reply');
  return reply.result;
}
(async()=>{
  assert.equal(typeof (await invoke('get-settings',{})).language,'string');
  assert.equal((await invoke('auth-guest',{nickname:'LinuxSmoke'})).success,true);
  assert.equal((await invoke('auth-current-session',{})).user.nickname,'LinuxSmoke');
  assert(!fs.readFileSync(profile,'utf8').includes('sessionToken'));
  const nickname = 'LinuxSmoke';
  const created = await invoke('build-instance-create',{nickname,name:'Linux Fixture',minecraftVersion:'1.20.1',loader:'fabric'});
  assert.equal(created.success,true,created.error);
  assert(created.instance.id);
  const restored = await invoke('build-instances-list',{nickname});
  assert.equal(restored.success,true,restored.error);
  assert.equal(restored.activeInstanceId,created.instance.id);
  const active = restored.instances.find(item=>item.id===restored.activeInstanceId);
  assert.equal(active.name,'Linux Fixture');
  assert.equal(active.minecraftVersion,'1.20.1');
  assert.equal(active.loader,'fabric');
  assert.equal(new LauncherStore(profile).get('gameStorageRoot'),path.join(data,'game'));
  const upgraded = new LauncherStore(profile);
  upgraded.delete('gameStorageRoot');
  upgraded.set('unknownFixture',{keep:true});
  await invoke('get-settings',{nickname});
  assert.equal(upgraded.get('gameStorageRoot'),path.join(path.dirname(profile),'game-data'));
  const legacy = path.join(path.dirname(profile),'minecraft');
  fs.mkdirSync(path.join(legacy,'saves'),{recursive:true});
  const sentinel = path.join(legacy,'saves','fixture.txt');
  fs.writeFileSync(sentinel,'unchanged');
  upgraded.delete('gameStorageRoot');
  assert.equal((await invoke('build-instances-list',{nickname})).activeInstanceId,created.instance.id);
  assert.equal(upgraded.get('gameStorageRoot'),legacy);
  assert.deepEqual(upgraded.get('unknownFixture'),{keep:true});
  assert.equal(fs.readFileSync(sentinel,'utf8'),'unchanged');
  assert.equal((await invoke('auth-current-session',{})).user.nickname,nickname);
  console.log('PASS legacy storage, unknown fields and guest identity preserved');
  console.log('PASS active Java profile restored after backend restart');
  console.log('PASS isolated Node restart, guest session and encrypted storage');
})().catch(error=>{ console.error(error);process.exitCode=1; });
