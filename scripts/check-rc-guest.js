'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const readline = require('node:readline');
const [root, mode] = process.argv.slice(2);
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(path.dirname(root).startsWith(process.env.RUNNER_TEMP+path.sep+'unique-rc-'),true);
const child=spawn(process.execPath,[path.join(root,'webview2/node-backend.js')],{
  cwd:root,stdio:['pipe','pipe','ignore'],timeout:45000,
  env:{...process.env,UNIQUE_WEBVIEW2_ROOT:root,UNIQUE_BACKEND_TRANSPORT:'stdio'}
});
const closed=once(child,'close');
const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
async function next(match) {
  while(true){
    const {done,value}=await lines.next();
    if(done)throw Error('Unexpected end of backend output');
    if(!value.startsWith('UNIQUE_RPC:'))continue;
    const reply=JSON.parse(value.slice(11));
    if(match(reply))return reply;
  }
}
let seq=0;
async function call(channel,payload){
  const id=++seq;
  child.stdin.write(JSON.stringify({id,channel,payload})+'\n');
  const response=await next(m=>m.id===id);
  assert(response.ok,channel);
  return response.result;
}
(async()=>{
  await next(m=>m.type==='ready');
  const nickname='WindowsRC';
  if(mode==='create'){
    assert.equal((await call('auth-guest',{nickname})).success,true);
    const settings=await call('get-settings',{nickname});
    assert.equal((await call('save-settings',{nickname,settings:{...settings,language:'es'}})).success,true);
    const pack=await call('build-instance-create',{nickname,name:'RC Fixture',minecraftVersion:'1.20.1',loader:'fabric'});
    assert(pack.success);
  }
  const session=await call('auth-current-session',{});
  assert.equal(session.user?.nickname,nickname);
  assert.equal(session.user.guest,true);
  assert.equal((await call('get-settings',{nickname})).language,'es');
  const list=await call('build-instances-list',{nickname});
  assert(list.instances.some(i=>i.id===list.activeInstanceId && i.name==='RC Fixture'));
  child.stdin.end();
  assert.equal((await closed)[0],0);
  console.log('PASS packaged guest, Spanish settings and active instance',mode);
})().catch(e=>{child.stdin.end();console.error(e.message);process.exitCode=1;});
