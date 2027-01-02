'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function check(ok, code) {
  if (!ok) throw Error(code);
}
const id = value => typeof value === 'string' && /^[a-zA-Z0-9]{1,64}$/.test(value);
const channels = ['release', 'beta', 'alpha'];
function identity(version) {
  if (!id(version?.project_id) || !id(version.id) || !channels.includes(version.version_type) ||
      !Number.isFinite(Date.parse(version.date_published))) return null;
  return { project: version.project_id, version: version.id, channel: version.version_type,
    published: Date.parse(version.date_published), label: String(version.version_number || version.id).slice(0,120) };
}
function validateFile(url, hashes, size) {
  const u = new URL(url);
  check(u.origin === 'https://cdn.modrinth.com' && u.pathname.startsWith('/data/') && !u.username && !u.password &&
    Number.isSafeInteger(size) && size > 0 && size <= 512 * 1024 ** 2 &&
    /^[0-9a-f]{128}$/i.test(hashes?.sha512), 'unverified');
}
function compatible(state, version) {
  const next = identity(version);
  if (!next || next.project !== state.project || next.version === state.version ||
      next.published <= state.published || channels.indexOf(next.channel) > channels.indexOf(state.channel) ||
      !Array.isArray(version.game_versions) || !Array.isArray(version.loaders) ||
      !version.game_versions.includes(state.game) || !version.loaders?.includes(state.loader) ||
      version.status && version.status !== 'listed') return false;
  return Array.isArray(version.files) && version.files.some(file => {
    try {
      validateFile(file.url, file.hashes, file.size);
      return file.filename.endsWith('.mrpack') &&
        new URL(file.url).pathname.startsWith('/data/' + next.project + '/versions/' + next.version + '/');
    } catch { return false; }
  });
}

class PackCatalog {
  constructor(request) { this.request = request; this.cache = new Map(); this.until = 0; }
  async newer(state, manual = false) {
    if (!state || !id(state.project) || !id(state.version)) return [];
    const key = [state.project,state.game,state.loader].join(':');
    const cached = this.cache.get(key);
    if (this.until > Date.now()) throw Error('limit');
    let entry = cached;
    if (!entry || (!entry.pending && Date.now() - entry.time > (manual ? 30000 : 15 * 60000))) {
      if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value);
      entry = { pending:true, time: Date.now() };
      entry.list = Promise.resolve().then(() => this.request(state)).then(list => {
        check(Array.isArray(list), 'api');
        // The cache is shared by installations on different channels. Retain
        // one spare entry per channel in case the installed ID is excluded.
        const broad = { ...state, version:null, channel:'alpha', published:-Infinity };
        const counts = new Map();
        return list.filter(v=>compatible(broad,v))
          .sort((a,b)=>Date.parse(b.date_published)-Date.parse(a.date_published))
          .filter(v=>{
            const count=counts.get(v.version_type)||0;
            counts.set(v.version_type,count+1);
            return count<26;
          })
          .map(v=>({...identity(v),notes:String(v.changelog||'').slice(0,4000)}));
      }).catch(error => {
        this.cache.delete(key);
        if (error.statusCode === 429) {
          const after = Number(error.retryAfter) * 1000 || Date.parse(error.retryAfter) - Date.now();
          this.until = Date.now() + Math.max(60000, after || 0);
          throw Error('limit');
        }
        throw Error('api');
      }).finally(() => { entry.pending = false; });
      this.cache.set(key, entry);
    }
    return (await entry.list).filter(v=>v.version!==state.version && v.published>state.published &&
      channels.indexOf(v.channel)<=channels.indexOf(state.channel)).slice(0,25).map(v=>({...v}));
  }
}

// Only ever replace files owned by the two pack manifests. Everything else
// (in particular saves, options, servers and locally installed mods) stays put.
function target(root, rel) {
  const parts = rel.split('/');
  check(parts.length > 1 && ['config','mods','resourcepacks','shaderpacks'].includes(parts[0]) &&
    parts.every(s => s && !/[\\:*?"<>|\x00-\x1f]|[. ]$/.test(s) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)), 'unsafe');
  let current = root;
  for (const part of ['', ...parts]) {
    current = path.join(current,part);
    const stat = fs.lstatSync(current,{throwIfNoEntry:false});
    check(!stat?.isSymbolicLink(), 'unsafe');
  }
  return current;
}
function manifest(root, hash) {
  check(!fs.lstatSync(root).isSymbolicLink(), "unsafe");
  const files = Object.create(null), names = new Set();
  function walk(dir, prefix) {
    for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
      const rel = prefix + item.name;
      check(!item.isSymbolicLink() && names.size < 20000, 'unsafe');
      if (item.isDirectory()) walk(path.join(dir,item.name),rel+'/');
      else {
        check(item.isFile() && !names.has(rel.toLowerCase()),'unsafe');
        names.add(rel.toLowerCase());
        files[rel] = hash(target(root,rel));
      }
    }
  }
  walk(root,'');
  return files;
}
const journalName = '.unique-pack-swap.json';
const tokenPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function safeDirectory(dir) {
  const real = fs.realpathSync(dir);
  check(fs.lstatSync(dir).isDirectory() && (process.platform === 'win32'
    ? real.toLowerCase() === dir.toLowerCase() : real === dir), 'unsafe');
}

function recover({root, hash, committedToken, expectedDigest, beforeUnlink}) {
  const journal = path.join(root, journalName);
  try {
    const stat = fs.lstatSync(journal, {throwIfNoEntry:false});
    if (!stat) return false;
    safeDirectory(root);
    check(stat.isFile() && stat.size <= 16 * 1024 ** 2, 'unsafe');
    // Only trust a journal authenticated against separate per-instance state.
    const raw = fs.readFileSync(journal);
    check(crypto.createHash('sha256').update(raw).digest('hex') === expectedDigest,'unsafe');
    const {token, source, changes} = JSON.parse(raw);
    check(typeof token === 'string' && tokenPattern.test(token) &&
      typeof source === 'string' && source === path.basename(source) &&
      Array.isArray(changes) && changes.length <= 40000, 'unsafe');
    const parent = path.dirname(root);
    const stage = path.join(parent, source);
    const backup = path.join(parent, '.backup-' + token);
    check(path.dirname(stage) === parent &&
      new Set([root, stage, backup].map(dir => dir.toLowerCase())).size === 3, 'unsafe');
    safeDirectory(backup);
    const committed = token === committedToken;
    if (!committed) safeDirectory(stage);
    const moves = [];
    const names = new Set();
    const contents = file => {
      const info = fs.lstatSync(file, {throwIfNoEntry:false});
      if (!info) return null;
      check(info.isFile(), 'unsafe');
      return hash(file);
    };
    for (const [rel, before, after] of changes) {
      check(typeof rel === 'string' && !names.has(rel.toLowerCase()) && before !== after &&
        [before, after].every(value => value === null || typeof value === 'string'), 'unsafe');
      names.add(rel.toLowerCase());
      const dest = target(root, rel);
      const old = target(backup, rel);
      const live = contents(dest);
      const backedUp = contents(old);
      if (committed) {
        check(live === after && backedUp === before, 'conflict');
        continue;
      }
      const next = target(stage, rel);
      const staged = contents(next);
      if (backedUp === before && before !== null) {
        check((live === null && staged === after) || (after !== null && live === after && staged === null), 'conflict');
        if (live !== null) moves.push([dest, next]);
        moves.push([old, dest]);
      } else {
        check(backedUp === null, 'conflict');
        if (before === null && live === after && staged === null) moves.push([dest, next]);
        else check(live === before && staged === after, 'conflict');
      }
    }
    for (const [from, to] of moves) {
      check(!fs.lstatSync(to, {throwIfNoEntry:false}), 'conflict');
      fs.renameSync(from, to);
    }
    if (beforeUnlink) beforeUnlink({ committed, token });
    fs.unlinkSync(journal);
    return true;
  } catch {
    throw Error('recovery');
  }
}

function swap({root, stage, before, after, hash, guard, save, prepare, journaled, commit, complete, rollbackComplete, abort}) {
  guard();
  safeDirectory(root);
  safeDirectory(stage);
  check(path.dirname(stage) === path.dirname(root) && stage.toLowerCase() !== root.toLowerCase(), 'unsafe');
  const journal = path.join(root, journalName);
  check(!fs.lstatSync(journal, {throwIfNoEntry:false}), 'recovery');
  const paths = [...new Set([...Object.keys(before),...Object.keys(after)])];
  check(new Set(paths.map(k=>k.toLowerCase())).size === paths.length, 'conflict');
  // Detect replacements or edits while the rest of the pack is being hashed.
  const snapshots = new Map();
  function snapshot(file) {
    const st = fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
    check(st?.isFile(),'conflict');
    return [st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':');
  }
  function verified(file, expected, reason) {
    snapshots.set(file,snapshot(file));
    check(hash(file) === expected,reason);
  }
  const changes = [];
  for (const rel of paths) {
    const dest = target(root,rel);
    // Keep local configuration edits, but do not silently bless a changed JAR.
    if (before[rel] === after[rel]) {
      if (/^mods\/.*\.jar$/i.test(rel)) check(fs.existsSync(dest) && hash(dest)===before[rel], 'conflict');
      continue;
    }
    if (before[rel]) verified(dest,before[rel],'conflict');
    else check(!fs.existsSync(dest),'conflict');
    if (rel.startsWith('mods/')) check(!fs.existsSync(dest+'.disabled'), 'conflict');
    if (after[rel]) verified(target(stage,rel),after[rel],'unverified');
    changes.push(rel);
  }
  const token = crypto.randomUUID();
  const backup = path.join(path.dirname(root),'.backup-'+token);
  fs.mkdirSync(backup);
  const undo = [];
  let journalCreated = false;
  let recoveryDigest;
  let saveStarted = false, committedToken;
  function move(from,to) {
    fs.mkdirSync(path.dirname(to),{recursive:true});
    check(!fs.existsSync(to),'conflict');
    fs.renameSync(from,to);
    undo.push([to,from]);
  }
  try {
    guard();
    if (prepare) {
      const record = JSON.stringify({token, source:path.basename(stage),
        changes:changes.map(rel => [rel, before[rel] ?? null, after[rel] ?? null])});
      check(Buffer.byteLength(record) <= 16 * 1024 ** 2 && changes.length <= 40000, 'unsafe');
      const draft = path.join(backup, 'journal.tmp');
      const fd = fs.openSync(draft, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, record);
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      try {
        const digest = crypto.createHash('sha256').update(record).digest('hex');
        recoveryDigest = digest;
        prepare(digest);
        fs.linkSync(draft, journal);
        journalCreated = true;
        if (journaled) journaled(digest);
      } finally { fs.unlinkSync(draft); }
    }
    for (const rel of changes) {
      const dest = target(root,rel);
      if (rel.startsWith('mods/')) check(!fs.existsSync(dest+'.disabled'), 'conflict');
      if (before[rel]) check(snapshot(dest)===snapshots.get(dest),'conflict');
      if (after[rel]) {
        const next = target(stage,rel);
        check(snapshot(next)===snapshots.get(next),'conflict');
      }
      if (before[rel]) move(dest,target(backup,rel));
      if (after[rel]) move(target(stage,rel),dest);
    }
    saveStarted = true;
    save(token);
    committedToken = token;
    if (commit) commit(recoveryDigest, token);
  } catch (err) {
    // Once metadata persistence starts, keep the journal and marker. The store may
    // have committed despite an I/O error; recovery can decide from its token.
    if (prepare && saveStarted) throw Error('recovery');
    let failed = false;
    for (const [from,to] of undo.reverse()) {
      try { check(!fs.existsSync(to),'conflict'); fs.renameSync(from,to); } catch { failed = true; }
    }
    if (failed) throw Error('recovery');
    if (journalCreated) {
      if (recoveryDigest && abort) {
        try { abort(recoveryDigest); } catch { throw Error('recovery'); }
      }
      try { fs.unlinkSync(journal); } catch { throw Error('recovery'); }
    } else if (recoveryDigest && abort) {
      try { abort(recoveryDigest); } catch { throw Error('recovery'); }
    }
    // Only prune empty directories created under this transaction's backup.
    // Never recurse into a recovery tree or remove unexpected files.
    const dirs = new Set([backup]);
    for (const rel of changes) {
      if (!before[rel]) continue;
      let dir;
      try { dir = path.dirname(target(backup,rel)); }
      catch { continue; }
      while (dir.startsWith(backup + path.sep)) {
        dirs.add(dir);
        dir = path.dirname(dir);
      }
    }
    for (const dir of [...dirs].sort((a,b)=>b.length-a.length)) {
      try {
        if (fs.lstatSync(dir).isDirectory()) fs.rmdirSync(dir);
      } catch { /* Preserve nonempty, linked or locked paths. */ }
    }
    if (recoveryDigest && rollbackComplete) {
      try { rollbackComplete(recoveryDigest); } catch { throw Error('recovery'); }
    }
    throw err;
  }
  if (journalCreated) {
    try { fs.unlinkSync(journal); } catch { throw Error('recovery'); }
  }
  if (prepare && complete) {
    try { complete(recoveryDigest, committedToken); } catch { throw Error('recovery'); }
  }
  return changes.length;
}
module.exports = { identity, validateFile, compatible, PackCatalog, target, manifest, swap, recover };
