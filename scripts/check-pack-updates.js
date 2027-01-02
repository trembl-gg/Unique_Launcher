const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {PackCatalog,swap,manifest,target,recover} = require('../lib/pack-updates');
const {prepareRecovery,journalLinked,abortRecovery,commitRecovery,finishRecovery,recoverPack} = require('../lib/pack-recovery');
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
  const history=Array.from({length:120},(_,n)=>{
    const id='V'+n;
    return {...candidate,id,version_type:n<60?'release':'beta',date_published:new Date(1700000000000+n*1000).toISOString(),
      files:[{...candidate.files[0],url:candidate.files[0].url.replace('/B/','/'+id+'/')}],changelog:'a'.repeat(5000)};
  });
  const long=new PackCatalog(async()=>[...history,{...candidate,game_versions:'1.20.10'}]);
  const releases=await long.newer(state);
  assert.equal(releases.length,25);
  assert.equal(releases[0].version,'V59');
  assert.equal(releases[0].notes.length,4000);
  releases[0].label='local';
  assert.notEqual((await long.newer(state))[0].label,'local');
  assert.equal((await long.newer({...state,channel:'beta'}))[0].version,'V119');
  assert.equal((await long.cache.values().next().value.list).length,52);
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
    assert(!fs.readdirSync(tmp).some(name=>name.startsWith('.backup-')));
    // A -> B -> failed C -> C -> B. Keep the last usable rollback through
    // a failed metadata write and never touch the independent world file.
    const live=path.join(tmp,'live');
    const tree=(name,value)=>{
      const dir=path.join(tmp,name);
      fs.mkdirSync(path.join(dir,'mods'),{recursive:true});
      fs.writeFileSync(path.join(dir,'mods/m.jar'),value);
      return dir;
    };
    tree('live','A');
    fs.mkdirSync(path.join(live,'saves'));
    const world=path.join(live,'saves/fixture');
    fs.writeFileSync(world,'world');
    const apply=(from,to,source,fail=false)=>{
      let backup;
      swap({root:live,stage:source,hash,before:{'mods/m.jar':from},after:{'mods/m.jar':to},guard(){},
        save(token){if(fail)throw Error('ENOSPC');backup=path.join(tmp,'.backup-'+token);}});
      assert.equal(hash(path.join(live,'mods/m.jar')),to);
      assert.equal(hash(world),'world');
      return backup;
    };
    const first=apply('A','B',tree('B','B'));
    const third=tree('C','C');
    assert.throws(()=>apply('B','C',third,true),/ENOSPC/);
    assert.equal(hash(path.join(first,'mods/m.jar')),'A');
    assert.equal(hash(path.join(live,'mods/m.jar')),'B');
    const second=apply('B','C',third);
    apply('C','B',second);
    for(const folder of [root,stage]){
      let guards=0;
      const file=path.join(folder,'config/x');
      const guard=()=>{if(++guards===2)fs.writeFileSync(file,'concurrent edit');};
      assert.throws(()=>swap({...args,guard}),/conflict/);
      assert.equal(hash(file),'concurrent edit');
      fs.writeFileSync(file,folder);
      assert.deepEqual(manifest(root,hash),args.before);
      assert.deepEqual(manifest(stage,hash),args.after);
    }
    // Exercise each move, metadata failure, and a second failure during undo.
    const rename=fs.renameSync;
    for(let fail=1;fail<=9;fail++){
      const src=path.join(tmp,'profile'+fail), next=path.join(tmp,'stage'+fail);
      for(const folder of [src,next]){
        fs.mkdirSync(path.join(folder,'mods'),{recursive:true});
        fs.mkdirSync(path.join(folder,'config'));
        fs.writeFileSync(path.join(folder,'config/x'),folder);
        fs.writeFileSync(path.join(folder,'mods',folder===src?'old.jar':'new.jar'),folder+'-mod');
      }
      const before=manifest(src,hash),after=manifest(next,hash);
      let moves=0;
      try{
        fs.renameSync=(...parts)=>{
          if(++moves===fail)throw Error('locked');
          return rename(...parts);
        };
        assert.throws(()=>swap({...args,root:src,stage:next,before,after}),fail<=4?/locked/:fail<=8?/recovery/:/ENOSPC/);
      }finally{fs.renameSync=rename;}
      if(fail<=4||fail===9){
        assert.deepEqual(manifest(src,hash),before);
        assert.deepEqual(manifest(next,hash),after);
      }else{
        const retained=new Set(fs.readdirSync(tmp,{recursive:true}).map(n=>path.join(tmp,n)).filter(n=>fs.statSync(n).isFile()).map(hash));
        for(const value of [...Object.values(before),...Object.values(after)])assert(retained.has(value));
      }
    }
    // Process interruption bypasses the in-process catch and undo handlers.
    const child = [
      "const fs = require('node:fs');",
      "const [modulePath, root, stage, stop, marker] = process.argv.slice(1);",
      "const {manifest,swap} = require(modulePath);",
      "const hash = file => fs.readFileSync(file,'utf8');",
      "const rename = fs.renameSync; let moves = 0;",
      "fs.renameSync = (...paths) => {rename(...paths); if (++moves === Number(stop)) process.exit(91);};",
      "swap({root,stage,hash,before:{'mods/m.jar':'before','mods/removed.jar':'removed'},after:manifest(stage,hash),guard(){},prepare(digest){fs.writeFileSync(marker+'.digest',digest);},",
      "save(token){fs.writeFileSync(marker,token);process.exit(91);}});"
    ].join('\n');
    for (let stop=1;stop<=5;stop++) {
      const root=tree('interrupted'+stop,'before');
      const stage=tree(stop===4 ? '.backup-'+require('node:crypto').randomUUID() : 'replacement'+stop,'after');
      fs.writeFileSync(path.join(root,'mods','removed.jar'),'removed');
      fs.writeFileSync(path.join(stage,'mods','added.jar'),'added');
      fs.mkdirSync(path.join(root,'saves'));
      const world=path.join(root,'saves','fixture');
      fs.writeFileSync(world,'world');
      const marker=path.join(tmp,'committed'+stop);
      const fixture = spawnSync(process.execPath,['-e',child,require.resolve('../lib/pack-updates'),
        root,stage,String(stop),marker],{encoding:'utf8'});
      assert.equal(fixture.status,91, fixture.stderr);
      const committedToken=fs.existsSync(marker)?hash(marker):undefined;
      const context={root,hash,committedToken,expectedDigest:hash(marker+'.digest')};
      assert.throws(()=>recover({...context,expectedDigest:'0'.repeat(64)}),/recovery/);
      const lstat = fs.lstatSync;
      try {
        fs.lstatSync=(file,...rest)=>{
          if (file===path.join(root,'.unique-pack-swap.json')) throw Object.assign(Error('access denied'),{code:'EACCES'});
          return lstat(file,...rest);
        };
        assert.throws(()=>recover(context),/^Error: recovery$/);
      } finally {fs.lstatSync=lstat;}
      if (stop===4) {
        // Interrupted rollback: repeatedly stop after one recovery move.
        // A restart must accept the already-restored prefix each time.
        const resume=[
          "const fs=require('node:fs');",
          "const [mod,root,expectedDigest]=process.argv.slice(1);",
          "const rename=fs.renameSync;",
          "fs.renameSync=(...args)=>{rename(...args);process.exit(92);};",
          "require(mod).recover({root,expectedDigest,hash:p=>fs.readFileSync(p,'utf8')});"
        ].join('\n');
        for(let move=0;move<4;move++) {
          const stopped=spawnSync(process.execPath,['-e',resume,require.resolve('../lib/pack-updates'),root,context.expectedDigest],{encoding:'utf8'});
          assert.equal(stopped.status,92,stopped.stderr);
          assert.equal(hash(world),'world');
        }
      }
      assert.equal(recover(context),true);
      assert.equal(recover(context),false);
      assert.equal(hash(world),'world');
      assert.equal(hash(path.join(root,'mods','m.jar')),committedToken?'after':'before');
      assert.equal(fs.existsSync(path.join(root,'mods','added.jar')),Boolean(committedToken));
      assert.equal(fs.existsSync(path.join(root,'mods','removed.jar')),!committedToken);
      if(committedToken) assert.equal(hash(path.join(tmp,'.backup-'+committedToken,'mods','m.jar')),'before');
      else assert.equal(hash(path.join(stage,'mods','m.jar')),'after');
    }
    // Exercise the production recovery adapter across a real process restart.
    // This synchronous JSON store mirrors the main-process store API on disk.
    const recoveryChild = [
      "const fs=require('node:fs');",
      "const [updatesPath,adapterPath,root,stage,stop,dbPath,key]=process.argv.slice(1);",
      "const {swap,manifest}=require(updatesPath);const {prepareRecovery,journalLinked,commitRecovery,finishRecovery}=require(adapterPath);",
      "const read=()=>JSON.parse(fs.readFileSync(dbPath,'utf8'));",
      "const store={get(k,f){const d=read();return Object.hasOwn(d,k)?d[k]:f;},set(k,v){const d=read();d[k]=v;fs.writeFileSync(dbPath,JSON.stringify(d));},delete(k){const d=read();delete d[k];fs.writeFileSync(dbPath,JSON.stringify(d));}};",
      "const hash=p=>fs.readFileSync(p,'utf8');const rename=fs.renameSync;let moves=0;",
      "const link=fs.linkSync;fs.linkSync=(...args)=>{const result=link(...args);if(Number(stop)===6)process.exit(94);return result;};",
      "const unlink=fs.unlinkSync;fs.unlinkSync=(file,...args)=>{const result=unlink(file,...args);if(Number(stop)===7&&String(file).endsWith('.unique-pack-swap.json'))process.exit(95);return result;};",
      "fs.renameSync=(...args)=>{rename(...args);if(++moves===Number(stop)&&Number(stop)<5)process.exit(93);};",
      "swap({root,stage,hash,before:{'mods/m.jar':'before','mods/removed.jar':'removed'},after:manifest(stage,hash),guard(){},prepare:d=>prepareRecovery(store,key,d),journaled:d=>journalLinked(store,key,d),commit:(d,t)=>commitRecovery(store,key,d,t),complete:(d,t)=>finishRecovery(store,key,d,t),save:t=>{store.set(key,{backup:t});if(Number(stop)===5)process.exit(93);}});"
    ].join('\n');
    const recoveryStopAfterUnlink = [
      "const fs=require('node:fs');",
      "const [adapterPath,root,dbPath,key]=process.argv.slice(1);",
      "const read=()=>JSON.parse(fs.readFileSync(dbPath,'utf8'));",
      "const store={get(k,f){const d=read();return Object.hasOwn(d,k)?d[k]:f;},set(k,v){const d=read();d[k]=v;fs.writeFileSync(dbPath,JSON.stringify(d));},delete(k){const d=read();delete d[k];fs.writeFileSync(dbPath,JSON.stringify(d));}};",
      "const unlink=fs.unlinkSync;fs.unlinkSync=(file,...args)=>{const result=unlink(file,...args);if(String(file).endsWith('.unique-pack-swap.json'))process.exit(96);return result;};",
      "require(adapterPath).recoverPack(store,key,root,p=>fs.readFileSync(p,'utf8'));"
    ].join('\n');
    for(let stop=1;stop<=5;stop++){
      const launchRoot=path.join(tmp,'restart-'+stop), launchStage=path.join(tmp,'restart-stage-'+stop);
      fs.mkdirSync(path.join(launchRoot,'mods'),{recursive:true});
      fs.mkdirSync(path.join(launchStage,'mods'),{recursive:true});
      fs.mkdirSync(path.join(launchRoot,'saves'));
      fs.writeFileSync(path.join(launchRoot,'mods/m.jar'),'before');
      fs.writeFileSync(path.join(launchRoot,'mods/removed.jar'),'removed');
      fs.writeFileSync(path.join(launchStage,'mods/m.jar'),'after');
      fs.writeFileSync(path.join(launchStage,'mods/added.jar'),'added');
      const worldFile=path.join(launchRoot,'saves/world.dat');
      fs.writeFileSync(worldFile,'fixture-world-intact');
      const dbPath=path.join(tmp,'restart-state-'+stop+'.json'),key='pack-fixture-'+stop;
      fs.writeFileSync(dbPath,JSON.stringify({[key]:{backup:'00000000-0000-0000-0000-000000000001'}}));
      const crashed=spawnSync(process.execPath,['-e',recoveryChild,require.resolve('../lib/pack-updates'),
        require.resolve('../lib/pack-recovery'),launchRoot,launchStage,String(stop),dbPath,key],{encoding:'utf8'});
      assert.equal(crashed.status,93,crashed.stderr);
      const read=()=>JSON.parse(fs.readFileSync(dbPath,'utf8'));
      const store={get(k,f){const d=read();return Object.hasOwn(d,k)?d[k]:f;},
        set(k,v){const d=read();d[k]=v;fs.writeFileSync(dbPath,JSON.stringify(d));},
        delete(k){const d=read();delete d[k];fs.writeFileSync(dbPath,JSON.stringify(d));}};
      const recoveryCrash=spawnSync(process.execPath,['-e',recoveryStopAfterUnlink,
        require.resolve('../lib/pack-recovery'),launchRoot,dbPath,key],{encoding:'utf8'});
      assert.equal(recoveryCrash.status,96,recoveryCrash.stderr);
      assert.equal(fs.existsSync(path.join(launchRoot,'.unique-pack-swap.json')),false);
      assert.equal(store.get(key+'-recovery',null)?.phase,stop<5?'rolledback':'committed');
      assert.equal(recoverPack(store,key,launchRoot,hash),false);
      assert.equal(store.get(key+'-recovery',null),null);
      assert.equal(hash(worldFile),'fixture-world-intact');
      if(stop<5){
        assert.equal(hash(path.join(launchRoot,'mods/m.jar')),'before');
        assert.equal(hash(path.join(launchRoot,'mods/removed.jar')),'removed');
        assert.equal(fs.existsSync(path.join(launchRoot,'mods/added.jar')),false);
      }else{
        assert.equal(hash(path.join(launchRoot,'mods/m.jar')),'after');
        assert.equal(hash(path.join(launchRoot,'mods/added.jar')),'added');
        assert.equal(fs.existsSync(path.join(launchRoot,'mods/removed.jar')),false);
      }
      assert.equal(recoverPack(store,key,launchRoot,hash),false);
    }
    // Crash after journal linking but before persisting the journaled phase.
    const linkedRoot=path.join(tmp,'linked-root'),linkedStage=path.join(tmp,'linked-stage');
    fs.mkdirSync(path.join(linkedRoot,'mods'),{recursive:true});
    fs.mkdirSync(path.join(linkedStage,'mods'),{recursive:true});
    fs.mkdirSync(path.join(linkedRoot,'saves'));
    fs.writeFileSync(path.join(linkedRoot,'mods/m.jar'),'before');
    fs.writeFileSync(path.join(linkedRoot,'mods/removed.jar'),'removed');
    fs.writeFileSync(path.join(linkedStage,'mods/m.jar'),'after');
    fs.writeFileSync(path.join(linkedStage,'mods/added.jar'),'added');
    const linkedWorld=path.join(linkedRoot,'saves/world.dat');
    fs.writeFileSync(linkedWorld,'fixture-world-intact');
    const linkedDb=path.join(tmp,'linked-state.json'),linkedKey='pack-linked';
    fs.writeFileSync(linkedDb,JSON.stringify({[linkedKey]:{backup:'00000000-0000-0000-0000-000000000001'}}));
    const linkedCrash=spawnSync(process.execPath,['-e',recoveryChild,require.resolve('../lib/pack-updates'),
      require.resolve('../lib/pack-recovery'),linkedRoot,linkedStage,'6',linkedDb,linkedKey],{encoding:'utf8'});
    assert.equal(linkedCrash.status,94,linkedCrash.stderr);
    const linkedData=JSON.parse(fs.readFileSync(linkedDb,'utf8'));
    assert.equal(linkedData[linkedKey+'-recovery'].phase,'prepared');
    const linkedStore={get(k,f){return Object.hasOwn(linkedData,k)?linkedData[k]:f;},
      set(k,v){linkedData[k]=v;},delete(k){delete linkedData[k];}};
    assert.equal(recoverPack(linkedStore,linkedKey,linkedRoot,hash),true);
    assert.equal(linkedStore.get(linkedKey+'-recovery',null),null);
    assert.equal(hash(path.join(linkedRoot,'mods/m.jar')),'before');
    assert.equal(hash(linkedWorld),'fixture-world-intact');
    const liveAfter={before:{'mods/m.jar':'before','mods/removed.jar':'removed'},after:manifest(linkedStage,hash)};
    swap({root:linkedRoot,stage:linkedStage,hash,...liveAfter,guard(){},
      prepare:d=>prepareRecovery(linkedStore,linkedKey,d),journaled:d=>journalLinked(linkedStore,linkedKey,d),
      commit:(d,t)=>commitRecovery(linkedStore,linkedKey,d,t),complete:(d,t)=>finishRecovery(linkedStore,linkedKey,d,t),
      abort:d=>abortRecovery(linkedStore,linkedKey,d),save:t=>linkedStore.set(linkedKey,{backup:t})});
    assert.equal(linkedStore.get(linkedKey+'-recovery',null),null);
    assert.equal(fs.existsSync(path.join(linkedRoot,'.unique-pack-swap.json')),false);
    assert.equal(recoverPack(linkedStore,linkedKey,linkedRoot,hash),false);
    assert.equal(hash(path.join(linkedRoot,'mods/m.jar')),'after');
    assert.equal(hash(linkedWorld),'fixture-world-intact');
    // Crash after journal removal but before marker cleanup: committed token proves completion.
    const finishRoot=path.join(tmp,'finish-root'),finishStage=path.join(tmp,'finish-stage');
    fs.mkdirSync(path.join(finishRoot,'mods'),{recursive:true});fs.mkdirSync(path.join(finishStage,'mods'),{recursive:true});
    fs.mkdirSync(path.join(finishRoot,'saves'));
    fs.writeFileSync(path.join(finishRoot,'mods/m.jar'),'before');fs.writeFileSync(path.join(finishRoot,'mods/removed.jar'),'removed');
    fs.writeFileSync(path.join(finishStage,'mods/m.jar'),'after');fs.writeFileSync(path.join(finishStage,'mods/added.jar'),'added');
    const finishWorld=path.join(finishRoot,'saves/world.dat');fs.writeFileSync(finishWorld,'fixture-world-intact');
    const finishDb=path.join(tmp,'finish-state.json'),finishKey='pack-finish';
    fs.writeFileSync(finishDb,JSON.stringify({[finishKey]:{backup:'00000000-0000-0000-0000-000000000001'}}));
    const finishCrash=spawnSync(process.execPath,['-e',recoveryChild,require.resolve('../lib/pack-updates'),
      require.resolve('../lib/pack-recovery'),finishRoot,finishStage,'7',finishDb,finishKey],{encoding:'utf8'});
    assert.equal(finishCrash.status,95,finishCrash.stderr);
    const finishData=JSON.parse(fs.readFileSync(finishDb,'utf8'));
    assert.equal(finishData[finishKey+'-recovery'].phase,'committed');
    assert.equal(fs.existsSync(path.join(finishRoot,'.unique-pack-swap.json')),false);
    const finishStore={get(k,f){return Object.hasOwn(finishData,k)?finishData[k]:f;},delete(k){delete finishData[k];}};
    assert.equal(recoverPack(finishStore,finishKey,finishRoot,hash),false);
    assert.equal(finishStore.get(finishKey+'-recovery',null),null);
    assert.equal(hash(path.join(finishRoot,'mods/m.jar')),'after');
    assert.equal(hash(finishWorld),'fixture-world-intact');
    // Normal in-process rollback clears only this transaction's marker after all undo moves succeed.
    const rollbackRoot=path.join(tmp,'rollback-root'),rollbackStage=path.join(tmp,'rollback-stage');
    fs.mkdirSync(path.join(rollbackRoot,'mods'),{recursive:true});
    fs.mkdirSync(path.join(rollbackStage,'mods'),{recursive:true});
    fs.mkdirSync(path.join(rollbackRoot,'saves'));
    fs.writeFileSync(path.join(rollbackRoot,'mods/m.jar'),'before');
    fs.writeFileSync(path.join(rollbackRoot,'mods/removed.jar'),'removed');
    fs.writeFileSync(path.join(rollbackStage,'mods/m.jar'),'after');
    fs.writeFileSync(path.join(rollbackStage,'mods/added.jar'),'added');
    const rollbackWorld=path.join(rollbackRoot,'saves/world.dat');
    fs.writeFileSync(rollbackWorld,'fixture-world-intact');
    const rollbackKey='pack-rollback',rollbackData={[rollbackKey]:{backup:'00000000-0000-0000-0000-000000000001'}};
    const rollbackStore={get(k,f){return Object.hasOwn(rollbackData,k)?rollbackData[k]:f;},
      set(k,v){rollbackData[k]=v;},delete(k){delete rollbackData[k];}};
    const renameBeforeFailure=fs.renameSync;let rollbackMoves=0;
    try{
      fs.renameSync=(...args)=>{if(++rollbackMoves===2)throw Error('locked');return renameBeforeFailure(...args);};
      assert.throws(()=>swap({root:rollbackRoot,stage:rollbackStage,hash,
        before:{'mods/m.jar':'before','mods/removed.jar':'removed'},after:manifest(rollbackStage,hash),guard(){},
        prepare:d=>prepareRecovery(rollbackStore,rollbackKey,d),journaled:d=>journalLinked(rollbackStore,rollbackKey,d),
        abort:d=>abortRecovery(rollbackStore,rollbackKey,d),
        rollbackComplete:d=>finishRecovery(rollbackStore,rollbackKey,d),save(){}}),/locked/);
    }finally{fs.renameSync=renameBeforeFailure;}
    assert.equal(hash(path.join(rollbackRoot,'mods/m.jar')),'before');
    assert.equal(hash(path.join(rollbackRoot,'mods/removed.jar')),'removed');
    assert.equal(fs.existsSync(path.join(rollbackRoot,'mods/added.jar')),false);
    assert.equal(rollbackStore.get(rollbackKey+'-recovery',null),null);
    assert.equal(fs.existsSync(path.join(rollbackRoot,'.unique-pack-swap.json')),false);
    assert.equal(recoverPack(rollbackStore,rollbackKey,rollbackRoot,hash),false);
    assert.equal(hash(rollbackWorld),'fixture-world-intact');
    assert.throws(()=>swap({root:rollbackRoot,stage:rollbackStage,hash,
      before:{'mods/m.jar':'before','mods/removed.jar':'removed'},after:manifest(rollbackStage,hash),guard(){},
      prepare:d=>prepareRecovery(rollbackStore,rollbackKey,d),journaled:d=>journalLinked(rollbackStore,rollbackKey,d),
      commit:(d,t)=>commitRecovery(rollbackStore,rollbackKey,d,t),complete:(d,t)=>finishRecovery(rollbackStore,rollbackKey,d,t),
      abort:d=>abortRecovery(rollbackStore,rollbackKey,d),rollbackComplete:d=>finishRecovery(rollbackStore,rollbackKey,d),
      save(){throw Error('ENOSPC');}}),/recovery/);
    assert.ok(fs.existsSync(path.join(rollbackRoot,'.unique-pack-swap.json')));
    assert.equal(recoverPack(rollbackStore,rollbackKey,rollbackRoot,hash),true);
    assert.equal(hash(path.join(rollbackRoot,'mods/m.jar')),'before');
    assert.equal(hash(path.join(rollbackRoot,'mods/removed.jar')),'removed');
    assert.equal(fs.existsSync(path.join(rollbackRoot,'mods/added.jar')),false);
    assert.equal(hash(rollbackWorld),'fixture-world-intact');
    // A crash before linking and a lost journal are indistinguishable, so fail closed.
    const preJournalStore={data:{'pack-prepared-recovery':{digest:'a'.repeat(64),phase:'prepared'},
      'pack-prepared':{backup:'00000000-0000-0000-0000-000000000001'}},get(k,f){return Object.hasOwn(this.data,k)?this.data[k]:f;},
      delete(k){delete this.data[k];}};
    assert.throws(()=>recoverPack(preJournalStore,'pack-prepared',path.join(tmp,'restart-1'),hash),/recovery/);
    assert.ok(preJournalStore.get('pack-prepared-recovery',null));
    // A linked journal that disappears after a partial rename is ambiguous and must fail closed.
    const partialRoot=path.join(tmp,'lost-journal-root'),partialStage=path.join(tmp,'lost-journal-stage');
    fs.mkdirSync(path.join(partialRoot,'mods'),{recursive:true});
    fs.mkdirSync(path.join(partialStage,'mods'),{recursive:true});
    fs.mkdirSync(path.join(partialRoot,'saves'));
    fs.writeFileSync(path.join(partialRoot,'mods/m.jar'),'before');
    fs.writeFileSync(path.join(partialRoot,'mods/removed.jar'),'removed');
    fs.writeFileSync(path.join(partialStage,'mods/m.jar'),'after');
    fs.writeFileSync(path.join(partialStage,'mods/added.jar'),'added');
    const partialWorld=path.join(partialRoot,'saves/world.dat');
    fs.writeFileSync(partialWorld,'fixture-world-intact');
    const partialDb=path.join(tmp,'lost-journal-state.json'),partialKey='pack-lost-journal';
    fs.writeFileSync(partialDb,JSON.stringify({[partialKey]:{backup:'00000000-0000-0000-0000-000000000001'}}));
    const partialCrash=spawnSync(process.execPath,['-e',recoveryChild,require.resolve('../lib/pack-updates'),
      require.resolve('../lib/pack-recovery'),partialRoot,partialStage,'1',partialDb,partialKey],{encoding:'utf8'});
    assert.equal(partialCrash.status,93,partialCrash.stderr);
    fs.unlinkSync(path.join(partialRoot,'.unique-pack-swap.json'));
    const partialState=JSON.parse(fs.readFileSync(partialDb,'utf8'));
    assert.equal(partialState[partialKey+'-recovery'].phase,'journaled');
    const partialStore={get(k,f){return Object.hasOwn(partialState,k)?partialState[k]:f;},delete(k){delete partialState[k];}};
    assert.throws(()=>recoverPack(partialStore,partialKey,partialRoot,hash),/recovery/);
    assert.ok(partialState[partialKey+'-recovery']);
    assert.equal(fs.existsSync(path.join(partialRoot,'mods/m.jar')),false);
    assert.equal(hash(partialWorld),'fixture-world-intact');
    let deletedCorruptMarker=false;
    const corruptStore={get(_key,fallback){return {digest:'not-a-sha256'};},delete(){deletedCorruptMarker=true;}};
    assert.throws(()=>recoverPack(corruptStore,'pack-corrupt',path.join(tmp,'restart-1'),hash),/recovery/);
    assert.equal(deletedCorruptMarker,false);
    const wrongIdentity={data:{'pack-wrong-recovery':{digest:'b'.repeat(64),phase:'journaled'},
      'pack-wrong':{project:'other',game:'1.20.1',loader:'fabric',backup:'00000000-0000-0000-0000-000000000001'}},
      get(k,f){return Object.hasOwn(this.data,k)?this.data[k]:f;},delete(k){delete this.data[k];}};
    assert.throws(()=>recoverPack(wrongIdentity,'pack-wrong',path.join(tmp,'restart-1'),hash,
      {managed:true,project:'expected',game:'1.20.1',loader:'fabric'}),/recovery/);
    assert.ok(wrongIdentity.get('pack-wrong-recovery',null));
    const malformedCommitted={data:{'pack-malformed-recovery':{digest:'c'.repeat(64),phase:'committed'},
      'pack-malformed':{}},get(k,f){return Object.hasOwn(this.data,k)?this.data[k]:f;},delete(k){delete this.data[k];}};
    assert.throws(()=>recoverPack(malformedCommitted,'pack-malformed',path.join(tmp,'restart-1'),hash),/recovery/);
    assert.ok(malformedCommitted.get('pack-malformed-recovery',null));
    const fixed={...args.before,'mods/fixed.jar':'expected'};
    assert.throws(()=>swap({...args,before:fixed,after:fixed}),/conflict/);
    fs.writeFileSync(path.join(root,'config/x'),'personal');
    assert.throws(()=>swap(args),/conflict/);
    assert.equal(hash(path.join(root,'config/x')),'personal');
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
  console.log('PASS pack identity, channel, loader, API backoff, file conflicts and rollback');
})().catch(error=>{console.error(error);process.exitCode=1;});
