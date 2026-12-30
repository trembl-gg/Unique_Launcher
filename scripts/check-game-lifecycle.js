const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GameLogs } = require('../lib/game-logs');
const { BackendEvents } = require('../lib/backend-events');
const { LaunchSession } = require('../lib/launch-session');
const { EventEmitter } = require('node:events');

async function test() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'unique-lifecycle-'));
  try {
    const blocked = path.join(temp, 'not-a-folder');
    fs.writeFileSync(blocked, '');
    assert.equal(GameLogs.chooseDirectory(temp, temp, temp), path.join(temp, 'logs'));
    assert.equal(GameLogs.chooseDirectory(blocked, temp, temp), path.join(temp, 'launcher-logs'));
    assert.equal(GameLogs.chooseDirectory(blocked, blocked, temp), path.join(temp, 'logs'));
    const gameRoot = path.join(temp, 'instance');
    fs.mkdirSync(path.join(gameRoot, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(gameRoot, 'crash-reports'));
    fs.writeFileSync(path.join(gameRoot, 'crash-reports', 'crash-old.txt'), 'DO NOT COLLECT');
    fs.utimesSync(path.join(gameRoot, 'crash-reports', 'crash-old.txt'), new Date(0), new Date(0));
    const events = [];
    const logs = new GameLogs({ root: gameRoot, directory: path.join(temp, 'output'), secrets: ['session-secret'], emit: (channel, data) => events.push(data) });
    const engine = new EventEmitter();
    const external = () => {};
    engine.on('debug', external);
    for (let i = 0; i < 100; i++) {
      const detach = logs.listenToLauncher(engine);
      if (!i) engine.emit('debug', '{"refresh_token":"hidden-value","password":"hidden phrase"} Authorization: Bearer hidden-key -Dproject.auth.hwid=hidden-id');
      detach();
      assert.deepEqual(engine.eventNames(), ['debug']);
      assert.deepEqual(engine.listeners('debug'), [external]);
    }
    assert.doesNotMatch(events[0], /hidden/);
    assert.match(events[0], /REDACTED/);
    const headers=logs.write('stderr', 'X-Api-Key: hidden-key\n{"clientSecret":"hidden-secret"}\nSet-Cookie: sid=hidden-cookie; Path=/\nCookie: a=hidden-a; b=hidden-b\njava.lang.Error');
    assert.doesNotMatch(headers,/hidden/);
    assert.match(headers,/java\.lang\.Error/);
    logs.write('stderr', 'session-secret --accessToken minecraft-secret -Dproject.auth.token=private');
    fs.writeFileSync(path.join(gameRoot, 'logs', 'latest.log'), 'new log');
    fs.writeFileSync(path.join(gameRoot, 'crash-reports', 'crash-new.txt'), 'Exception: test crash');
    fs.writeFileSync(path.join(gameRoot, 'hs_err_pid123.log'), 'JVM fatal error');
    await logs.collect(1,false,123);
    const text = fs.readFileSync(logs.file, 'utf8');
    assert.match(text, /test crash/); assert.match(text, /JVM fatal error/);
    assert.doesNotMatch(text, /session-secret|minecraft-secret|=private|hidden|DO NOT COLLECT/);
    assert(events.some(text => text.includes('test crash')));
    const cleanEvents = [];
    const stopped = new GameLogs({ root: gameRoot, directory: path.join(temp, 'output2'), emit: (_, value) => cleanEvents.push(value) });
    await stopped.collect(1, true);
    assert(!cleanEvents.some(text => text.includes('test crash')), 'requested close is not a crash alert');

    const stages=new Set();
    for (const language of ['ru','en','es','de','fr','nl','kk','uk']) {
      const visible = [];
      const log = new GameLogs({ root: gameRoot, directory: path.join(temp, language), language, emit: (_, value) => visible.push(value) });
      log.lifecycle({ event: 'stage', stage: 'java-and-auth' });
      log.lifecycle({ event: 'finished', method: 'launch-error', code: 1, errorCode: 'JAVA_REQUIRED', reason: 'Java 25 required', stack: 'PRIVATE STACK session-secret' });
      stages.add(visible[0].message);
      assert.doesNotMatch(visible[0].message,/java-and-auth|undefined/);
      assert.equal(visible[0].level, 'debug'); assert.equal(visible[1].level, 'error');
      assert.match(visible[1].message, /Java 25 required/);
      assert.doesNotMatch(JSON.stringify(visible), /PRIVATE STACK|\[lifecycle\]|"event":/);
      assert.match(fs.readFileSync(log.file, 'utf8'), /PRIVATE STACK/);
      log.lifecycle({ event: 'finished', method: 'process-exit', code: 0 });
      assert.equal(visible.at(-1).level, 'info');
      log.lifecycle({ event: 'finished', method: 'cancel-preparation', errorCode: 'LAUNCH_CANCELLED', code: 0 });
      assert.equal(visible.at(-1).level, 'warn');
      log.lifecycle({event:'stop-accepted',method:'WM_CLOSE'});
      assert.doesNotMatch(visible.at(-1).message,/WM_CLOSE|undefined/);
      log.lifecycle({ event: 'finished', method: 'launch-error', reason: 'spawn failed', code: 1 });
      assert.match(visible.at(-1).message, /spawn failed/, 'errors without a code preserve their reason');
    }

    assert.equal(stages.size,8,'launch stage should use all eight languages');
    const bus = new BackendEvents();
    bus.emit('launch-started', { pid: 123 }); bus.emit('launch-log', 'hello');
    let output = '';
    const client = { write: data => { output += data; return true; } };
    bus.connect(client, 1);
    assert(!output.includes('launch-started')); assert(output.includes('hello'));
    bus.disconnect(client); bus.emit('launch-closed', 0);
    output = ''; bus.connect(client, 2); assert(output.includes('launch-closed'));
    for (let i = 0; i < 300; i++) bus.emit('launch-log', 'x'.repeat(5000));
    assert(bus.bytes <= 512 * 1024); assert(bus.history.length <= 250);

    let closed = 0;
    const session = new LaunchSession({ onFinish: () => closed++ });
    const process = new EventEmitter(); process.exitCode = null;
    session.attach(process);
    assert.throws(() => session.attach(new EventEmitter()));
    process.emit('error', new Error('spawn failed')); process.emit('close', 1);
    assert.equal(closed, 1);
    console.log('PASS: persisted stderr, crash/JVM reports, redaction, stale-report exclusion, event replay and process completion');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
