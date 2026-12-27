// Loaded only by check-interface --packs in a disposable backend process.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Zip = require('adm-zip');
const core = require('../lib/launcher-core.node');
const payloads = new Map();
const versions = ['PackA','PackB'].map((id,n)=>{
  const zip = new Zip();
  const item = Buffer.from('fixture '+id);
  const base = 'https://cdn.modrinth.com/data/TestPack/versions/'+id+'/';
  const hashes = data=>({sha512:crypto.createHash('sha512').update(data).digest('hex')});
  payloads.set(base+'tool.jar',item);
  zip.addFile('modrinth.index.json',Buffer.from(JSON.stringify({
    formatVersion:1,game:'minecraft',name:'Test Pack',versionId:id,
    dependencies:{minecraft:'1.20.1','fabric-loader':'0.16.0'},
    files:[{path:'mods/tool.jar',hashes:hashes(item),fileSize:item.length,downloads:[base+'tool.jar']}]
  })));
  zip.addFile('overrides/config/tool.txt',item);
  const bytes = zip.toBuffer();
  payloads.set(base+'fixture.mrpack',bytes);
  return { id, project_id:'TestPack', version_type:'release', version_number:id,
    date_published:'2025-01-0'+(n+1)+'T00:00:00Z',loaders:['fabric'],game_versions:['1.20.1'],
    changelog:'Changes '+id,files:[{primary:true,filename:'fixture.mrpack',url:base+'fixture.mrpack',size:bytes.length,hashes:hashes(bytes)}]};
});
require.cache[require.resolve('../lib/launcher-core.node')].exports = {...core, httpRequest:async (_,address)=>{
  const route = new URL(address).pathname;
  const value = route.endsWith('/TestPack/version') ? versions :
    route.endsWith('/project/TestPack') ? {id:'TestPack',title:'Test Pack',project_type:'modpack'} :
    versions.find(v=>route.endsWith('/version/'+v.id));
  return {status:value?200:404,body:JSON.stringify(value||{})};
}};
require('../lib/download-file').downloadFile = async (url,target)=>{
  if (!payloads.has(url)) throw Error('Unexpected test download');
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,payloads.get(url));
};
