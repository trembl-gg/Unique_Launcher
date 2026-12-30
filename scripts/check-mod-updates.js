'use strict';
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { ModUpdates, commitUpdate } = require('../lib/mod-updates');
const hash = (data, alg='sha512') => crypto.createHash(alg).update(data).digest('hex');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unique-update-test-'));
const profile = { minecraftVersion:'1.21.1', loader:'fabric', source:'custom' };
const fixture = (id, version, data) => ({
  id:id+version, project_id:id, version_number:String(version), date_published:'2026-01-0'+version,
  version_type:'release', game_versions:[profile.minecraftVersion], loaders:['fabric'], dependencies:[],
  files:[{primary:true, filename:'mod.jar', url:'https://cdn.modrinth.com/data/'+id+'/versions/'+id+version+'/mod.jar',
    hashes:{sha512:hash(data),sha1:hash(data,'sha1')}, size:data.length}]
});
(async () => {
  const current = {}, latest = {};
  for (const id of ['one','two','three','four','five','pin','unknown']) {
    fs.writeFileSync(path.join(dir,id+'.jar'+(id==='one'?'.disabled':'')),id);
    if (id==='unknown') continue;
    current[hash(id)] = fixture(id,1,id);
    latest[hash(id)] = fixture(id,2,'new');
  }
  latest[hash('three')].loaders = ['forge'];
  latest[hash('four')].project_id = 'other';
  latest[hash('five')].dependencies = [{dependency_type:'required'}];
  fs.writeFileSync(path.join(dir,'pin.jar.pin'),'');
  let calls = 0;
  const manager = new ModUpdates(async route => {
    calls++;
    return route.endsWith('/update') ? latest : current;
  }, async (file, temp) => fs.writeFileSync(temp, file.url.includes('/one/')?'new':'bad'));
  const scan = () => manager.scan(dir,profile,'fabric');
  const blocked = async () => {
    const checker=new ModUpdates(async route=>route.endsWith('/update')?latest:current);
    const response=await checker.scan(dir,profile,'fabric');
    assert.equal(response.updates.length,1);
  };
  const first=latest[hash('one')];
  first.status='archived'; await blocked(); delete first.status;
  first.game_versions='1.20.10'; await blocked(); first.game_versions=[profile.minecraftVersion];
  for (const dep of [
    {dependency_type:'required',version_id:current[hash('one')].id},
    {dependency_type:'incompatible',project_id:first.project_id},
    {dependency_type:'incompatible',version_id:first.id}
  ]) {
    current[hash('pin')].dependencies=[dep]; await blocked();
  }
  current[hash('pin')].dependencies=[];
  fs.writeFileSync(path.join(dir,'duplicate.jar'),'one');
  await blocked();
  fs.unlinkSync(path.join(dir,'duplicate.jar'));
  const result = await scan();
  assert.deepEqual(result.unknown,['unknown.jar']);
  assert.equal(result.updates.length,2);
  assert.equal(await scan(),result);
  assert.equal(calls,2);
  const updated = await manager.apply(dir,profile,result.updates.map(u=>u.key),()=>{});
  assert.equal(updated.filter(u=>u.success).length,1);
  assert.equal(fs.readFileSync(path.join(dir,'one.jar.disabled'),'utf8'),'new');
  const target = path.join(dir,'two.jar');
  assert.equal(fs.readFileSync(target,'utf8'),'two');
  const plan = {target,hash:hash('two'),file:latest[hash('two')].files[0]};
  await assert.rejects(commitUpdate(plan, async () => { throw Error('network'); },()=>{}),/network/);
  await assert.rejects(commitUpdate(plan, async (_,t)=>fs.writeFileSync(t,'new'),()=>{},(t,d)=>{
    fs.renameSync(t,d);fs.writeFileSync(d,'corrupt');
  }),/verification/);
  assert.equal(fs.readFileSync(target,'utf8'),'two');
  manager.post = async()=> { throw Object.assign(Error('quota'),{statusCode:429,retryAfter:'120'}); };
  await assert.rejects(scan(),/quota/);
  await assert.rejects(scan(),/429/);
  console.log('PASS: Modrinth identity, loader, dependencies, pin, disabled, unknown, cache, partial batch, rollback, 429');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
