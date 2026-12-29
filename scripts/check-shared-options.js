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
  fs.writeFileSync(path.join(from,'options.txt'),'lang:de_de\ngamma:0.8\n');
  const refresh=previous=>template(item,item,from,to,['language','graphics'],[],previous);
  const legacy={...plan,applied:true};
  delete legacy.original;
  const updated=refresh(refresh(legacy));
  apply(updated,item,to);
  assert.match(read(),/^lang:de_de/m);
  assert.match(read(),/^gamma:0.8/m);
  apply(updated,item,to,true);
  assert.equal(read(),'resourcePacks:["local"]\nlang:en_us\n');
  // The player can intentionally return to a pre-template value in game.
  assert.throws(()=>apply({...plan,applied:true},item,to));
  fs.writeFileSync(file,'lang:uk_ua\n');
  assert.throws(()=>apply(plan,item,to));assert.equal(read(),'lang:uk_ua\n');
  const reapproved=refresh({...plan,applied:true});
  apply(reapproved,item,to);
  apply(reapproved,item,to,true);
  assert.equal(read(),'lang:uk_ua\n');
  fs.writeFileSync(file,['lang','lang:uk_ua','resourcePacks:[]',''].join('\r\n'));
  const keepUnparsed=refresh(null);
  apply(keepUnparsed,item,to);
  assert(read().startsWith('lang\r\n'));
  apply(keepUnparsed,item,to,true);
  assert.equal(read(),['lang','resourcePacks:[]','lang:uk_ua',''].join('\r\n'));
  console.log('PASS scoped settings, compatibility, restore and in-game conflicts');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
