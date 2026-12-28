'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(process.argv[2] || '.');
const data = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'unique-linux-'));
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
  console.log('PASS isolated Node restart, guest session and encrypted storage');
})().catch(error=>{ console.error(error);process.exitCode=1; });
