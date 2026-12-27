'use strict';
const assert=require('node:assert/strict');
const {languages,catalog,message,date,number}=require('../renderer/messages').launcherMessages;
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
      assert.deepEqual(form.match(/\{[^}]*\}/g)||[],key==='updates'?['{count}']:[]);
      assert(!/[{}]/.test(form.replace('{count}','')));
    }
    assert(date(lang,new Date(2026,11,30)).includes('2026'));
  }
}
assert.equal(message('xx','compare'),'Compare');
assert.equal(message('uk-UA','updates',{count:22}),'Доступні 22 оновлення');
assert.throws(()=>message('de','updates'));
console.log('PASS locale keys, placeholders, counts, dates and fallback across eight catalogs');

for(const lang of languages)assert.match(require('../renderer/version-advice')('1.18',lang).message,/CVE-2021-44228/);
