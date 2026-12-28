const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { discover,copyProfile,snapshot,compare } = require('../lib/profile-tools');
(async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'unique-import-'));
  try {
    const source=path.join(tmp,'source');
    const add=(rel,body)=>{
      const out=path.join(source,rel);
      fs.mkdirSync(path.dirname(out),{recursive:true});
      fs.writeFileSync(out,typeof body==='string'?body:JSON.stringify(body));
    };
    add('prism/mmc-pack.json',{components:[{uid:'net.minecraft',version:'1.20.1'},{uid:'net.fabricmc.fabric-loader',version:'0.16.0'}]});
    add('modrinth/profile.json',{name:'Test',game_version:'1.20.1',loader:'fabric'});
    add('curse/minecraftinstance.json',{name:'Test',gameVersion:'1.20.1',baseModLoader:{name:'forge-47.2.0-beta'}});
    add('unsupported/profile.json',{game_version:'1.7.10',loader:'other'});
    for(const dir of ['prism/.minecraft','modrinth','curse']){
      add(dir+'/mods/demo.jar.disabled','dummy');
      add(dir+'/saves/world/level.dat','fixture');
      add(dir+'/options.txt','lang:en_us\naccessToken:no\nresourcePacks:[]');
      add(dir+'/launcher_accounts.json','never-copy');
      add(dir+'/config/login.json','sensitive');
    }
    const list=discover(source);
    assert.equal(list.length,4);
    assert.equal(list.filter(x=>x.supported).length,3);
    assert.equal(list.find(x=>x.kind==='CurseForge').loaderVersion,'47.2.0-beta');
    add('mixed/mmc-pack.json',{components:[{uid:'net.minecraft',version:'1.20.1'},{uid:'net.minecraftforge',version:'47.2.0'},{uid:'net.fabricmc.fabric-loader',version:'0.16.0'}]});
    assert.equal(discover(path.join(source,'mixed'))[0].supported,false);
    add('composite/profile.json',{metadata:{game_version:'1.20.1',loader:'fabric',loader_version:{id:'fabric-loader-0.16.0-1.20.1'}}});
    assert.equal(discover(path.join(source,'composite'))[0].loaderVersion,'0.16.0');
    for(const dir of ['alpha','beta'])add(dir+'/profile.json',{name:'Same',game_version:'1.20.1',loader:'fabric',loader_version:'0.16.0'});
    const identify=dir=>discover(path.join(source,dir))[0].sourceId;
    const initial=identify('alpha');
    assert(initial && initial===identify('alpha'));
    assert.notEqual(initial,identify('beta'));
    add('alpha/profile.json',{name:'Same',game_version:'1.20.1',loader:'fabric',loader_version:'0.16.1'});
    assert.notEqual(initial,identify('alpha'));
    const game={uid:'net.minecraft',version:'1.20.1'};
    for(const components of [[game,game],[null],[game,{uid:'net.minecraftforge'}],[game]]){
      add('malformed/mmc-pack.json',{components});
      assert.equal(discover(path.join(source,'malformed'))[0].supported,false);
    }
    const original=fs.promises.copyFile, disk=fs.statfsSync;
    const attempt=()=>copyProfile(list.find(x=>x.supported),path.join(tmp,'failed'),true,true);
    try {
      fs.statfsSync=()=>({bavail:0,bsize:4096});
      await assert.rejects(attempt(),/disk space/);
      fs.statfsSync=disk;
      let copied=0;
      fs.promises.copyFile=async (...args)=>{
        if(copied++) throw Error('EIO');
        return original(...args);
      };
      await assert.rejects(attempt(),/EIO/);
      assert.deepEqual(fs.readdirSync(tmp),['source']);
    } finally {
      fs.promises.copyFile=original;
      fs.statfsSync=disk;
    }
    for (const item of list.filter(x=>x.supported)) {
      const dest=path.join(tmp,item.kind);
      assert.equal(await copyProfile(item,dest,true,true),2);
      assert.equal(fs.readFileSync(path.join(dest,'options.txt'),'utf8'),'lang:en_us\n');
      assert.deepEqual(fs.readdirSync(dest).sort(),['mods','options.txt','saves']);
      assert.equal(fs.readFileSync(path.join(item.root,'saves/world/level.dat'),'utf8'),'fixture');
      await assert.rejects(copyProfile(item,dest,true,true));
      const before=await snapshot(dest);
      fs.renameSync(path.join(dest,'mods/demo.jar.disabled'),path.join(dest,'mods/demo.jar'));
      const diff=compare(before,await snapshot(dest));
      assert.equal(diff.length,1);assert.equal(diff[0].kind,'~');assert.equal(diff[0].disabled,false);
    }
    const mods=path.join(tmp,'mod-test','mods');
    fs.mkdirSync(mods,{recursive:true});
    const jar=(file,version)=>{
      const zip=new (require('adm-zip'))();
      zip.addFile('fabric.mod.json',Buffer.from(JSON.stringify({id:'fixture',version})));
      zip.writeZip(path.join(mods,file));
    };
    jar('first.jar','1.0');
    const a=await snapshot(path.dirname(mods));
    fs.unlinkSync(path.join(mods,'first.jar'));
    jar('renamed.jar.disabled','2.0');
    const b=await snapshot(path.dirname(mods));
    const changed=compare(a,b);
    assert.equal(changed.length,1);assert.equal(changed[0].previousVersion,'1.0');
    assert.equal(changed[0].modVersion,'2.0');assert(changed[0].disabled);
    jar('renamed.jar','2.0');
    const pair=await snapshot(path.dirname(mods));
    assert.deepEqual(compare(pair,pair),[]);
    for(const [left,right] of [[pair,b],[b,pair]]){
      const diff=compare(left,right);
      assert.equal(diff.length,1);
      assert.equal(diff[0].disabled,false);
      assert.equal(diff[0].kind,left===pair?'−':'+');
    }
    fs.unlinkSync(path.join(mods,'renamed.jar'));
    jar('second.jar','3.0');
    assert.equal(compare(a,await snapshot(path.dirname(mods))).length,3);
    console.log('PASS Prism, CurseForge and Modrinth folder imports, exclusions, duplicate target, disabled state comparison');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
