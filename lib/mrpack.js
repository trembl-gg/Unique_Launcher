'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const AdmZip = require('adm-zip');
const packs = require('./pack-updates');
const MiB = 1024 ** 2;
const limit = 20000;

function requireSafe(ok) {
  if (!ok) throw Error('unsafe');
}

function relative(name) {
  requireSafe(typeof name === 'string' && name.length > 0 && name.length <= 1024);
  const parts = name.split('/');
  requireSafe(parts.length <= 64 && parts.every(s => s && !/[\\:*?"<>|\x00-\x1f]|[. ]$/.test(s) &&
    !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(s)));
  return name;
}

function destination(root, name, managed) {
  relative(name);
  if (managed) return packs.target(root, name);
  const parts = name.split('/');
  requireSafe(!/^(?:saves|logs|versions|libraries|assets|launcher_accounts\.json|launcher_profiles\.json|servers\.dat)$/i.test(parts[0]));
  let file = root;
  for (const segment of ['', ...parts]) {
    file = path.join(file, segment);
    const info = fs.lstatSync(file, {throwIfNoEntry:false});
    requireSafe(!info || (info.isDirectory() && !info.isSymbolicLink()));
  }
  return file;
}

function decode(entry) {
  const h = entry.header;
  const compressed = entry.getCompressedData();
  requireSafe(compressed.length === h.compressedSize);
  const bytes = h.method === 0 ? compressed :
    zlib.inflateRawSync(compressed, {maxOutputLength:Math.max(1,h.size)});
  requireSafe(bytes.length === h.size && zlib.crc32(bytes) === (h.crc >>> 0));
  return bytes;
}

function readPack(file, managed) {
  const info = fs.lstatSync(file);
  requireSafe(info.isFile() && !info.isSymbolicLink() && info.size <= 512 * MiB);
  const zip = new AdmZip(file);
  requireSafe(zip.getEntryCount() <= limit);
  const entries = zip.getEntries();
  requireSafe(entries.length <= limit);
  let total = 0, manifest;
  const overrides = new Map(), names = new Set();
  for (const entry of entries) {
    const h = entry.header;
    const mode = (entry.attr >>> 16) & 0xf000;
    requireSafe(!h.encrypted && [0,8].includes(h.method) && [0,0x4000,0x8000].includes(mode));
    requireSafe(Number.isSafeInteger(h.size) && h.size >= 0 && h.size <= 128 * MiB);
    total += h.size;
    requireSafe(total <= 1024 * MiB);
    const name = relative(entry.isDirectory ? entry.entryName.replace(/\/$/, '') : entry.entryName);
    requireSafe(!names.has(name.toLowerCase()));
    names.add(name.toLowerCase());
    if (entry.isDirectory) continue;
    if (name === 'modrinth.index.json') {
      requireSafe(h.size <= 8 * MiB);
      manifest = entry;
    }
    const match = /^(client-overrides|overrides)\/(.+)$/.exec(name);
    if (!match) continue;
    const key = match[2].toLowerCase(), previous = overrides.get(key);
    requireSafe(!previous || previous.name === match[2]);
    if (!previous || match[1] === 'client-overrides') overrides.set(key, {name:match[2],entry});
  }
  if (!manifest) throw Error('modrinth.index.json not found in .mrpack.');
  const index = JSON.parse(decode(manifest).toString('utf8'));
  requireSafe(index?.formatVersion === 1 && index.game === 'minecraft' &&
    Array.isArray(index.files) && index.files.length <= limit);
  const deps = index.dependencies;
  requireSafe(typeof deps?.minecraft === 'string' && /^[\w.+-]{1,100}$/.test(deps.minecraft));
  relative(deps.minecraft);
  const loaders = ['fabric-loader','quilt-loader','forge','neoforge','neo-forge'].filter(k=>Object.hasOwn(deps,k));
  requireSafe(loaders.length <= 1 && loaders.every(k=>typeof deps[k]==='string' && /^[\w.+-]{1,100}$/.test(deps[k])));
  for (const key of loaders) relative(deps[key]);
  const paths = new Set();
  for (const item of index.files) {
    const key = relative(item?.path).toLowerCase();
    if (item.env !== undefined) {
      requireSafe(item.env && typeof item.env === 'object' && !Array.isArray(item.env));
      for (const side of ['client','server']) {
        if (Object.hasOwn(item.env,side)) requireSafe(['required','optional','unsupported'].includes(item.env[side]));
      }
    }
    if (item.env?.client === 'unsupported') continue;
    requireSafe(!paths.has(key) && !overrides.has(key));
    paths.add(key);
    const url = Array.isArray(item.downloads) && item.downloads[0];
    requireSafe(typeof url === 'string' && Number.isSafeInteger(item.fileSize) && item.fileSize > 0 &&
      item.fileSize <= 512*MiB && typeof item.hashes?.sha512 === 'string' && /^[a-f0-9]{128}$/i.test(item.hashes.sha512));
    const parsed = new URL(url);
    requireSafe(parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port &&
      ['cdn.modrinth.com','github.com','raw.githubusercontent.com','gitlab.com'].includes(parsed.hostname));
    if (managed) packs.validateFile(url,item.hashes,item.fileSize);
    total += item.fileSize;
    requireSafe(total <= 8 * 1024 * MiB);
  }
  for (const key of overrides.keys()) paths.add(key);
  for (const key of paths) {
    const parts = key.split('/');
    while (parts.length > 1) {
      parts.pop();
      requireSafe(!paths.has(parts.join('/')));
    }
  }
  return {index,overrides:[...overrides.values()]};
}

async function installInto({index,overrides}, root, managed, download, verify) {
  const installed = [], extracted = [], skipped = [];
  const target = name => destination(root, name, managed);
  const files = index.files.filter(item=>item.env?.client !== 'unsupported');
  for (const item of [...files,...overrides]) {
    const out = target(item.path || item.name);
    requireSafe(!fs.existsSync(out));
  }
  for (const item of files) {
    const out = target(item.path);
    const result = await download({url:item.downloads[0],filename:path.basename(out),
      size:item.fileSize,hashes:item.hashes},out);
    const stat = fs.lstatSync(out);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== item.fileSize || !verify(out,item.hashes)) throw Error('unverified');
    installed.push(result);
  }
  for (const {name,entry} of overrides) {
    const out = target(name);
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,decode(entry),{flag:'wx'});
    extracted.push(path.basename(out));
  }
  return {index,installed,overrides:extracted,skipped};
}
// Only a new instance may be published. A failed download or corrupt override
// never leaves a partially populated profile at the final path.
async function install(file, root, managed, download, verify) {
  const pack = readPack(file, managed);
  const parent = path.dirname(root);
  const checkDestination = () => {
    for (const dir of [path.dirname(parent),parent]) {
      const st = fs.lstatSync(dir,{throwIfNoEntry:false});
      requireSafe(!st || (st.isDirectory() && !st.isSymbolicLink()));
    }
    requireSafe(!fs.lstatSync(root,{throwIfNoEntry:false}));
  };
  checkDestination();
  fs.mkdirSync(parent,{recursive:true});
  const staging = fs.mkdtempSync(path.join(parent,'.mrpack-'));
  try {
    const result = await installInto(pack, staging, managed, download, verify);
    checkDestination();
    fs.renameSync(staging, root);
    for (const item of result.installed) {
      if (item?.path) item.path = path.join(root,path.relative(staging,item.path));
    }
    return result;
  } catch (error) {
    fs.rmSync(staging,{recursive:true,force:true,maxRetries:2});
    throw error;
  }
}
module.exports = {install,readPack};
