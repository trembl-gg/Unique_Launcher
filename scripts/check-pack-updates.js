const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {PackCatalog,swap,manifest,target,recover} = require('../lib/pack-updates');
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
    const fixed={...args.before,'mods/fixed.jar':'expected'};
    assert.throws(()=>swap({...args,before:fixed,after:fixed}),/conflict/);
    fs.writeFileSync(path.join(root,'config/x'),'personal');
    assert.throws(()=>swap(args),/conflict/);
    assert.equal(hash(path.join(root,'config/x')),'personal');
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
  console.log('PASS pack identity, channel, loader, API backoff, file conflicts and rollback');
})().catch(error=>{console.error(error);process.exitCode=1;});
