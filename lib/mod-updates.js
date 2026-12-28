'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function hashJar(file) {
  const stat = await fs.promises.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Unsupported mod path');
  const hash = crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function dependencyIndex(installed) {
  const pinned = new Set(), incompatible = new Set(), blockedVersions = new Set();
  for (const version of installed) {
    for (const dep of version?.dependencies || []) {
      if (dep.version_id) pinned.add(dep.version_id);
      if (dep.dependency_type !== 'incompatible') continue;
      if (dep.project_id) incompatible.add(dep.project_id);
      if (dep.version_id) blockedVersions.add(dep.version_id);
    }
  }
  return { pinned, incompatible, blockedVersions };
}

function candidate(old, next, hash, game, loader, installed) {
  if (!old?.files?.some(f => f.hashes?.sha512 === hash) || !next || !old.project_id ||
      old.project_id !== next.project_id || old.id === next.id || next.version_type !== 'release' ||
      (next.status && next.status !== 'listed') || !Array.isArray(next.game_versions) || !Array.isArray(next.loaders) ||
      !next.game_versions.includes(game) || !next.loaders.includes(loader) ||
      !(Date.parse(next.date_published) > Date.parse(old.date_published))) return null;
  // Do not change a pack's dependency graph or invalidate another mod's exact pin.
  const index = Array.isArray(installed) ? dependencyIndex(installed) : installed;
  if (!Array.isArray(next.dependencies) || next.dependencies.some(d => !['optional','embedded'].includes(d.dependency_type)) ||
      index.pinned.has(old.id) || index.incompatible.has(old.project_id) ||
      index.blockedVersions.has(next.id)) return null;
  const file = next.files?.find(f => f.primary && /\.jar$/i.test(f.filename));
  if (!file || !/^[a-f0-9]{128}$/.test(file.hashes?.sha512) || !/^[a-f0-9]{40}$/.test(file.hashes?.sha1) ||
      !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 512 * 1024 * 1024 ||
      !/^[\w-]+$/.test(next.id) || !/^[\w-]+$/.test(next.project_id)) return null;
  const url = new URL(file.url);
  if (url.origin !== 'https://cdn.modrinth.com' || url.username || url.password ||
      !url.pathname.startsWith('/data/' + next.project_id + '/versions/' + next.id + '/') ||
      file.hashes.sha512 === hash) return null;
  return { file, version: next.version_number, previous: old.version_number, project: old.project_id, id: next.id };
}

async function commitUpdate(plan, download, check, rename = fs.renameSync) {
  const { target, hash, file } = plan;
  const dir = path.dirname(target);
  const work = fs.mkdtempSync(path.join(dir, '.unique-update-'));
  const temp = path.join(work, 'download');
  const backup = path.join(work, 'previous.bak');
  try {
    await download(file, temp);
    if ((await hashJar(temp)) !== file.hashes.sha512 || fs.statSync(temp).size !== file.size) throw Error('SHA-512 mismatch');
    const sha1 = crypto.createHash('sha1');
    for await (const chunk of fs.createReadStream(temp)) sha1.update(chunk);
    if (sha1.digest('hex') !== file.hashes.sha1) throw Error('SHA-1 mismatch');
    if ((await hashJar(target)) !== hash) throw Error('Mod changed during download');
    check();
    // Make an independent backup first. A failed same-volume rename leaves the original intact.
    fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL);
    if ((await hashJar(backup)) !== hash) throw Error('Backup mismatch');
    check();
    rename(temp, target);
    try {
      if ((await hashJar(target)) !== file.hashes.sha512) throw Error('Installed mod failed verification');
    } catch (error) {
      fs.renameSync(backup, target);
      throw error;
    }
  } finally {
    fs.rmSync(temp, {force:true});
    if (!fs.existsSync(backup)) fs.rmdirSync(work);
  }
}

class ModUpdates {
  constructor(post, download) {
    this.post = post;
    this.download = download;
    this.cache = new Map();
    this.retry = 0;
  }
  async scan(dir, instance, loader, force = false) {
    if (!loader || instance.source !== 'custom' || instance.engine === 'horizon' || !fs.existsSync(dir)) return {updates:[], skipped:true};
    if (fs.lstatSync(dir).isSymbolicLink()) throw Error('Linked mods folder');
    const game = instance.minecraftVersion;
    const cached = this.cache.get(dir);
    if (!force && cached && cached.game === game && cached.loader === loader && cached.until > Date.now()) return cached.public;
    if (Date.now() < this.retry) throw Error('Modrinth 429');
    const files = [];
    for (const entry of await fs.promises.readdir(dir, {withFileTypes:true})) {
      if (!entry.isFile() || !/\.jar(?:\.disabled)?$/i.test(entry.name)) continue;
      const target = path.join(dir, entry.name);
      files.push({target, fileName:entry.name, hash:await hashJar(target)});
    }
    const current = {}, latest = {};
    for (let i=0; i<files.length; i+=100) {
      const body = { hashes:files.slice(i,i+100).map(f => f.hash), algorithm:'sha512' };
      try {
        Object.assign(current, await this.post('/version_files', body));
        Object.assign(latest, await this.post('/version_files/update', {...body, loaders:[loader], game_versions:[game], version_types:['release']}));
      } catch (error) {
        if (error.statusCode === 429) this.retry = Date.now() + Math.max(1, Number(error.retryAfter) || 60) * 1000;
        throw error;
      }
    }
    const plans = new Map(), unknown = [], updates = [];
    const counts = new Map();
    for (const file of files) {
      const project = current[file.hash]?.project_id;
      if (project) counts.set(project, (counts.get(project) || 0) + 1);
    }
    const dependencies = dependencyIndex(Object.values(current));
    for (const entry of files) {
      const old = current[entry.hash];
      if (!old) { unknown.push(entry.fileName); continue; }
      if (counts.get(old.project_id) !== 1) continue;
      const proposal = candidate(old, latest[entry.hash], entry.hash, game, loader, dependencies);
      if (!proposal || fs.existsSync(entry.target + '.pin')) continue;
      const key = crypto.randomUUID();
      plans.set(key, {...proposal, ...entry});
      updates.push({key, fileName:entry.fileName, version:proposal.version, previous:proposal.previous});
    }
    const result = {updates, unknown};
    if (this.cache.size >= 24) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(dir, {plans, game, loader, public:result, until:Date.now()+900000});
    return result;
  }
  async apply(dir, instance, keys, check) {
    const saved = this.cache.get(dir);
    if (!saved || saved.until < Date.now() || saved.game !== instance.minecraftVersion ||
        saved.loader !== instance.loader || instance.source !== 'custom') throw Error('Check updates again');
    const selected = [...new Set(keys)].map(key => saved.plans.get(key));
    if (!selected.length || selected.some(p => !p)) throw Error('Invalid update selection');
    this.cache.delete(dir);
    const results = [];
    for (const plan of selected) {
      try {
        const guard = () => {
          check();
          if (fs.lstatSync(dir).isSymbolicLink() || fs.existsSync(plan.target + '.pin')) throw Error('Mod is pinned or linked');
        };
        guard();
        await commitUpdate(plan, this.download, guard);
        results.push({name:plan.fileName, success:true});
      } catch (error) { results.push({name:plan.fileName, success:false, error:error.message}); }
    }
    return results;
  }
}

module.exports = { ModUpdates, commitUpdate, candidate };
