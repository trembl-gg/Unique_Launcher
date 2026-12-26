const fs = require('node:fs');
const path = require('node:path');
const { copyVerified } = require('./launcher-core.node');

// Changes are applied only on backend startup, before downloads or Java start.
// Never delete the old game directory, including after a successful copy.
class GameStorage {
  constructor({ store, launcherRoot, legacyRoot, onMigration = () => {} }) {
    Object.assign(this, { store, legacyRoot });
    this.defaultRoot = path.join(launcherRoot, 'game-data');
    const configured = store.get('gameStorageRoot', '');
    this.root = configured || this.defaultRoot;
    this.error = '';
    let pending = store.get('gameStoragePending', '');
    // An explicit choice wins. A legacy profile gets a verified copy on its first upgrade.
    if (!configured && fs.existsSync(legacyRoot)) {
      try {
        if (fs.readdirSync(legacyRoot).length) {
          this.root = legacyRoot;
          pending ||= this.defaultRoot;
        }
      } catch (error) {
        this.root = legacyRoot;
        this.error = error.message;
      }
    }
    if (pending) {
      onMigration(true);
      try {
        this.validate(pending);
        if (fs.existsSync(this.root)) copyVerified(this.root, pending);
        else fs.mkdirSync(pending, { recursive: true });
        store.set('gameStorageRoot', pending);
        this.root = pending;
        store.delete('gameStoragePending');
      } catch (error) {
        this.error = error.message;
        if (!configured && this.root === legacyRoot) store.set('gameStorageRoot', legacyRoot);
        // Failed copies remain available for inspection; no automatic retry/overwrite.
        store.delete('gameStoragePending');
      } finally {
        onMigration(false);
      }
    }
  }

  info() {
    return { root: this.root, defaultRoot: this.defaultRoot, pending: this.store.get('gameStoragePending', ''), error: this.error };
  }

  validate(target) {
    if (!path.isAbsolute(target)) throw new Error('Choose an absolute folder path.');
    const source = path.resolve(this.root).toLowerCase();
    const destination = path.resolve(target).toLowerCase();
    if (destination === path.parse(destination).root || destination === source || destination.startsWith(source + path.sep) || source.startsWith(destination + path.sep)) {
      throw new Error('The new folder must be separate from the current game folder.');
    }
    for (let current = path.resolve(target); ; current = path.dirname(current)) {
      if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('Linked folders are not supported.');
      if (current === path.dirname(current)) break;
    }
    if (fs.existsSync(target) && (!fs.statSync(target).isDirectory() || fs.readdirSync(target).length)) {
      throw new Error('Choose an empty folder. Existing files will not be overwritten.');
    }
  }

  async preview(target) {
    this.validate(target);
    let ancestor = path.resolve(target);
    while (!fs.existsSync(ancestor)) {
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw Error('Destination drive not found');
      ancestor = parent;
    }
    const {bavail, bsize} = await fs.promises.statfs(ancestor);
    let bytes = 0;
    const count = async folder => {
      for (const entry of await fs.promises.readdir(folder, {withFileTypes:true})) {
        if (entry.isSymbolicLink()) throw Error('Linked folders are not supported.');
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) await count(file);
        else if (entry.isFile()) bytes += (await fs.promises.stat(file)).size;
      }
    };
    if (fs.existsSync(this.root)) await count(this.root);
    if (bytes > bavail * bsize) throw Error('Недостаточно места для копирования.');
    return { bytes, free: bavail * bsize };
  }

  schedule(target) {
    this.validate(target);
    target = path.resolve(target);
    fs.mkdirSync(target, { recursive: true });
    fs.accessSync(target, fs.constants.W_OK);
    this.store.set('gameStoragePending', target);
    return this.info();
  }

}
module.exports = { GameStorage };
