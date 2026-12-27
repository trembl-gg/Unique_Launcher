'use strict';

// Local, offline advisories. An absent entry is not a security verdict.
// Sources and the scope of each fix are listed in docs/version-advice.md.
function versionAdvice(version, language, snapshot = false) {
  const messages=typeof window==='undefined'?require('./messages').launcherMessages:window.launcherMessages;
  const result=(level,key)=>({level,message:'Minecraft '+version+' · '+messages.message(language,'advice-'+key)});
  if(/^1\.16(?:\.[1-5])?$/.test(version))return result('security','1.16');
  if(/^1\.17(?:\.1)?$/.test(version)||version==='1.18')return result('security','1.17');
  if(['1.19.1','1.20.3','1.20.5'].includes(version))return result('warning',version);
  if(version==='1.21')return result('server',version);
  if(snapshot||/(?:snapshot|^\d{2}w\d{2}[a-z]|-(?:pre|rc)-?\d)/i.test(version))return result('preview','snapshot');
  return result('neutral','neutral');
}
if (typeof module !== 'undefined') module.exports = versionAdvice;
