'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function stat(file) {
  const info=fs.lstatSync(file,{throwIfNoEntry:false});
  if (info?.isSymbolicLink()) throw Error('Linked paths are not supported.');
  return info;
}
function text(file) {
  const info=stat(file);
  if (!info) return '';
  if (!info.isFile() || info.size>2*1024*1024) throw Error('Invalid metadata.');
  return fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
}
const loaders=['vanilla','fabric','quilt','forge','neoforge'];
function describe(dir) {
  if (!stat(dir)?.isDirectory()) return null;
  let root=dir, name=path.basename(dir), version='', loader='vanilla', loaderVersion='', kind='Minecraft';
  const json=file=>JSON.parse(text(path.join(dir,file))||'null');
  const prism=json('mmc-pack.json');
  if (prism) {
    kind='Prism Launcher';
    const components=prism.components;
    if(!Array.isArray(components) || components.some(c=>typeof c?.uid!=='string') ||
        components.filter(c=>c.uid==='net.minecraft').length!==1) {
      return {kind,name,supported:false};
    }
    version=components.find(c=>c.uid==='net.minecraft').version;
    const ids={'net.fabricmc.fabric-loader':'fabric','org.quiltmc.quilt-loader':'quilt','net.minecraftforge':'forge','net.neoforged':'neoforge'};
    const candidates=components.filter(c=>Object.hasOwn(ids,c.uid));
    const mod=candidates[0];
    if (candidates.length>1 || components.some(c=>/loader|liteloader|legacyfabric/i.test(c.uid)&&!Object.hasOwn(ids,c.uid))) {
      return {root:dir,kind,name,version,loader:'unknown',loaderVersion:'',supported:false};
    }
    if (mod) {
      if(typeof mod.version!=='string'||!mod.version.trim())return {kind,name,supported:false};
      loader=ids[mod.uid];loaderVersion=mod.version;
    }
    name=text(path.join(dir,'instance.cfg')).match(/^name=(.+)$/m)?.[1]?.trim() || name;
    root=path.join(dir,stat(path.join(dir,'.minecraft'))?.isDirectory()?'.minecraft':'minecraft');
  } else {
    const curse=json('minecraftinstance.json');
    const modrinth=curse?null:json('profile.json');
    if (curse) {
      kind='CurseForge';
      name=curse.name||name;
      version=curse.gameVersion || curse.baseModLoader?.minecraftVersion;
      const mod=curse.baseModLoader;
      if (mod) {
        loader=String(mod.name||'').split('-')[0].toLowerCase();
        loaderVersion=String(mod.forgeVersion||mod.name?.replace(/^[^-]+-/,'')||'');
      }
    } else if (modrinth?.game_version || modrinth?.metadata?.game_version) {
      kind='Modrinth App';
      const metadata=modrinth.metadata||modrinth;
      name=metadata.name||name;
      version=metadata.game_version;
      loader=String(metadata.loader||metadata.mod_loader||'vanilla').toLowerCase();
      loaderVersion=metadata.loader_version?.id||metadata.loader_version||'';
    } else {
      const folder=path.join(dir,'versions');
      if (!stat(folder)?.isDirectory()) return null;
      const list=fs.readdirSync(folder,{withFileTypes:true}).filter(x=>x.isDirectory() && /^\d+\.\d+(\.\d+)?$/.test(x.name));
      if (list.length===1) version=list[0].name;
    }
  }
  if (!stat(root)?.isDirectory()) return {kind,name,supported:false};
  if (typeof loaderVersion==='string' && (loader==='fabric'||loader==='quilt')) {
    loaderVersion=loaderVersion.replace(new RegExp('^'+loader+'-loader-','i'),'');
    if (version && loaderVersion.endsWith('-'+version)) loaderVersion=loaderVersion.slice(0,-version.length-1);
  }
  const supported=typeof version==='string' && /^(?:1\.(?:1[6-9]|[2-9]\d)|[2-9]\d\.\d+)(?:\.\d+)?$/.test(version)
    && loaders.includes(loader) && (!loaderVersion || typeof loaderVersion==='string' && /^[\w.+-]{1,100}$/.test(loaderVersion));
  // The folder list may change while the confirmation dialog is open.
  // Bind the choice to the source directory and the exact loader metadata.
  const sourceId=crypto.createHash('sha256').update(JSON.stringify([
    path.resolve(root),stat(root).birthtimeMs,kind,name,version,loader,loaderVersion
  ])).digest('hex');
  return {root,kind,name:String(name).slice(0,80),version,loader,loaderVersion,supported,sourceId};
}
function discover(base) {
  if (!path.isAbsolute(base) || !stat(base)?.isDirectory()) throw Error('Select a local folder.');
  const single=describe(base);
  if (single) return [single];
  const result=[];
  for(const item of fs.readdirSync(base,{withFileTypes:true}).filter(e=>e.isDirectory()).slice(0,200)) {
    try {
      const profile=describe(path.join(base,item.name));
      if (profile) result.push(profile);
    } catch { result.push({kind:'?',name:item.name,supported:false}); }
  }
  return result;
}
const categories={
  graphics:['graphicsMode','renderDistance','simulationDistance','maxFps','enableVsync','particles','clouds','mipmapLevels','entityShadows','gamma','biomeBlendRadius'],
  sound:['master','music','record','weather','block','hostile','neutral','player','ambient','voice'].map(k=>'soundCategory_'+k),
  controls:['forward','back','left','right','jump','sneak','sprint','inventory','drop','attack','use','chat','pickItem','swapOffhand','playerlist','command','togglePerspective',...Array.from({length:9},(_,i)=>'hotbar.'+(i+1))].map(k=>'key_key.'+k),
  language:['lang'],game:['autoJump','bobView','mouseSensitivity','invertYMouse','fov','showSubtitles','sprintToggled','sneakToggled']
};
function options(root) {
  const keys=new Set(Object.values(categories).flat()), values={};
  for (const line of text(path.join(root,'options.txt')).split(/\r?\n/)) {
    const i=line.indexOf(':'),key=line.slice(0,i),value=line.slice(i+1);
    if (keys.has(key) && /^[a-z0-9_.+-]{1,70}$/i.test(value)) values[key]=value;
  }
  return values;
}
function files(root,folders) {
  if(!stat(root)?.isDirectory()) return [];
  const result=[];
  function walk(dir,rel,depth) {
    if(depth>48) throw Error('Directory nesting limit exceeded.');
    for(const item of fs.readdirSync(dir,{withFileTypes:true})) {
      if (item.isSymbolicLink()) throw Error('Linked paths are not supported.');
      const full=path.join(dir,item.name),key=rel+'/'+item.name;
      if(item.isDirectory()) walk(full,key,depth+1);
      else if(item.isFile()){
        if (result.length>=150000) throw Error('File limit exceeded.');
        result.push({full,key,size:stat(full).size});
      }
    }
  }
  for (const folder of folders) {
    const dir=path.join(root,folder);
    if(stat(dir)?.isDirectory()) walk(dir,folder,0);
  }
  return result;
}
function diagnosticMods(root){
  return files(root,['mods']).filter(item=>/^mods\/[^/]+\.jar$/i.test(item.key)).map(item=>item.key.slice(5));
}
async function copyProfile(profile,dest,includeWorlds,includeOptions,disabledMod=null) {
  const source=profile.root;
  if(!profile.supported || !source || fs.existsSync(dest) ||
    path.resolve(dest).toLowerCase().startsWith(path.resolve(source).toLowerCase()+path.sep)) throw Error('Invalid import path.');
  const list=files(source,['mods','resourcepacks','shaderpacks',...(includeWorlds?['saves']:[])])
    .filter(item=>!item.key.startsWith('mods/') || /^mods\/[^/]+\.jar(?:\.disabled)?$/i.test(item.key))
    .filter(item=>!/(?:^|\/)(?:\.env|accounts?|auth|credentials?|tokens?|launcher_accounts|session)(?:[./_-]|$)/i.test(item.key));
  if(disabledMod!==null&&(!list.some(item=>item.key==='mods/'+disabledMod)||!/^([^/\\]+)\.jar$/i.test(disabledMod)))throw Error('Unknown mod');
  const prefs=includeOptions?options(source):{};
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  const disk=fs.statfsSync(path.dirname(dest));
  if(disk.bavail*disk.bsize<list.reduce((n,f)=>n+f.size,0)+1048576) throw Error('Not enough disk space.');
  const tmp=fs.mkdtempSync(path.join(path.dirname(dest),'.import-'));
  try {
    for (const item of list) {
      const out=path.join(tmp,item.key+(disabledMod!==null&&item.key==='mods/'+disabledMod?'.disabled':''));
      await fs.promises.mkdir(path.dirname(out),{recursive:true});
      if(!stat(item.full)?.isFile()) throw Error('Source changed.');
      await fs.promises.copyFile(item.full,out,fs.constants.COPYFILE_EXCL);
    }
    if(Object.keys(prefs).length) fs.writeFileSync(path.join(tmp,'options.txt'),Object.entries(prefs).map(([k,v])=>k+':'+v).join('\n')+'\n');
    fs.renameSync(tmp,dest);
    return list.length;
  } catch(error) { fs.rmSync(tmp,{recursive:true,force:true}); throw error; }
}

async function snapshot(root) {
  const rows=[], list=files(root,['mods','resourcepacks','shaderpacks']);
  for (const {key,full} of list) {
    const digest=crypto.createHash('sha256');
    for await(const bytes of fs.createReadStream(full)) digest.update(bytes);
    const {modId,modVersion}=/^mods\/.*\.jar(?:\.disabled)?$/i.test(key)
      ?require('./launcher-core.node').modMetadata(full):{};
    rows.push({modId,modVersion,name:key.replace(/\.disabled$/i,''),disabled:/\.disabled$/i.test(key),hash:digest.digest('hex')});
  }
  return {rows,options:options(root),bytes:list.reduce((n,f)=>n+f.size,0)};
}
function compare(left,right) {
  // A duplicate ID is ambiguous. Never discard either row or use IDs for installation.
  const ambiguous=new Set(), pairedNames=new Set();
  for(const {rows} of [left,right]){
    const seen=new Set(), paths=new Set();
    for(const {name,modId} of rows){
      if(paths.has(name))pairedNames.add(name);
      paths.add(name);
      if(!modId)continue;
      if(seen.has(modId))ambiguous.add(modId);
      seen.add(modId);
    }
  }
  // Both mod.jar and mod.jar.disabled can exist in a manually edited folder.
  const identity=item=>pairedNames.has(item.name)?'pair:'+item.disabled+':'+item.name:item.modId&&!ambiguous.has(item.modId)?'id:'+item.modId:'path:'+item.name;
  const remaining=new Map(left.rows.map(item=>[identity(item),item]));
  const changes=[];
  for(const item of right.rows) {
    const key=identity(item), old=remaining.get(key);
    if (!old) changes.push({kind:'+',...item});
    else if(old.hash!==item.hash || old.disabled!==item.disabled) changes.push({kind:'~',...item,previousVersion:old.modVersion,previous:old.hash});
    remaining.delete(key);
  }
  for(const item of remaining.values()) changes.push({kind:'−',...item});
  for(const name of new Set([...Object.keys(left.options),...Object.keys(right.options)])) {
    if(left.options[name]!==right.options[name]) changes.push({kind:'~',name:name+' '+(left.options[name]??'—')+' → '+(right.options[name]??'—')});
  }
  return changes;
}
module.exports={diagnosticMods,discover,copyProfile,snapshot,compare,categories,options,stat,text};
