'use strict';
const {isIPv4}=require('node:net');
function client(item) {
  const version=/^1\.(1[6-9]|2[01])(?:\.\d+)?$/.exec(item.minecraftVersion);
  if(item.engine==='horizon'||!version)throw Error('Unsupported Quick Play client');
  return +version[1]>=20?'multiplayer':'legacy';
}
function normalize(item,input) {
  client(item);
  const host=String(input.host||'').trim().toLowerCase(), name=String(input.name||'').trim();
  if(!name||name.length>64||/[\x00-\x1f\x7f<>]/.test(name)||host.length>253||
    (!isIPv4(host)&&(!/[a-z]/.test(host)||!host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))))||
    !/^\d{1,5}$/.test(input.port)||+input.port<1||+input.port>65535)throw Error('Invalid server');
  return {name,host,port:+input.port};
}
function quick(item,saved,request,args) {
  if (!saved||item.id!==request.id||saved.host!==request.host||saved.port!==request.port||
      args.some(s=>/^--(?:server|port|quickplay)/i.test(s))) throw Error('Check the selected profile and server arguments');
  const {host,port}=normalize(item,saved);
  return {type:client(item),identifier:host+':'+port};
}
module.exports={client,normalize,quick};
