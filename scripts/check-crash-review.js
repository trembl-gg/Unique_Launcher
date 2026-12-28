const assert=require('node:assert/strict');
const {eventModule,reportCrash,crashHistory}=require('../lib/crash-review');
const {analyzeCrash}=require('../lib/launcher-core.node');
const renderer=require('node:fs').readFileSync('renderer/renderer.js','utf8');
const mask=require('node:vm').runInNewContext(renderer.slice(renderer.indexOf('function privateLogLine'),renderer.indexOf('function appendLog('))+';privateLogLine');
const sample=String.raw`C:\Users\Sample User\.minecraft\mods\demo.jar: java.lang.OutOfMemoryError user@example.org 192.0.2.5 syntheticUser 01234567-89ab-cdef-0123-456789abcdef Bearer test-secret --accessToken test-value synthetic-session`;
const masked=mask(sample,{nickname:'SyntheticUser',sessionToken:'synthetic-session'});
assert.doesNotMatch(masked,/Sample User|example.org|192\.0|synthetic|01234567|test-secret|test-value/i);
assert.match(masked,/demo\.jar: java\.lang\.OutOfMemoryError/);
const headers=mask('X-Api-Key: hidden-key\n{"clientSecret":"hidden-secret"}\nSet-Cookie: sid=hidden-cookie; Path=/\nCookie: a=hidden-a; b=hidden-b\njava.lang.Error',{});
assert.doesNotMatch(headers,/hidden/);
assert.match(headers,/java\.lang\.Error/);
const now=Date.now();
const xml='<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event"><System><Provider Name="Application Error"/><EventID Qualifiers="0">1000</EventID><TimeCreated SystemTime="'+new Date(now).toISOString()+'"/></System><EventData><Data Name="ProcessId">0x64</Data><Data Name="AppName">javaw.exe</Data><Data Name="ExceptionCode">c0000005</Data><Data Name="ModuleName">fixture.dll</Data></EventData></Event>';
assert.equal(eventModule(xml,100,now-10,now,'javaw.exe'),'fixture.dll');
assert.equal(eventModule(xml,101,now-10,now,'javaw.exe'),'');
assert.equal(eventModule(xml,100,now+1,now+2,'javaw.exe'),'');
assert.equal(eventModule(xml,100,now-1,now+2,'other.exe'),'');
for(const bad of [xml.replace('Application Error','Other'),xml.replace('>1000<','>1001<'),xml.replace('c0000005','e0434352'),xml.replace('fixture.dll','C:/Users/private.dll')]){
  assert.equal(eventModule(bad,100,now-10,now,'javaw.exe'),'');
  assert.equal(eventModule(bad+xml,100,now-10,now,'javaw.exe'),'fixture.dll');
}
(async()=>{
  const fs=require('node:fs'),path=require('node:path');
  const {GameLogs}=require('../lib/game-logs');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'native-qa-'));
  try{
    const logs=new GameLogs({root,directory:path.join(root,'launcher')});
    const header=name=>'# Problematic frame:\r\n# C ['+name+'.dll+0x100]\n';
    fs.writeFileSync(path.join(root,'hs_err_pid12.log'),header('actual')+'sensitive-value'.repeat(10000));
    for(let i=50;i<58;i++)fs.writeFileSync(path.join(root,'hs_err_pid'+i+'.log'),header('wrong'));
    await logs.collect(1,false,12);
    assert.equal(analyzeCrash(0xc0000005,logs.nativeFrame).module,'actual.dll');
    assert(!fs.readFileSync(logs.file,'utf8').includes('sensitive-value'));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
  const disk=new Map(), data=[];
  const args={owner:"A",instanceId:"one",code:1,state:{process:{pid:100}},logs:{root:'guest',evidence:'java.lang.OutOfMemoryError: my-secret',collect:async()=>{}},
    store:{get:(k,v)=>disk.get(k)||v,set:(k,v)=>disk.set(k,v)},analyze:analyzeCrash,send:item=>data.push(item)};
  for(let i=0;i<3;i++)await reportCrash(args);
  assert.equal(data[2].diagnosis.kind,'memory');
  assert(data[2].repeated);
  assert(!JSON.stringify([...disk.values(),data]).includes('my-secret'));
  await reportCrash({...args,code:0});
  assert.equal(data.length,3);
  for(let n=0;n<12;n++)await reportCrash(args);
  assert.equal(crashHistory(args.store,'A','one').length,12);
  assert.deepEqual(crashHistory(args.store,'B','one'),[]);
  assert.deepEqual(crashHistory(args.store,'A','two'),[]);
  console.log('PASS crash history and Application Error PID, executable, exception and time filters');
})().catch(e=>{console.error(e);process.exitCode=1;});
