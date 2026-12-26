const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync('renderer/renderer.js', 'utf8');
const code = source.slice(source.indexOf('function spotifyPosition'), source.indexOf('function setSpotifyPlayback'));
const context = {
  performance: { now: () => 100 }, launcherHidden: () => false, launcherScreen: { dataset: { activeSection: 'profile' } },
  spotifyCurrentTime: null, spotifyDuration: null, spotifyProgress: null, spotifyProgressBar: { style: {} },
  spotifyProgressTimer: null, spotifyRefreshTimer: 1, launchActive: false, currentProfile: { spotifyConnected: true },
  clearTimeout() {}, setTimeout: (_, delay) => delay, document: { body: { classList: { contains: () => false } } },
  matchMedia: () => ({ matches: false })
};
require('node:vm').runInNewContext(code, context);
const { spotifyPosition: position, spotifySample: sample, renderSpotifyProgress: render } = context;
const track = { url: 'one', progressMs: 200, durationMs: 10000, playing: true };
const first = sample(null, track, 0);
assert.equal(position(first, 2500), 2700);
assert.equal(position(first, 50000), 10000);
const synced = sample(first, { ...track, progressMs: 2400 }, 2500);
assert.equal(position(synced, 2500), 2700);
assert.equal(position(synced, 4000), 3900);
assert.equal(position(sample(first, track, 6000), 6000), 200);
assert.equal(position(sample(first, { ...track, url: 'two' }, 200), 200), 200);
const paused = sample(first, { ...track, playing: false }, 500);
assert.equal(position(paused, 9000), 200);
assert.equal(position(sample(paused, track, 9000), 9500), 700);
assert.equal(sample(first, null, 0), null);
assert.equal(sample(first, { durationMs: -1 }, 0), null);
for (const durationMs of [500, 180000, 7200000]) {
  const data = sample(null, { ...track, durationMs }, 0);
  assert.equal(position(data, durationMs * 3), durationMs);
}
context.spotifyPlayback = first;
render();
assert.equal(context.spotifyProgressTimer, 33);
assert.equal(context.spotifyProgressBar.style.transform, 'scaleX(0.03)');
context.matchMedia = () => ({ matches: true });
render();
assert.equal(context.spotifyProgressTimer, 1000);
for (const patch of [{ launcherHidden: () => true }, { launchActive: true }, { spotifyPlayback: paused },
  { spotifyPlayback: null }, { spotifyRefreshTimer: null }, { currentProfile: null }]) {
  const original = { ...context };
  Object.assign(context, patch);
  render();
  assert.equal(context.spotifyProgressTimer, null);
  Object.assign(context, original);
}
console.log('PASS Spotify progress, delayed samples, seek, pause, resume, track change and lifecycle');
