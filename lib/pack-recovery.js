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
  const pack = store.get(key, null);
  if (!current || current.digest !== digest || !pack ||
      !['prepared', 'journaled', 'rolledback'].includes(current.phase)) throw Error('recovery');
  store.set(recoveryKey(key), { digest, phase: 'rolledback', packToken: pack.backup ?? null });
}

function commitRecovery(store, key, digest, token) {
  const current = store.get(recoveryKey(key), null);
  if (!current || current.digest !== digest || !['journaled', 'committed'].includes(current.phase) ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(token)) throw Error('recovery');
  if (current.phase === 'committed' && current.token !== token) throw Error('recovery');
  store.set(recoveryKey(key), { digest, phase: 'committed', token });
}

function finishRecovery(store, key, digest, token) {
  const current = store.get(recoveryKey(key), null);
  const pack = store.get(key, null);
  if (!current || current.digest !== digest || !pack) throw Error('recovery');
  if (current.phase === 'committed') {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(current.token) ||
        current.token !== token || pack.backup !== current.token) throw Error('recovery');
  } else if (current.phase === 'rolledback') {
    if (current.packToken !== (pack.backup ?? null) ||
        (current.packToken !== null && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(current.packToken))) throw Error('recovery');
  } else throw Error('recovery');
  store.delete(recoveryKey(key));
}

function recoverPack(store, key, root, hash, expected = null) {
  const marker = store.get(recoveryKey(key), null);
  if (marker === null) return false;
  if (!marker || !/^[a-f0-9]{64}$/.test(marker.digest) ||
      !['prepared', 'journaled', 'committed', 'rolledback'].includes(marker.phase)) throw Error('recovery');
  const pack = store.get(key, null);
  if (!pack) throw Error('recovery');
  if (expected && (!expected.managed || pack.project !== expected.project ||
      pack.game !== expected.game || pack.loader !== expected.loader)) throw Error('recovery');
  if (marker.phase === 'committed' && (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(marker.token) ||
      marker.token !== pack.backup)) throw Error('recovery');
  if (marker.phase === 'rolledback' && marker.packToken !== (pack.backup ?? null)) throw Error('recovery');
  const recovered = packs.recover({ root, hash, committedToken: pack.backup, expectedDigest: marker.digest,
    beforeUnlink: ({committed, token}) => committed
      ? commitRecovery(store, key, marker.digest, token)
      : abortRecovery(store, key, marker.digest) });
  // Only a durable terminal phase proves completion when its journal is absent.
  if (!recovered && marker.phase !== 'committed' && marker.phase !== 'rolledback') throw Error('recovery');
  finishRecovery(store, key, marker.digest,
    marker.phase === 'committed' ? marker.token : pack.backup);
  return recovered;
}

module.exports = { prepareRecovery, journalLinked, abortRecovery, commitRecovery, finishRecovery, recoverPack };
