'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {apply,template}=require('../lib/shared-options');
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'shared-'));
try {
  const from=path.join(tmp,'a'),to=path.join(tmp,'b');
  fs.mkdirSync(from);fs.mkdirSync(to);
  const file=path.join(to,'options.txt');
  fs.writeFileSync(path.join(from,'options.txt'),'lang:fr_fr\ngamma:0.5\nresourcePacks:[]\n');
  fs.writeFileSync(file,'lang:en_us\nresourcePacks:["local"]\n');
  const item={minecraftVersion:'1.20.1',loader:'fabric',id:'src'};
  const scoped=template(item,item,from,to,['language','graphics'],['lang','servers','unknown']);
  assert.deepEqual(scoped.exclude,['lang']);
  apply(scoped,item,to);
  assert.match(fs.readFileSync(file,'utf8'),/^lang:en_us/m);
  apply(scoped,item,to,true);
  const plan=template(item,item,from,to,['language','graphics']);
  const read=()=>fs.readFileSync(file,'utf8');
  for(const mismatch of [{engine:'horizon'},{minecraftVersion:'1.21'},{loader:'forge'}])
    assert.throws(()=>apply(plan,{...item,...mismatch},to));
  const original=read();apply(plan,item,to);apply(plan,item,to);
  assert.equal(fs.readFileSync(file+'.unique-backup','utf8'),original);
  assert.equal(read(),'resourcePacks:["local"]\ngamma:0.5\nlang:fr_fr\n');
  apply(plan,item,to,true);
  assert.equal(read(),'resourcePacks:["local"]\nlang:en_us\n');
  // The player can intentionally return to a pre-template value in game.
  assert.throws(()=>apply({...plan,applied:true},item,to));
  fs.writeFileSync(file,'lang:uk_ua\n');
  assert.throws(()=>apply(plan,item,to));assert.equal(read(),'lang:uk_ua\n');
  console.log('PASS scoped settings, compatibility, restore and in-game conflicts');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
