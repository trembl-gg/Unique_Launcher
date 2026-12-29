'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {inspect,architectures,scan}=require('../lib/macos-java');
const fat=Buffer.alloc(48);
fat.writeUInt32BE(0xcafebabe); fat.writeUInt32BE(2,4);
fat.writeUInt32BE(0x01000007,8); fat.writeUInt32BE(0x0100000c,28);
assert.deepEqual(architectures(fat),['x64','arm64']);
assert.deepEqual(architectures(fat.subarray(0,30)),[]);
assert.equal(inspect('/usr/bin/java'),null);
assert.equal(inspect('./bin/java'),null);
if(process.platform==='darwin'){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'guest JDK '));
  const exe=path.join(temp,'bin/java');
  const lib=path.join(temp,'lib/server/libjvm.dylib');
  fs.mkdirSync(path.dirname(exe)); fs.mkdirSync(path.dirname(lib),{recursive:true});
  fs.writeFileSync(exe,fat,{mode:0o700});
  fs.writeFileSync(path.join(temp,'release'),'JAVA_VERSION="21.0.6"\nOS_NAME="Darwin"\nOS_ARCH="aarch64"\n');
  fs.writeFileSync(lib,fat);
  assert.equal(inspect(exe,'x64').native,false);
  assert.equal(inspect(exe,'arm64').native,true);
  fs.unlinkSync(lib); fs.symlinkSync('/usr/bin/true',lib);
  assert.equal(inspect(exe),null);
  const runtime=scan().recommendedJava;
  assert.equal(runtime?.major,21);
  assert.equal(runtime.arch,process.arch);
  assert.equal(runtime.path,fs.realpathSync(path.join(process.env.JAVA_HOME,'bin/java')));
  const source=path.join(temp,'Probe.java');
  fs.writeFileSync(source,'class Probe {public static void main(String[] args) {System.out.println(Runtime.version().feature()+" "+System.getProperty("os.arch"));}}');
  const result=require('node:child_process').execFileSync(runtime.path,[source],{
    encoding:'utf8',timeout:20000,cwd:temp,env:{HOME:temp,PATH:'/usr/bin:/bin'}
  });
  assert.match(result.trim(),process.arch==='arm64'?/^21 (aarch64|arm64)$/:/^21 (x86_64|amd64)$/);
  console.log('PASS native Java fixture',result.trim());
}
console.log('PASS Mach-O slices and Java path validation');
