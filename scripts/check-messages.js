'use strict';
const assert=require('node:assert/strict');
const {languages,catalog,message,date,number}=require('../renderer/messages').launcherMessages;
const placeholders={horizonMismatch:['game','client','assets'],updates:['count'],importing:['name'],imported:['name'],installedCount:['count'],searchCount:['count'],downloadingItem:['name'],readyInstance:['name'],skinApplied:['name']};
for(const [key,row] of Object.entries(catalog)){
  assert.equal(row.length,languages.length,key);
  for(const [i,lang] of languages.entries()){
    const value=row[i];
    assert(value,key+' '+lang);
    if(key==='updates'){
      assert(value.other);
      for(const n of [0,1,2,5,11,21,22,1000]){
        const text=message(lang,key,{count:n});
        assert(text.includes(number(lang,n)));
        assert(!/[{}]/.test(text));
      }
    }
    for(const form of typeof value==='string'?[value]:Object.values(value)){
      assert(form.trim());
      const fields=placeholders[key]||[];
      assert.deepEqual(form.match(/\{[^}]*\}/g)||[],fields.map(k=>'{'+k+'}'));
      assert(!/[{}]/.test(form.replace(/\{\w+\}/g,'')));
      if(fields.includes('name'))assert(message(lang,key,{name:'<QA> $1'}).includes('<QA> $1'));
    }
    assert(date(lang,new Date(2026,11,30)).includes('2026'));
  }
}
assert.equal(message('xx','compare'),'Compare');
for(const lang of languages){
  for(const count of [0,2]){
    const text=require('../renderer/messages').launcherMessages.launchSummary(lang,{
      syncedMods:Array(count),wallpaperPack:'Sky $1',playerAssetsPack:'QA_1',
      loader:{name:'Fabric',loaderVersion:'0.16'},java:{major:21},maxFps:60
    });
    assert(text.startsWith(message(lang,count?'launchMods':'launchCurrent')));
    for(const part of ['Sky $1','QA_1','Fabric 0.16','Java 21',message(lang,'launchFps'),'60'])assert(text.includes(part));
  }
}
assert.equal(message('uk-UA','updates',{count:22}),'Доступні 22 оновлення');
assert.throws(()=>message('de','updates'));
console.log('PASS locale keys, placeholders, counts, dates and fallback across eight catalogs');

for(const lang of languages)assert.match(require('../renderer/version-advice')('1.18',lang).message,/CVE-2021-44228/);

for(const file of ['main.js','lib/launch-session.js']){
  const code=require('node:fs').readFileSync(file,'utf8');
  for(const [,stage] of code.matchAll(/\.setStage\(['"]([\w-]+)['"]\)/g)){
    assert(Object.hasOwn(catalog,'stage-'+stage),'Untranslated launch stage '+stage);
  }
}
