const packs = require('./pack-updates');

function recoveryKey(key) { return key + '-recovery'; }

function prepareRecovery(store, key, digest) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('unsafe');
  store.set(recoveryKey(key), { digest });
}

function recoverPack(store, key, root, hash) {
  const marker = store.get(recoveryKey(key), null);
  if (marker === null) return false;
  if (!marker || !/^[a-f0-9]{64}$/.test(marker.digest)) throw Error('recovery');
  const pack = store.get(key, null);
  if (!pack) throw Error('recovery');
  packs.recover({ root, hash, committedToken: pack.backup, expectedDigest: marker.digest });
  store.delete(recoveryKey(key));
  return true;
}

module.exports = { prepareRecovery, recoverPack };
