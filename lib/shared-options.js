'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {options,categories,stat,text}=require('./profile-tools');

function signature(item) {
  if (!item || item.engine==='horizon' || !item.minecraftVersion) throw Error('Java profile required');
  return JSON.stringify([item.minecraftVersion,item.loader,item.loaderVersion||'']);
}
function inspect(root) {
  if (!stat(root)?.isDirectory()) throw Error('Missing instance');
  const file=path.join(root,'options.txt');
  const raw=text(file);
  return {file,raw,values:options(root)};
}
function template(source,target,from,to,groups,exclude=[],previous=null) {
  if(!Array.isArray(groups)||!Array.isArray(exclude))throw Error('Invalid options');
  const keep=Object.values(categories).flat().filter(key=>exclude.includes(key));
  if (signature(source)!==signature(target) || from===to) throw Error('Incompatible profiles');
  const src=inspect(from), dest=inspect(to);
  const selected=Object.keys(categories).filter(group=>groups.includes(group));
  const values={},before={},original={};
  for(const key of selected.flatMap(group=>categories[group])) {
    if (keep.includes(key)||!Object.hasOwn(src.values,key)) continue;
    values[key]=src.values[key];
    before[key]=dest.values[key]??null;
    // Refreshing the template must not turn a synced value into the rollback
    // baseline. Preserve intentional edits made locally between refreshes.
    const prior=previous?.original||previous?.before;
    original[key]=previous?.signature===signature(target) && prior && Object.hasOwn(prior,key) &&
      before[key]===(previous.applied ? previous.values[key] : previous.before[key])
      ? prior[key] : before[key];
  }
  if(!Object.keys(values).length) throw Error('No compatible options');
  return {signature:signature(target),source:source.id,groups:selected,exclude:keep,values,before,original};
}
function apply(plan,item,root,restore=false) {
  if(plan.signature!==signature(item)) throw Error('Profile version changed');
  const {file,raw,values}=inspect(root);
  const lines=raw.split(/\r?\n/);
  const keys=Object.keys(plan.values);
  const allowed=new Set(Object.values(categories).flat());
  const output=restore?(plan.original||plan.before):plan.values;
  let changed=false;
  for(const key of keys) {
    const found=lines.filter(line=>line.startsWith(key+':'));
    const current=values[key]??null;
    if(!allowed.has(key)||found.length>1||(found.length&&current===null)||
      (current!==plan.values[key]&&(plan.applied||current!==plan.before[key]))||
      (output[key]!==null&&!/^[a-z0-9_.+-]{1,70}$/i.test(output[key]))) throw Error('Options conflict: '+key);
    changed ||= current!==output[key];
  }
  if(!changed) return;
  const remaining=lines.filter(line=>!keys.some(key=>line.startsWith(key+':')));
  if(remaining.at(-1)==='') remaining.pop();
  for(const key of keys) if(output[key]!==null) remaining.push(key+':'+output[key]);
  const newline=raw.includes('\r\n')?'\r\n':'\n';
  const backup=file+'.unique-backup';
  if(!restore && stat(file) && !stat(backup)) fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
  const tmp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(tmp,remaining.join(newline)+newline,{flag:'wx'});
  try {
    if(text(file)!==raw) throw Error('Concurrent change');
    fs.renameSync(tmp,file);
  } finally {fs.rmSync(tmp,{force:true});}
}
module.exports={signature,template,apply};
