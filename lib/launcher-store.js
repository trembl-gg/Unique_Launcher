const { ProfileStore } = require('./launcher-core.node');

// Use JSON at the persistence boundary so null, missing keys and optional fields
// have exactly the same representation as in the original launcher-data.json.
class LauncherStore {
  constructor(file) { this.disk = new ProfileStore(file); }
  get(key, fallback) {
    const raw = this.disk.readKey(key);
    return raw == null ? fallback : JSON.parse(raw);
  }
  set(key, value) {
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError('Profile value must be JSON');
    this.disk.writeKey(key, json);
  }
  delete(key) { this.disk.writeKey(key, null); }
}
module.exports = { LauncherStore };
