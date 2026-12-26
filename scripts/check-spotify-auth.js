const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { exportSpotifyConfig } = require('./export-spotify-config');

async function check() {
  const source = fs.readFileSync('main.js', 'utf8');
  const portProbe = http.createServer();
  await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
  const redirect = `http://127.0.0.1:${portProbe.address().port}/spotify/callback`;
  await new Promise(resolve => portProbe.close(resolve));
  const profiles = {};
  const tokens = [];
  const defaultId = 'a'.repeat(32);
  const customId = 'd'.repeat(32);
  let pendingUser;
  let holdUser = false;
  let tokenReply = () => ({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600 });
  const context = vm.createContext({
    http, crypto, URL, URLSearchParams, Buffer, setTimeout, clearTimeout, Date,
    sendAuthCallback: require('../lib/auth-callback').sendAuthCallback,
    getSettings: () => ({ language: 'ru' }),
    spotifyAuthFlow: null, SPOTIFY_REDIRECT_URI: redirect, SPOTIFY_SCOPES: ['user-read-currently-playing'],
    SPOTIFY_CLIENT_SECRET: 'legacy-test-secret',
    getDefaultSpotifyClientId: async () => defaultId,
    getProfiles: () => profiles, getUserProfile: name => structuredClone(profiles[name] || {}),
    saveProfiles: next => Object.assign(profiles, next), syncRemoteProfile() {},
    writeMinecraftMusicStatus() {},
    requestJson: async (method, url, options) => {
      if (url === 'https://accounts.spotify.com/api/token') {
        assert.equal(method, 'POST');
        const params = new URLSearchParams(options.body);
        tokens.push({ params, headers: options.headers });
        return tokenReply();
      }
      assert.equal(url, 'https://api.spotify.com/v1/me');
      return holdUser ? new Promise(resolve => { pendingUser = resolve; }) : { display_name: 'Test listener' };
    }
  });
  vm.runInContext(source.slice(source.indexOf('function sanitizeProfile('), source.indexOf('function normalizeSocialUrl(')) +
    source.slice(source.indexOf('function base64Url('), source.indexOf('function formatSpotifyNowPlaying(')) +
    source.slice(source.indexOf('function finishSpotifyAuth('), source.indexOf('async function getServerTps(')), context);
  const callback = async (flow, query = {}) => {
    const url = new URL(redirect);
    url.searchParams.set('state', new URL(flow.authorizationUrl).searchParams.get('state'));
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await fetch(url);
    await response.text();
    return response.status;
  };
  try {
    const flow = await context.connectSpotify('Player');
    assert.equal(flow.success, true);
    assert.equal(new URL(flow.authorizationUrl).searchParams.get('scope'), 'user-read-currently-playing');
    assert.equal(new URL(flow.authorizationUrl).searchParams.get('redirect_uri'), redirect);
    assert.equal(new URL(flow.authorizationUrl).searchParams.get('client_id'), defaultId);
    assert.equal(new URL(flow.authorizationUrl).searchParams.get('code_challenge_method'), 'S256');
    assert.equal(await callback(flow, { state: 'untrusted', code: 'bad' }), 400);
    assert.equal(tokens.length, 0);
    assert.equal((await context.completeSpotifyAuth('OtherPlayer', flow.flowId)).success, false);
    assert.equal(await callback(flow, { code: 'valid-code' }), 200);
    const result = await context.completeSpotifyAuth('Player', flow.flowId);
    assert.equal(result.success, true);
    assert.equal(result.profile.spotifyDisplayName, 'Test listener');
    assert.equal(profiles.Player.spotify.authMode, 'pkce');
    assert.equal(tokens[0].headers.Authorization, undefined);
    assert.equal(crypto.createHash('sha256').update(tokens[0].params.get('code_verifier')).digest('base64url'), new URL(flow.authorizationUrl).searchParams.get('code_challenge'));
    assert.equal(result.profile.spotify, undefined);
    assert.equal(result.profile.spotifyRedirectUri, redirect);
    assert.throws(() => context.saveSpotifyClientId('Player', 'invalid'), /Client ID/);
    assert.equal(profiles.Player.spotify.clientId, defaultId);

    let finishRefresh;
    tokenReply = () => new Promise(resolve => { finishRefresh = resolve; });
    const staleRefresh = context.refreshSpotifyToken('Player', context.getUserProfile('Player'));
    const staleResult = assert.rejects(staleRefresh, { code: 'SPOTIFY_CONNECTION_CHANGED' });
    const saved = context.saveSpotifyClientId('Player', ' ' + customId + ' ');
    assert.equal(saved.spotifyClientIdOverride, customId);
    assert.equal(saved.spotifyConnected, false);
    finishRefresh({ access_token: 'too-late' });
    await staleResult;
    assert.equal(profiles.Player.spotify, null);

    tokenReply = () => ({ access_token: 'custom-access', refresh_token: 'custom-refresh', expires_in: 3600 });
    const custom = await context.connectSpotify('Player');
    assert.equal(new URL(custom.authorizationUrl).searchParams.get('client_id'), customId);
    assert.equal(await callback(custom, { code: 'custom-code' }), 200);
    assert.equal((await context.completeSpotifyAuth('Player', custom.flowId)).profile.spotifyClientIdOverride, customId);
    assert.equal(context.saveSpotifyClientId('Player', customId).spotifyConnected, true);
    tokenReply = () => ({ access_token: 'renewed-access', expires_in: 3600 });
    assert.equal(await context.refreshSpotifyToken('Player', context.getUserProfile('Player')), 'renewed-access');
    assert.equal(tokens.at(-1).params.get('client_id'), customId);
    assert.equal(tokens.at(-1).headers.Authorization, undefined);
    assert.equal(profiles.Player.spotify.refreshToken, 'custom-refresh');
    assert.equal(context.clearSpotifyProfile('Player').spotifyClientIdOverride, customId);
    assert.equal(context.saveSpotifyClientId('Player', '').spotifyClientIdOverride, '');

    const denied = await context.connectSpotify('Player');
    assert.equal(new URL(denied.authorizationUrl).searchParams.get('client_id'), defaultId);
    assert.equal(await callback(denied, { error: 'access_denied' }), 400);
    assert.match((await context.completeSpotifyAuth('Player', denied.flowId)).error, /не разрешён/);
    const missing = await context.connectSpotify('Player');
    assert.equal(await callback(missing), 400);
    assert.equal((await context.completeSpotifyAuth('Player', missing.flowId)).success, false);

    const previous = await context.connectSpotify('Player');
    const previousWait = context.completeSpotifyAuth('Player', previous.flowId);
    const restarted = await context.connectSpotify('Player');
    assert.equal(restarted.success, true);
    assert.equal((await previousWait).success, false);
    context.cancelSpotifyAuth('Player', restarted.flowId);
    assert.equal((await context.completeSpotifyAuth('Player', restarted.flowId)).success, false);

    holdUser = true;
    tokenReply = () => ({ access_token: 'test-access', refresh_token: 'test-refresh' });
    const cancelled = await context.connectSpotify('CancelledPlayer');
    const lateCallback = callback(cancelled, { code: 'late-code' });
    const deadline = Date.now() + 5000;
    while (!pendingUser && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(pendingUser, 'callback did not reach the pending profile lookup');
    context.saveSpotifyClientId('CancelledPlayer', customId);
    pendingUser({ display_name: 'Too late' });
    assert.equal(await lateCallback, 410);
    assert.equal(profiles.CancelledPlayer.spotify, null);
    holdUser = false;

    const occupied = http.createServer();
    await new Promise(resolve => occupied.listen(Number(new URL(redirect).port), '127.0.0.1', resolve));
    try { assert.match((await context.connectSpotify('Player')).error, /Порт Spotify занят/); }
    finally { await new Promise(resolve => occupied.close(resolve)); }
    context.SPOTIFY_REDIRECT_URI = 'http://localhost:48128/spotify/callback';
    assert.equal((await context.connectSpotify('Player')).success, false);
  } finally {
    context.cancelSpotifyAuth('Player');
    context.cancelSpotifyAuth('CancelledPlayer');
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unique-spotify-config-'));
  try {
    fs.writeFileSync(path.join(root, '.env'), `SPOTIFY_CLIENT_ID="${'b'.repeat(32)}"\nSPOTIFY_CLIENT_SECRET=never-package-this\n`);
    exportSpotifyConfig(root, root, {});
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'spotify-client.json'))), { clientId: 'b'.repeat(32) });
    assert.equal(fs.readFileSync(path.join(root, 'spotify-client.json'), 'utf8').includes('never-package-this'), false);
    const config = vm.createContext({ SPOTIFY_CLIENT_ID: '', getLauncherPublicConfig: async () => ({}), fs, path, __dirname: root });
    vm.runInContext(source.slice(source.indexOf('async function getDefaultSpotifyClientId('), source.indexOf('function base64Url(')), config);
    assert.equal(await config.getDefaultSpotifyClientId(), 'b'.repeat(32));
    config.SPOTIFY_CLIENT_ID = 'c'.repeat(32);
    assert.equal(await config.getDefaultSpotifyClientId(), 'c'.repeat(32));
    assert.throws(() => exportSpotifyConfig(root, root, { SPOTIFY_CLIENT_ID: 'invalid' }));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  let requests = 0;
  let status = 204;
  const playback = vm.createContext({
    Date, getUserProfile: () => ({ spotify: { accessToken:'fixture', refreshToken:'test' } }),
    getSpotifyAccessToken: async () => 'fixture', refreshSpotifyToken: async () => 'fixture',
    isSpotifyCredentialError: () => false,
    requestJson: async (_, url) => {
      requests++;
      assert.equal(url,'https://api.spotify.com/v1/me/player/currently-playing');
      if (status === 204) return null;
      if (status === 401 && requests === 3) return null;
      throw Object.assign(Error('mock'), {statusCode:status, retryAfter:'90', code: status === 400 ? 'QUOTA_EXCEEDED' : ''});
    }
  });
  vm.runInContext(source.slice(source.indexOf('function formatSpotifyNowPlaying('),source.indexOf('function finishSpotifyAuth(')),playback);
  assert.equal((await playback.getSpotifyNowPlaying('qa')).playing,false);
  status = 401;
  await playback.getSpotifyNowPlaying('qa');
  assert.equal(requests,3);
  for (status of [429,403,400]) {
    vm.runInContext('spotifyPauses.clear()',playback);
    const before = requests;
    for (let i=0;i<2;i++) await assert.rejects(playback.getSpotifyNowPlaying('qa'), e => e.code === 'SPOTIFY_PAUSED' && e.until > Date.now()+80000);
    assert.equal(requests,before+1);
  }
  console.log('PASS: Spotify PKCE, default/custom Client ID, reset, invalid ID, token refresh, stale-response rejection, callback cancellation and public-only packaging');
}
check().catch(error => { console.error(error); process.exitCode = 1; });
