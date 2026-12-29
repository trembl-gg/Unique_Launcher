const core = require('./launcher-core.node');
const { ProfileStore } = core;
const vault = process.platform === 'linux' ? require('./linux-vault').createVault() : null;
if (vault) core.spotifyVault = vault;
// The macOS preview never persists credentials. Each restart gives restored
// guest identities new local-only session handles. Keep non-guest records out.
const preview = process.platform === 'darwin';
const handles = new Map();
function guest(value, writing) {
  if (!value?.guest || !/^[a-zA-Z0-9_]{3,16}$/.test(value.nickname)) throw Error('Guest profiles only');
  const {nickname,createdAt} = value;
  const record = {nickname,createdAt,guest:true};
  if (writing) {
    if (!/^guest-[0-9a-f]{48}$/.test(value.sessionToken)) throw Error('Invalid guest session');
    handles.set(nickname,value.sessionToken);
  } else {
    if (!handles.has(nickname)) handles.set(nickname,'guest-'+require('node:crypto').randomBytes(24).toString('hex'));
    record.sessionToken=handles.get(nickname);
  }
  return record;
}
const sensitive = new Set(['lastSession','savedAccounts','users','profiles']);

// Use JSON at the persistence boundary so null, missing keys and optional fields
// have exactly the same representation as in the original launcher-data.json.
class LauncherStore {
  constructor(file) { this.disk = new ProfileStore(file); }
  get(key, fallback) {
    const [top,...path] = key.split('.');
    if (vault && sensitive.has(top)) {
      const sealed = this.disk.readKey(top);
      if (sealed == null) return fallback;
      let value = JSON.parse(vault(JSON.parse(sealed),false,top));
      for (const field of path) {
        if (value == null || !Object.hasOwn(value,field)) return fallback;
        value = value[field];
      }
      return value;
    }
    if (preview && (top==='lastSession' || top==='savedAccounts')) {
      const raw = this.disk.readKey(top);
      if (raw == null) return fallback;
      const value = JSON.parse(raw);
      const restored = Array.isArray(value) ? value.map(item=>guest(item,false)) : guest(value,false);
      return path.reduce((acc,k)=>acc && Object.hasOwn(acc,k) ? acc[k] : fallback,restored);
    }
    const raw = this.disk.readKey(key);
    return raw == null ? fallback : JSON.parse(raw);
  }
  set(key, value) {
    if (preview && sensitive.has(key)) {
      if (key==='savedAccounts') value=value.map(item=>guest(item,true));
      else if (key==='lastSession') value=guest(value,true);
      else throw Error('Credential storage unavailable in guest preview');
    }
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError('Profile value must be JSON');
    this.disk.writeKey(key, vault && sensitive.has(key) ? JSON.stringify(vault(json,true,key)) : json);
  }
  delete(key) { this.disk.writeKey(key, null); }
}
module.exports = { LauncherStore };
