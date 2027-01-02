const packs = require('./pack-updates');

function recoveryKey(key) { return key + '-recovery'; }

function prepareRecovery(store, key, digest) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('unsafe');
  store.set(recoveryKey(key), { digest, phase: 'prepared' });
}

function journalLinked(store, key, digest) {
  const current = store.get(recoveryKey(key), null);
  if (!current || current.digest !== digest || current.phase !== 'prepared') throw Error('recovery');
  store.set(recoveryKey(key), { digest, phase: 'journaled' });
}

function abortRecovery(store, key, digest) {
  const current = store.get(recoveryKey(key), null);
  if (current === null) return;
  if (!current || current.digest !== digest || !['prepared', 'journaled'].includes(current.phase)) throw Error('recovery');
  store.delete(recoveryKey(key));
}

function recoverPack(store, key, root, hash, expected = null) {
  const marker = store.get(recoveryKey(key), null);
  if (marker === null) return false;
  if (!marker || !/^[a-f0-9]{64}$/.test(marker.digest) ||
      !['prepared', 'journaled'].includes(marker.phase)) throw Error('recovery');
  const pack = store.get(key, null);
  if (!pack) throw Error('recovery');
  if (expected && (!expected.managed || pack.project !== expected.project ||
      pack.game !== expected.game || pack.loader !== expected.loader)) throw Error('recovery');
  const recovered = packs.recover({ root, hash, committedToken: pack.backup, expectedDigest: marker.digest });
  // A marker without a journal is ambiguous: the process may have stopped before
  // linking, or the journal may have been lost after a rename. Never clear it silently.
  if (!recovered) throw Error('recovery');
  store.delete(recoveryKey(key));
  return recovered;
}

module.exports = { prepareRecovery, journalLinked, abortRecovery, recoverPack };
