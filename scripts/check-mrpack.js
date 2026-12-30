'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Zip = require('adm-zip');
const {install,readPack} = require('../lib/mrpack');

const hash = bytes => crypto.createHash('sha512').update(bytes).digest('hex');
const data = Buffer.from('synthetic');
const original = {path:'mods/fixture.jar',hashes:{sha512:hash(data)},fileSize:data.length,
  downloads:['https://cdn.modrinth.com/data/Test/versions/V/fixture.jar']};
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'unique-mrpack-'));
const file = path.join(tmp,'test.mrpack');
function write(files,extra=()=>{},deps={minecraft:'1.20.1'}) {
  const zip = new Zip();
  zip.addFile('modrinth.index.json',Buffer.from(JSON.stringify({
    formatVersion:1,game:'minecraft',dependencies:deps,files
  })));
  extra(zip);
  zip.writeZip(file);
}
let calls=0;
async function download(item,target){
  calls++;
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,data);
  return {path:target};
}
const verify=(target,hashes)=>hash(fs.readFileSync(target))===hashes.sha512;
(async()=>{
  try {
    const root=path.join(tmp,'instance');
    const run=(managed=false,get=download)=>install(file,root,managed,get,verify);
    for(const deps of [{minecraft:'..'},{minecraft:'1.20.1',forge:'COM1'}]) {
      write([],undefined,deps);
      await assert.rejects(run(),/unsafe/);
    }
    for(const patch of [
      {path:'../outside'}, {path:'mods/../file.jar'}, {path:'C:/file'}, {path:'mods/NUL.jar'},
      {path:'config/link:stream'}, {path:'mods\\file.jar'}, {path:'saves/a/level.dat'},
      {hashes:{sha512:[hash(data)]}}, {env:[]}, {env:{client:'invalid'}}, {env:{server:false}},
      {downloads:[]}, {downloads:['http://invalid.example/']}, {fileSize:0}, {hashes:{}}
    ]){
      write([original,{...original,path:'mods/test.jar',...patch}]);
      await assert.rejects(run(),/unsafe/);
      assert(!fs.existsSync(root));
    }
    write([original,{...original,path:'Mods/FIXTURE.jar'}]);
    await assert.rejects(run(),/unsafe/);
    write([],zip=>{zip.addFile('overrides/config/link',data);zip.getEntry('overrides/config/link').attr=0o120777*65536;});
    assert.throws(()=>readPack(file,false),/unsafe/);
    write([],zip=>zip.addFile('overrides/saves/world/level.dat',data));
    await assert.rejects(run(true),/unsafe/);
    write([],zip=>zip.addFile('modrinth.index.json',Buffer.alloc(8*1024*1024+1)));
    assert.throws(()=>readPack(file,false),/unsafe/);
    write([],()=>{},{minecraft:'1.20.1',forge:'47','fabric-loader':'0.16'});
    await assert.rejects(run(),/unsafe/);
    assert.equal(calls,0);
    write([{...original,hashes:{sha512:'a'.repeat(128)}}]);
    await assert.rejects(run(),/unverified/);
    write([original,{...original,path:'mods/server.jar',env:{client:'unsupported',server:'required'}}],zip=>{
      zip.addFile('overrides/config/a.txt',data);
      zip.addFile('client-overrides/config/a.txt',Buffer.from('client'));
    });
    await assert.rejects(run(false,async()=>{throw Error('interrupted');}),/interrupted/);
    assert.deepEqual(fs.readdirSync(tmp),['test.mrpack']);
    const outside=path.join(tmp,'other');
    fs.mkdirSync(outside);
    const linked=path.join(tmp,'linked');
    fs.symlinkSync(outside,linked,process.platform==='win32'?'junction':'dir');
    await assert.rejects(install(file,path.join(linked,'child'),false,download,verify),/unsafe/);
    assert.deepEqual(fs.readdirSync(outside),[]);
    const outcomes=await Promise.allSettled([run(),run()]);
    assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
    const installed=outcomes.find(x=>x.status==='fulfilled').value.installed[0];
    assert(!fs.existsSync(path.join(root,'mods','server.jar')));
    assert.equal(installed.path,path.join(root,'mods','fixture.jar'));
    assert.deepEqual(fs.readFileSync(installed.path),data);
    assert.equal(fs.readFileSync(path.join(root,'config','a.txt'),'utf8'),'client');
    assert(!fs.readdirSync(tmp).some(n=>n.startsWith('.mrpack-')));
    console.log('PASS isolated mrpack validation, links, bounds, integrity, interruption and competing imports');
  }finally{
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:2});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
