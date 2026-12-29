'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Inspect installed JDKs without invoking arbitrary PATH entries, Apple's
// installation stub or code supplied in a renderer request.
function architectures(header) {
  const cpu = id => ({ 0x01000007:'x64', 0x0100000c:'arm64' })[id];
  if (header.length < 8) return [];
  if (header.readUInt32LE() === 0xfeedfacf) return [cpu(header.readUInt32LE(4))].filter(Boolean);
  const size = ({ 0xcafebabe:20, 0xcafebabf:32 })[header.readUInt32BE()];
  const count = header.readUInt32BE(4);
  if (!size || count > 32 || header.length < 8+size*count) return [];
  return Array.from({length:count},(_,i)=>cpu(header.readUInt32BE(8+size*i))).filter(Boolean);
}

function readPart(home, name, limit, whole=false) {
  const file = fs.realpathSync(path.join(home,name));
  if (!file.startsWith(home+path.sep)) throw Error('Outside Java home');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const stat=fs.fstatSync(fd);
    if (!stat.isFile() || (whole && stat.size>limit)) throw Error('Invalid Java file');
    const bytes=Buffer.alloc(limit);
    return bytes.subarray(0,fs.readSync(fd,bytes,0,limit,0));
  } finally {fs.closeSync(fd);}
}

function inspect(candidate, arch=process.arch) {
  try {
    if (!path.isAbsolute(candidate) || candidate==='/usr/bin/java') return null;
    const exe=fs.realpathSync(candidate);
    if (!exe.endsWith('/bin/java')) return null;
    const home=path.dirname(path.dirname(exe));
    if (home==='/' || home==='/usr') return null;
    fs.accessSync(exe,fs.constants.X_OK);
    const release=readPart(home,'release',65536,true).toString();
    const major=Number(/^JAVA_VERSION="(\d+)(?:[.+-]|")/m.exec(release)?.[1]);
    const machine=/^OS_ARCH="([^"]+)"/m.exec(release)?.[1];
    const runtime=({x86_64:'x64',amd64:'x64',aarch64:'arm64',arm64:'arm64'})[machine];
    if (!runtime || !Number.isInteger(major) || major<9 || !/^OS_NAME="(?:Darwin|Mac OS X|macOS)"/mi.test(release)) return null;
    for (const file of ['bin/java','lib/server/libjvm.dylib']) {
      if (!architectures(readPart(home,file,1032)).includes(runtime)) return null;
    }
    return {path:exe,major,arch:runtime,native:runtime===arch};
  } catch {return null;}
}

function scan() {
  const core=require('./launcher-core.node');
  const homes=[path.join(require('node:os').homedir(),'Library/Java/JavaVirtualMachines')];
  const candidates=new Map();
  const paths=[];
  if (process.env.JAVA_HOME && path.isAbsolute(process.env.JAVA_HOME)) {
    paths.push(path.join(process.env.JAVA_HOME,'bin/java'));
  }
  for(const dir of homes) {
    try {for(const name of fs.readdirSync(dir).sort()) paths.push(path.join(dir,name,'Contents/Home/bin/java'));} catch {}
  }
  for(const file of core.javaCandidates('')) {
    if (/^\/Library\/Java\/JavaVirtualMachines\/[^/]+\/Contents\/Home\/bin\/java$/.test(file) || /^\/(opt\/homebrew|usr\/local)\/opt\/openjdk(@\d+)?\/bin\/java$/.test(file)) paths.push(file);
  }
  for(const file of new Set(paths)) {
    const candidate=inspect(file);
    if (candidate) candidates.set(candidate.path,candidate);
  }
  const list=[...candidates.values()];
  return {success:true,candidates:list,recommendedJava:list.find(c=>c.native && c.major>=17)||null};
}
module.exports={scan,inspect,architectures};
