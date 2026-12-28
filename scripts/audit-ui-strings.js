'use strict';
// Review queue, not proof of coverage. Includes technical errors and testable
// UI literals. Computed expressions and third-party messages need GUI review.
const fs=require('node:fs'), vm=require('node:vm');
const ctx={window:{}};
for(const file of ['translations','language-drafts'])
  vm.runInNewContext(fs.readFileSync('renderer/'+file+'.js','utf8'),ctx);
const w=ctx.window;
const known=new Set([...Object.keys(w.extraTranslations),...Object.values(w.extraTranslations).flatMap(Object.values),
  ...[...w.backendLabels,...w.interfaceLabels].flatMap(Object.values)]);
const patterns=[...w.translationPatterns.map(row=>row.match),...w.backendPatterns.map(row=>new RegExp('^'+row.ru.split('{1}').map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('(.+)')+'$'))];
const groups={};
for(const dir of ['renderer','lib','.']){
  for(const name of dir==='.'?['main.js']:fs.readdirSync(dir).filter(n=>n.endsWith('.js')&&!['language-drafts.js','messages.js','translations.js'].includes(n))){
    const file=dir==='.'?name:dir+'/'+name;
    const lines=fs.readFileSync(file,'utf8').split(/\r?\n/);
    lines.forEach((line,n)=>{
      if(!/(?:textContent|innerText|innerHTML|title\s*=|placeholder|aria-label|setStatusText|setMessage|showToast|showError|alert\(|confirm\(|prompt\(|Error\(|error\s*:|message\s*:|setCustomValidity|setButtonIconText)/.test(line))return;
      for(const [,quote,raw] of line.matchAll(/(['"`])((?:\\.|(?!\1).)+?)\1/g)){
        const text=raw.trim().replace(/\s+/g,' ');
        if(!/[а-яё]|[A-Za-z]{2,} [a-zA-Z]|^[A-Z][a-z]+$/i.test(text)||known.has(text)||patterns.some(p=>p.test(text)))continue;
        if(!/[а-яё ]/i.test(text)&&!/^[A-Z][a-z]+$/.test(text))continue;
        const key=quote==='`'&&text.includes('${')?'template':dir==='renderer'?'ui':'backend';
        (groups[key]??=new Map()).set(text,file+':'+(n+1));
      }
    });
  }
}
for(const [key,items] of Object.entries(groups)){
  console.log(key,items.size);
  if(process.argv.includes('--'+key))for(const [literal,location] of items)console.log(location,literal);
}
