'use strict';
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

function eventModule(xml, pid, start, end, executable) {
  for (const event of xml.match(/<Event\b[\s\S]*?<\/Event>/g)||[]) {
    const system=event.match(/<System>([\s\S]*?)<\/System>/)?.[1];
    if (!system || !/<Provider\b[^>]*\bName=['"]Application Error['"]/.test(system) ||
        !/<EventID(?:\s[^>]*)?>1000<\/EventID>/.test(system)) continue;
    const time=Date.parse(system.match(/SystemTime=['"]([^'"]+)/)?.[1]);
    if (!(time>=start && time<=end)) continue;
    const payload=event.match(/<EventData>([\s\S]*?)<\/EventData>/)?.[1];
    if (!payload) continue;
    const fields=Object.fromEntries([...payload.matchAll(/<Data Name=['"](\w+)['"]>([^<]+)<\/Data>/g)].map(m=>[m[1],m[2]]));
    if (Number(fields.ProcessId)!==pid || !/^(?:0x)?c0000005$/i.test(fields.ExceptionCode) ||
        !executable || fields.AppName?.toLowerCase()!==path.win32.basename(executable).toLowerCase()) continue;
    if (/^[\w.-]{1,96}\.dll$/i.test(fields.ModuleName)) return fields.ModuleName;
  }
  return '';
}
async function lookupModule(pid, started, executable) {
  if (process.platform!=='win32' || !Number.isInteger(pid) || !executable || !process.env.SystemRoot) return '';
  try {
    // Restrict the local Windows log query to recent Application Error events.
    const {stdout}=await promisify(execFile)(path.join(process.env.SystemRoot,'System32','wevtutil.exe'),
      ['qe','Application','/q:*[System[Provider[@Name="Application Error"] and EventID=1000 and TimeCreated[timediff(@SystemTime) <= 30000]]]','/rd:true','/c:10','/f:xml'],
      {windowsHide:true,timeout:1800,maxBuffer:256*1024});
    return eventModule(stdout,pid,started,Date.now(),executable);
  } catch { return ''; }
}
function historyKey(owner,instanceId){
  return 'instance-crashes-'+require('node:crypto').createHash('sha256').update(JSON.stringify([owner,instanceId])).digest('hex');
}
function crashHistory(store,owner,instanceId){
  const records=store.get(historyKey(owner,instanceId),[]);
  if(!Array.isArray(records))return [];
  return records.slice(0,12).filter(row=>Number.isFinite(row?.date)&&typeof row.signature==='string')
    .map(({date,signature})=>({date,signature:signature.slice(0,180)}));
}
async function reportCrash({state,code,logs,store,analyze,send,owner,instanceId}) {
  const crashed=state.process && code!==0 && !state.stopRequested && !state.cancelled;
  try {
    await logs.collect(code,state.stopRequested,state.process?.pid);
  } catch { /* still report process termination */ }
  if(!crashed) return;
  const result={code:code??'UNKNOWN',instanceId};
  try {
    const exit=Number(code)>>>0;
    const mod=exit===0xc0000005?await lookupModule(state.process.pid,logs.started,state.process.spawnfile):'';
    const diagnosis=analyze(exit,exit===0xc0000005?(logs.nativeFrame||'')+(mod?'\nWER_MODULE\n'+mod:''):logs.evidence);
    if(diagnosis.module)diagnosis.source=logs.nativeFrame?.toLowerCase().includes(diagnosis.module.toLowerCase())?'HotSpot':'Windows Application Error';
    result.diagnosis=diagnosis;
    const key=historyKey(owner,instanceId);
    const history=crashHistory(store,owner,instanceId);
    const signature=[result.code,diagnosis.kind,diagnosis.module||diagnosis.signature].join('/');
    const recent=[{date:Date.now(),signature},...history].slice(0,12);
    result.repeated=recent.slice(0,3).filter(e=>e.signature===signature && Date.now()-e.date<86400000).length===3;
    store.set(key,recent);
  } catch { /* optional diagnostics must not obscure the original exit code */ }
  send(result);
}
module.exports={eventModule,reportCrash,crashHistory};
