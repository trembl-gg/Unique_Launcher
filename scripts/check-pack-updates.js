const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {PackCatalog,swap,manifest,target} = require('../lib/pack-updates');
(async()=>{
  const state={project:'Test',version:'A',published:1,channel:'release',loader:'fabric',game:'1.20.1'};
  const candidate={project_id:'Test',id:'B',version_type:'release',date_published:'2025-01-02',
    loaders:['fabric'],game_versions:['1.20.1'],files:[{filename:'b.mrpack',url:'https://cdn.modrinth.com/data/Test/versions/B/b.mrpack',hashes:{sha512:'a'.repeat(128)},size:200}]};
  let calls=0;
  const catalog=new PackCatalog(async()=>{calls++;return [candidate,{...candidate,loaders:['forge']},
    {...candidate,version_type:'beta'},{...candidate,project_id:'Other'},{...candidate,files:[]}];});
  assert.deepEqual(await catalog.newer(null),[]);
  assert.equal((await catalog.newer(state)).length,1);
  await catalog.newer(state);
  assert.equal(calls,1);
  const limited=new PackCatalog(async()=>{throw Object.assign(Error(),{statusCode:429,retryAfter:'90'});});
  await assert.rejects(limited.newer(state),/limit/);
  await assert.rejects(limited.newer(state,true),/limit/);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pack-test-'));
  try {
    const root=path.join(tmp,'profile'),stage=path.join(tmp,'stage');
    for(const dir of [root,stage]){
      fs.mkdirSync(path.join(dir,'config'),{recursive:true});
      fs.writeFileSync(path.join(dir,'config/x'),dir);
    }
    const hash=file=>fs.readFileSync(file,'utf8');
    const args={root,stage,hash,before:manifest(root,hash),after:manifest(stage,hash),guard(){},save(){throw Error('ENOSPC')}};
    for(const key of ['../file','config/../../bad','saves/level.dat','mods/NUL.jar','config/alt:stream'])assert.throws(()=>target(root,key),/unsafe/);
    assert.throws(()=>swap(args),/ENOSPC/);
    assert.equal(hash(path.join(root,'config/x')),root);
    fs.writeFileSync(path.join(root,'config/x'),'personal');
    assert.throws(()=>swap(args),/conflict/);
    assert.equal(hash(path.join(root,'config/x')),'personal');
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
  console.log('PASS pack identity, channel, loader, API backoff, file conflicts and rollback');
})().catch(error=>{console.error(error);process.exitCode=1;});
