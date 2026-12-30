const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const http = require('node:http');

// Real loopback listeners and PKCE. No account data or Microsoft network calls.
async function checkMicrosoft(browser) {
  const source = fs.readFileSync('main.js', 'utf8');
  const redirect = 'http://localhost:53682/callback';
  let pending, challenge, listener;
  // Windows runners may reserve 53682. Keep the registered URI and Host
  // unchanged, routing only the Node test transport to ephemeral sockets.
  const transport = browser ? http : {
    createServer(handler) {
      const server = http.createServer(handler);
      server.listen = (port, host, ready) => {
        assert.equal(port, 53682);
        assert(['127.0.0.1', '::1'].includes(host));
        if (host === '127.0.0.1') listener = server;
        return http.Server.prototype.listen.call(server, 0, host, ready);
      };
      return server;
    }
  };
  const request = browser ? fetch : address => new Promise((resolve, reject) => {
    const url = new URL(address);
    assert.equal(url.origin, new URL(redirect).origin);
    http.get({
      hostname: '127.0.0.1', port: listener.address().port,
      path: url.pathname + url.search, headers: { Host: url.host }
    }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, text: async () => body }));
    }).on('error', reject);
  });
  const context = vm.createContext({
    http: transport, crypto, URL, URLSearchParams, setTimeout, clearTimeout, process: { env: { UNIQUE_BACKEND_TRANSPORT: 'stdio' } },
    ...require('../lib/auth-callback'), getSettings: () => ({ language: 'ru' }),
    microsoftAuthFlows: new Map(), microsoftAuthServers: new Set(),
    MICROSOFT_CLIENT_ID: 'test', MICROSOFT_REDIRECT_URI: redirect, MICROSOFT_OAUTH_SCOPE: 'XboxLive.signin offline_access',
    MICROSOFT_AUTHORIZE_URL: 'https://login.microsoftonline.com/authorize', MICROSOFT_TOKEN_URL: 'mock',
    base64Url: buffer => buffer.toString('base64url'),
    requestJson: async (_, url, options) => {
      const params = new URLSearchParams(options.body);
      assert.equal(crypto.createHash('sha256').update(params.get('code_verifier')).digest('base64url'), challenge);
      assert.equal(params.get('redirect_uri'), redirect);
      return { access_token: 'fixture' };
    },
    exchangeMicrosoftForMinecraft: () => new Promise(resolve => { pending = resolve; })
  });
  vm.runInContext(source.slice(source.indexOf('function formEncode('), source.indexOf('async function refreshMicrosoftToken(')), context);
  try {
    const flow = await context.startMicrosoftDeviceFlow();
    assert.equal((await request(redirect + '?state=invalid')).status, 400);
    const html = await (await request(flow.authorizationUrl)).text();
    const url = new URL(JSON.parse(html.match(/const target = (".*?");/)[1]));
    challenge = url.searchParams.get('code_challenge');
    const callback = redirect + '?code=fixture&state=' + url.searchParams.get('state');
    let tab;
    if (browser) {
      const ctx = await browser.newContext();
      await ctx.route('https://login.microsoftonline.com/**', route => route.fulfill({ contentType: 'text/html', body: `<script>location.href=${JSON.stringify(callback)}</script>` }));
      const start = await ctx.newPage();
      await start.goto(flow.authorizationUrl);
      const created = ctx.waitForEvent('page', { timeout: 5000 });
      await start.click('#close-tab');
      tab = await created;
    }
    const result = browser ? null : request(callback);
    for (let i = 0; !pending && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 30));
    assert(pending, 'expected Xbox exchange');
    assert.equal((await request(callback)).status, 409);
    pending({ profile: { name: 'Test' } });
    assert.equal((await context.pollMicrosoftDeviceToken(flow.flowId)).minecraft.profile.name, 'Test');
    if (tab) {
      await tab.waitForSelector('#close-tab', { timeout: 5000 });
      assert.equal(tab.url(), redirect);
      assert.equal(await tab.evaluate(() => window.opener), null);
      const closed = tab.waitForEvent('close', { timeout: 3000 });
      await tab.click('#close-tab');
      await closed;
      await tab.context().close();
    } else assert.equal((await result).status, 200);
    console.log('PASS: Microsoft loopback, state, PKCE, duplicate callback and delayed success' + (browser ? ', browser tab closed' : ''));
  } finally { context.closeMicrosoftAuthServer(); for (const flow of context.microsoftAuthFlows.values()) clearTimeout(flow.timer); }
}
module.exports = { checkMicrosoft };
if (require.main === module) checkMicrosoft().catch(error => { console.error(error); process.exitCode = 1; });
