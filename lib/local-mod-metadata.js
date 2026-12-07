const { modMetadata } = require('./launcher-core.node');

/** Reads declared mod labels/icons locally. Never sends file identifiers online. */
class LocalModMetadata {
  constructor() { this.cache = new Map(); this.bytes = 0; }
  read(file, stat) {
    const key = `${file}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    if (this.cache.has(key)) return this.cache.get(key).value;
    const result = modMetadata(file);
    const bytes = Buffer.byteLength(JSON.stringify(result)) * 2;
    while (this.cache.size && (this.cache.size >= 64 || this.bytes + bytes > 2 * 1024 * 1024)) {
      const oldest = this.cache.keys().next().value;
      this.bytes -= this.cache.get(oldest).bytes;
      this.cache.delete(oldest);
    }
    if (bytes <= 2 * 1024 * 1024) { this.cache.set(key, { value: result, bytes }); this.bytes += bytes; }
    return result;
  }
}
module.exports = { LocalModMetadata };
