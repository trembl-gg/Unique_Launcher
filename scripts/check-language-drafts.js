'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ctx={window:{},MutationObserver:class{observe(){}disconnect(){}}};
for(const file of ['localizer','translations','language-drafts'])
  vm.runInNewContext(fs.readFileSync('renderer/'+file+'.js','utf8'),ctx);
const {extraTranslations:base,languageDrafts:drafts,Localizer}=ctx.window;
const tokens=s=>(s.match(/\{[^{}]+\}/g)||[]).sort();
const langs=['de','fr','nl','kk','uk'];
const missing=Object.keys(base).filter(k=>!Object.hasOwn(drafts,k));
for(const [key,row] of Object.entries(drafts)){
  assert(base[key],key);
  assert.deepEqual(Object.keys(row),langs);
  for(const [lang,text] of Object.entries(row)){
    assert(text.trim()&&!/[\x00-\x1f\ufffd]/.test(text),lang+' '+key);
    assert.deepEqual(tokens(text),tokens(base[key].en),lang+' '+key);
  }
  Object.assign(base[key],row);
}
for(const {en} of ctx.window.translationPatterns){
  const row=ctx.window.patternDrafts[en];
  assert.deepEqual(Object.keys(row),langs);
  for(const text of Object.values(row))assert.deepEqual(tokens(text),tokens(en),en);
}
console.log('Dynamic templates:',ctx.window.translationPatterns.length);
for(const row of [...ctx.window.interfaceLabels,...ctx.window.backendLabels,...ctx.window.backendPatterns]){
  for(const lang of ['ru','en','es',...langs]){
    assert(row[lang]?.trim());
    assert.deepEqual(tokens(row[lang]),tokens(row.en));
  }
}
let lang='en';
const translator=new Localizer(base,()=>lang);
const target={};
let text='Профиль';
for(lang of [...langs,'ru','en','es']){
  text=translator.value(text,target,'text');
  assert.equal(text,base['Профиль'][lang]||'Профиль');
}
console.log('Draft static keys:',Object.keys(drafts).length,'of',Object.keys(base).length);
if(process.argv.includes('--strict'))assert.equal(missing.length,0,'Missing draft keys: '+missing.length);

const renderer=fs.readFileSync('renderer/renderer.js','utf8');
const navigation=renderer.slice(renderer.indexOf('const staticTranslations'),renderer.indexOf('const localizer ='));
const html=fs.readFileSync('renderer/index.html','utf8');
const known=new Set([...Object.keys(base),...ctx.window.interfaceLabels.map(row=>row.ru),'Русский','Қазақша','Українська']);
for(const match of html.matchAll(/>([^<>]*[А-Яа-я][^<>]*)<|(?:aria-label|placeholder|title)="([А-Яа-я][^"]+)"/g)){
  const label=(match[1]||match[2]).trim();
  assert(known.has(label)||navigation.includes("'"+label+"'"),label);
}

ctx.window.translationPatterns.push(...Localizer.backendPatterns(ctx.window.backendPatterns));
const dictionary=Object.fromEntries([...ctx.window.backendLabels,...ctx.window.interfaceLabels].map(row=>[row.ru,row]));
const redirectExample='http://127.0.0.1:48128/spotify/callback';
const redirectRow=ctx.window.backendLabels.find(row=>row.ru.includes(redirectExample));
assert(dictionary['Некорректная аватарка.']);
for(const locale of ['ru','en','es',...langs])assert(redirectRow[locale].includes(redirectExample),locale);
const actions=new Localizer(dictionary,()=>lang);
for(lang of ['ru','en','es',...langs]){
  for(const row of ctx.window.backendPatterns){
    for(const key of ['ru','en'])assert.equal(actions.value(row[key].replace('{1}','key.test'),{},'text'),row[lang].replace('{1}','key.test'));
  }
  for(const row of Object.values(dictionary)){
    assert.equal(actions.value(row.ru,{},'text'),row[lang]);
    assert.equal(actions.value(row.en,{},'text'),row[lang]);
  }
}
