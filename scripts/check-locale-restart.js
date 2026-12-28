'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {once}=require('node:events');
const root=path.resolve(__dirname,'..');
const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'unique-locale-'));
const roaming=path.join(profile,'roaming');
const data=path.join(roaming,'minecraft-launcher');
const gameStorageRoot=path.join(data,'minecraft');
async function run(previous,next){
  const child=spawn(process.execPath,['webview2/node-backend.js'],{cwd:root,windowsHide:true,
    env:{...process.env,APPDATA:roaming,LOCALAPPDATA:path.join(profile,'local'),UNIQUE_BACKEND_TRANSPORT:'stdio',UNIQUE_WEBVIEW2_ROOT:root}});
  const closed=once(child,'close');
  const timeout=setTimeout(()=>child.kill(),15000);
  const lines=createInterface({input:child.stdout});
  child.stderr.resume();
  const send=(id,channel,payload)=>child.stdin.write(JSON.stringify({id,channel,payload})+'\n');
  try{
    for await(const line of lines){
      if(!line.startsWith('UNIQUE_RPC:'))continue;
      const msg=JSON.parse(line.slice(11));
      if(msg.type==='ready')send(1,'get-settings',{});
      if(msg.type!=='invoke-result')continue;
      assert(msg.ok);
      if(msg.id===1){
        if(previous)assert.equal(msg.result.language,previous);
        if(!next)return;
        send(2,'save-settings',{nickname:'TestLocal',settings:{...msg.result,language:next}});
      }else if(msg.id===2){
        assert.equal(msg.result.settings.language,next);
        return;
      }
    }
    throw Error('Backend closed before locale verification');
  }finally{
    child.stdin.end();
    await closed;
    clearTimeout(timeout);
  }
}
(async()=>{
  try{
    fs.mkdirSync(gameStorageRoot,{recursive:true});
    fs.writeFileSync(path.join(data,'launcher-data.json'),JSON.stringify({gameStorageRoot}));
    let previous;
    for(const next of ['de','fr','nl','kk','uk','en','es','ru',null]){
      await run(previous,next);
      previous=next;
    }
    console.log('PASS eight locale choices across nine isolated backend processes');
  }finally{fs.rmSync(profile,{recursive:true,force:true,maxRetries:3});}
})().catch(error=>{console.error(error);process.exitCode=1;});
