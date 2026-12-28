const {launcherMessages}=require('../renderer/messages');
const fs = require('node:fs');
const path = require('node:path');

class GameLogs {
  static chooseDirectory(launcher, storage, profile) {
    for (const dir of [path.join(launcher, 'logs'), path.join(storage, 'launcher-logs')]) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        // On Windows a directory can be readable but deny creation of files.
        const probe = path.join(dir, '.write-' + require('node:crypto').randomUUID());
        fs.writeFileSync(probe, '', { flag: 'wx' });
        fs.unlinkSync(probe);
        return dir;
      } catch { /* Try the next location. */ }
    }
    return path.join(profile, 'logs');
  }

  constructor({ root, directory, secrets = [], emit = () => {}, language = 'ru' }) {
    this.root = root;
    this.started = Date.now();
    this.secrets = secrets.filter(value => typeof value === 'string' && value.length > 5);
    this.emit = emit;
    this.language = launcherMessages.languages.includes(language) ? language : 'en';
    try { fs.mkdirSync(directory, { recursive: true }); } catch { }
    this.file = path.join(directory, `minecraft-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
    this.bytes = 0;
    this.evidence = '';
    this.nativeFrame = '';
    this.write('launcher', 'Preparing Minecraft');
  }
  listenToLauncher(events) {
    // LaunchSession owns process completion. Only subscribe to output for this run.
    const downloads = new Map();
    const finish = name => {
      if (downloads.delete(name)) this.emit('download-progress', { id: 'mclc:' + name, state: 'done' });
    };
    const handlers = {
      debug: data => {
        if (!String(data).startsWith('[MCLC]: Launching with arguments')) this.emit('launch-debug', this.write('debug', data));
      },
      data: data => this.emit('launch-log', this.write('stdout', data)),
      error: data => this.emit('launch-error', this.write('stderr', data)),
      'download-status': ({ name, current, total }) => {
        const now = Date.now();
        if (now - (downloads.get(name) || 0) < 100 && current !== total) return;
        downloads.set(name, now);
        this.emit('download-progress', {
          id: 'mclc:' + name, name: this.redact(name), state: 'active', received: current, total
        });
      },
      download: finish
    };
    for (const [name, handler] of Object.entries(handlers)) events.on(name, handler);
    return () => {
      for (const name of downloads.keys()) finish(name);
      for (const [name, handler] of Object.entries(handlers)) events.off(name, handler);
    };
  }
  redact(value) {
    let text = String(value);
    for (const secret of this.secrets) text = text.split(secret).join('[REDACTED]');
    return text
      .replace(/(\b(?:set-)?cookie["']?[ \t]*[:=])[^\r\n]*/gi,'$1[REDACTED]')
      .replace(/(\b(?:Bearer|Authorization:[ \t]*Basic)[ \t]+)[^\s,"']+/gi, '$1[REDACTED]')
      .replace(/(\b[\w.-]{0,64}(?:token|signature|password|client[_-]?secret|(?:x-)?api[_-]?key|auth\.hwid)["']?[ \t]*(?:[=:][ \t]*|[ \t]+))(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,"'&]+)/gi, '$1[REDACTED]');
  }
  write(source, value) {
    const text = this.redact(value).slice(-65536);
    if (source==='stderr' || source==='stdout') this.evidence=(this.evidence+'\n'+text).slice(-65536);
    try {
      // Bound each session file; keep reading process pipes even at the limit.
      if (this.bytes < 16 * 1024 * 1024) {
        const level = source.includes('debug') || source === 'lifecycle' ? 'DEBUG' : /\b(error|fatal|severe)\b/i.test(text) ? 'ERROR' : /\bwarn(?:ing)?\b/i.test(text) ? 'WARN' : 'INFO';
        const line = `[${new Date().toISOString()}] [${level}] [${source}] ${text}\n`;
        fs.appendFileSync(this.file, line, 'utf8');
        this.bytes += Buffer.byteLength(line);
      }
    } catch { /* Disk failures must not stop the game. */ }
    return text;
  }
  lifecycle(event) {
    this.write('lifecycle', JSON.stringify(event));
    const label=key=>launcherMessages.message(this.language,'lifecycle-'+key);
    const method=()=>Object.hasOwn(launcherMessages.catalog,'lifecycle-'+event.method)?label(event.method):event.method;
    let level = 'debug', message;
    if (event.event === 'stage') {
      const key='stage-'+event.stage;
      const stage=Object.hasOwn(launcherMessages.catalog,key)?launcherMessages.message(this.language,key):event.stage;
      message = label('stage')+': '+stage;
    }
    if (event.event === 'process-attached') message = `${label('attached')} · PID ${event.pid}`;
    if (event.event === 'stop-requested') { level = 'info'; message = label('stop'); }
    if (event.event === 'stop-accepted') message = `${label('accepted')} · ${method()}`;
    if (event.event === 'stop-rejected') { level = 'warn'; message = label('rejected'); }
    if (event.event === 'finished') {
      const cancelled = event.errorCode === 'LAUNCH_CANCELLED' || event.method === 'cancel-preparation';
      level = cancelled ? 'warn' : event.method === 'launch-error' || event.errorCode || event.signal || event.code !== 0 ? 'error' : 'info';
      message = cancelled ? label('cancelled') : event.method === 'launch-error' || event.errorCode ? `${label('error')}: ${event.reason}` : event.code === 0 && !event.signal ? label('closed') : label('failed');
      if (event.code != null) message += ` · ${label('code')}: ${event.code}`;
      if (event.signal) message += ` · ${label('signal')}: ${event.signal}`;
      if (event.requestedStop || level === 'error') message += ` · ${label('method')}: ${method()}`;
    }
    if (message) this.emit('launch-log', { level, message: this.redact(message) });
  }
  async collect(code, stopped = false, pid) {
    this.write('exit', `code=${code}; requestedStop=${stopped}`);
    const candidates = [path.join(this.root, 'logs', 'latest.log')];
    for (const directory of [path.join(this.root, 'crash-reports'), this.root]) {
      try {
        if(!(await fs.promises.lstat(directory)).isDirectory())continue;
        const files = (await fs.promises.readdir(directory, { withFileTypes: true }))
          .filter(entry => entry.isFile() && /^(crash-.*\.txt|hs_err_pid\d+\.log)$/.test(entry.name));
        candidates.push(...files.map(entry => path.join(directory, entry.name)));
      } catch { /* Some versions create no crash-report folder. */ }
    }
    const recent = [];
    const finished=Date.now();
    const directories=new Set();
    for(const dir of new Set(candidates.map(file=>path.dirname(file)))){
      const info=await fs.promises.lstat(dir).catch(()=>null);
      if(info?.isDirectory()&&!info.isSymbolicLink())directories.add(dir);
    }
    for (const file of candidates) {
      try {
        if(!directories.has(path.dirname(file)))continue;
        const match=/^hs_err_pid(\d+)/.exec(path.basename(file));
        if(match && Number(match[1])!==pid)continue;
        const stat = await fs.promises.lstat(file);
        if (stat.isFile() && !stat.isSymbolicLink() && stat.mtimeMs >= this.started - 2000 && stat.mtimeMs<=finished+2000) recent.push({ file, stat, native:Boolean(match) });
      } catch { }
    }
    for (const { file, stat } of recent.sort((a,b)=>Number(b.native)-Number(a.native)||b.stat.mtimeMs-a.stat.mtimeMs).slice(0,5).reverse()) {
      const match = /^hs_err_pid(\d+)/.exec(path.basename(file));
      if (match && pid && Number(match[1])!==pid) continue;
      const handle = await fs.promises.open(file, 'r');
      try {
        const buffer = Buffer.alloc(Math.min(stat.size, 65536));
        // HotSpot records the problematic frame in the header, before its thread dump.
        const { bytesRead } = await handle.read(buffer,0,buffer.length,
          path.basename(file)==='latest.log'?Math.max(0,stat.size-buffer.length):0);
        if(match){
          const header=buffer.subarray(0,bytesRead).toString('utf8');
          const frame=header.match(/^# Problematic frame:[^\r\n]*\r?\n(#[^\r\n]{1,256})/m);
          this.write(path.basename(file),'JVM fatal error report detected');
          if(frame)this.nativeFrame='# Problematic frame:\n'+frame[1];
          continue;
        }
        const text = this.write(path.basename(file), buffer.subarray(0, bytesRead).toString('utf8'));
        if (code !== 0 && !stopped) this.evidence+='\n'+text;
        if (!stopped && (code !== 0 || path.basename(file) !== 'latest.log')) this.emit('launch-log', `\n--- ${path.basename(file)} ---\n${text}`);
      } finally { await handle.close(); }
    }
    this.emit('launch-log', `Game log: ${this.file}`);
    return this.file;
  }
}
module.exports = { GameLogs };
