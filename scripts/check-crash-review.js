const assert=require('node:assert/strict');
const {eventModule,reportCrash}=require('../lib/crash-review');
const {analyzeCrash}=require('../lib/launcher-core.node');
const now=Date.now();
const xml='<Event><TimeCreated SystemTime="'+new Date(now).toISOString()+'"/><Data Name="ProcessId">0x64</Data><Data Name="AppName">javaw.exe</Data><Data Name="ExceptionCode">c0000005</Data><Data Name="ModuleName">fixture.dll</Data></Event>';
assert.equal(eventModule(xml,100,now-10,now,'javaw.exe'),'fixture.dll');
assert.equal(eventModule(xml,101,now-10,now,'javaw.exe'),'');
assert.equal(eventModule(xml,100,now+1,now+2,'javaw.exe'),'');
assert.equal(eventModule(xml,100,now-1,now+2,'other.exe'),'');
(async()=>{
  const disk=new Map(), data=[];
  const args={code:1,state:{process:{pid:100}},logs:{root:'guest',evidence:'java.lang.OutOfMemoryError: my-secret',collect:async()=>{}},
    store:{get:(k,v)=>disk.get(k)||v,set:(k,v)=>disk.set(k,v)},analyze:analyzeCrash,send:item=>data.push(item)};
  for(let i=0;i<3;i++)await reportCrash(args);
  assert.equal(data[2].diagnosis.kind,'memory');
  assert(data[2].repeated);
  assert(!JSON.stringify([...disk.values(),data]).includes('my-secret'));
  await reportCrash({...args,code:0});
  assert.equal(data.length,3);
  console.log('PASS crash history and Application Error PID, executable, exception and time filters');
})().catch(e=>{console.error(e);process.exitCode=1;});
