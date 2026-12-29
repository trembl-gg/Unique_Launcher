const http = require('http');
const Module = require('module');
const path = require('path');

const root = path.resolve(process.env.UNIQUE_WEBVIEW2_ROOT || path.join(__dirname, '..'));
const handlers = new Map();
const { BackendEvents } = require(path.join(root, 'lib', 'backend-events'));
const events = new BackendEvents();
const stdioTransport = process.env.UNIQUE_BACKEND_TRANSPORT === 'stdio';

function emitEvent(channel, data) {
  if (stdioTransport) process.stdout.write(`UNIQUE_RPC:${JSON.stringify({ type: 'event', channel, data })}\n`);
  else events.emit(channel, data);
}

if (process.platform === 'darwin' && !stdioTransport) throw Error('macOS preview requires private stdio');
if (['darwin','linux'].includes(process.platform) && stdioTransport) {
  process.umask(0o077);
  // Compatibility with the current backend until the shared platform paths land.
  // Keep a fresh installation out of the read-only package directory.
  const fs = require('node:fs');
  const base = process.env.APPDATA;
  if (!base || !path.isAbsolute(base)) throw Error('Missing desktop data directory');
  const profile = path.join(base,'minecraft-launcher','launcher-data.json');
  const { LauncherStore } = require(path.join(root,'lib/launcher-store'));
  const storage = new LauncherStore(profile);
  if (!storage.get('gameStorageRoot','')) {
    // Keep pre-XDG installations in place. Only the existing migration handler
    // may act on an explicitly requested gameStoragePending destination.
    const legacy = path.join(path.dirname(profile),'minecraft');
    const stat = fs.lstatSync(legacy,{throwIfNoEntry:false});
    if (stat && !stat.isDirectory()) throw Error('Invalid legacy Minecraft directory');
    const populated = stat && fs.readdirSync(legacy).length > 0;
    storage.set('gameStorageRoot',populated ? legacy : path.join(path.dirname(profile),'game-data'));
  }
}

const { createElectronShim } = require('./electron-shim');
const electronShim = createElectronShim({ handlers, emitEvent, root });
const originalLoad = Module._load;

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'electron') {
    return electronShim;
  }
  if (request === 'electron-updater') {
    return { autoUpdater: null };
  }
  return originalLoad.call(this, request, parent, isMain);
};

process.env.UNIQUE_WEBVIEW2_BACKEND = '1';
process.resourcesPath = root;
process.chdir(root);
require(path.join(root, 'main.js'));

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 50 * 1024 * 1024) {
        request.destroy(new Error('Request body is too large.'));
      }
    });
    request.on('end', () => resolve(body || 'null'));
    request.on('error', reject);
  });
}

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

async function handleInvoke(request, response, channel) {
  const handler = handlers.get(channel);
  if (!handler) {
    sendJson(response, 404, { ok: false, error: `Unknown backend channel: ${channel}` });
    return;
  }

  try {
    const body = await readBody(request);
    const payload = body ? JSON.parse(body) : null;
    const event = {
      sender: {
        send: emitEvent
      }
    };
    const result = await handler(event, payload);
    sendJson(response, 200, { ok: true, result });
  } catch (err) {
    sendJson(response, 500, { ok: false, error: err?.message || String(err) });
  }
}

function handleEvents(request, response) {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  response.write(': connected\n\n');
  events.connect(response, Number(request.headers['last-event-id']) || 0);
  const heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 15000);
  response.once('close', () => { clearInterval(heartbeat); events.disconnect(response); });
}

function startHttpServer() {
const server = http.createServer((request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);

  if (request.method === 'GET' && url.pathname === '/health') {
    sendJson(response, 200, { ok: true, handlers: handlers.size });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/events') {
    handleEvents(request, response);
    return;
  }

  if (request.method === 'POST' && url.pathname.startsWith('/invoke/')) {
    const channel = decodeURIComponent(url.pathname.slice('/invoke/'.length));
    handleInvoke(request, response, channel);
    return;
  }

  sendJson(response, 404, { ok: false, error: 'Not found.' });
});

const port = Number(process.env.UNIQUE_WEBVIEW2_BACKEND_PORT || 48129);
server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`UNIQUE WebView2 backend listening on 127.0.0.1:${port}\n`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
}

if (stdioTransport) {
  // Let the app.whenReady microtask complete before announcing readiness.
  Promise.resolve().then(() => {
    if (process.platform === 'darwin') {
      // Keep the guest dashboard local. The normal system-info handler also
      // requests the online version manifest and launcher content.
      const {scan}=require(path.join(root,'lib/macos-java'));
      const {getPreviewVersionCatalog}=require(path.join(root,'lib/macos-preview-catalog'));
      // Overrides the normal Mojang network-backed handler in guest preview.
      handlers.set('game-versions',async()=>getPreviewVersionCatalog());
      handlers.set('java-rescan',async()=>scan());
      handlers.set('get-system-info',async()=>({
        ...scan(),
        totalMemoryMb: Math.floor(require('node:os').totalmem()/1048576),
        appVersion: require(path.join(root,'package.json')).version,
        ...getPreviewVersionCatalog(),
        modsFolder: '', projects: [], buildProfiles: [], news: [], remoteAuth: false
      }));
    }
    const { serveStdio } = require(path.join(root, 'lib', 'stdio-transport'));
    serveStdio({ handlers, input: process.stdin, output: process.stdout, emitEvent, onClose: () => process.exit(0) });
  });
} else startHttpServer();
