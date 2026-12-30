'use strict';
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const failure = () => new Error('Unlock the desktop Secret Service keyring and retry. No plaintext credentials were saved.');

function secret(action, id, input) {
  const args = action === 'store' ? ['store', '--label=UNIQUE Launcher'] : ['lookup'];
  const result = spawnSync('/usr/bin/secret-tool', [...args, 'application', 'unique-launcher', 'key-id', id],
    { input, encoding: 'utf8', timeout: 15000, stdio: ['pipe', 'pipe', 'ignore'] });
  if (result.status !== 0) throw failure();
  return result.stdout.trim();
}

// A missing key is never replaced. New installations use independent IDs,
// including concurrent first runs. Keys never enter argv or the environment.
function createVault(service = secret) {
  const keys = new Map();
  let current;
  function lookup(id) {
    if (!keys.has(id)) {
      const key = service('lookup', id);
      if (!/^[a-f0-9]{64}$/.test(key)) throw failure();
      if (keys.size >= 16) keys.clear();
      keys.set(id, Buffer.from(key, 'hex'));
    }
    return keys.get(id);
  }
  return function vault(text, seal, context = 'spotify') {
    if (seal) {
      if (!current) {
        const id = crypto.randomUUID();
        const key = crypto.randomBytes(32).toString('hex');
        service('store', id, key);
        if (lookup(id).toString('hex') !== key) throw failure();
        current = id;
      }
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', lookup(current), iv);
      cipher.setAAD(Buffer.from(context));
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return ['v1', current, iv.toString('base64'), body.toString('base64'), cipher.getAuthTag().toString('base64')].join(':');
    }
    const [version,id,iv,body,tag,extra] = String(text).split(':');
    if (version !== 'v1' || !/^[0-9a-f-]{36}$/.test(id) || !tag || extra !== undefined) throw failure();
    const decipher = crypto.createDecipheriv('aes-256-gcm', lookup(id), Buffer.from(iv,'base64'), {authTagLength:16});
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag,'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(body,'base64')), decipher.final()]);
    current ||= id;
    return plain.toString('utf8');
  };
}
module.exports = { createVault };
