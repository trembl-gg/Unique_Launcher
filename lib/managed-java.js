const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');

const versions = [17, 21, 25];

class ManagedJava {
  constructor({ root, getText, downloadFile, probe }) {
    Object.assign(this, { root, getText, downloadFile, probe });
    this.jobs = new Map();
  }

  executable(major) {
    return path.join(this.root, 'temurin-' + major, 'bin', 'java.exe');
  }

  candidates() {
    return versions.map(major => this.executable(major)).filter(file => fs.existsSync(file));
  }

  async install(major) {
    if (!versions.includes(major)) throw new Error('Unsupported Java version');
    if (!this.jobs.has(major)) {
      this.jobs.set(major, this.fetchRuntime(major).finally(() => this.jobs.delete(major)));
    }
    return this.jobs.get(major);
  }

  async fetchRuntime(major) {
    const executable = this.executable(major);
    const target = path.dirname(path.dirname(executable));
    if (fs.existsSync(target)) {
      if (this.probe(executable) === major) return executable;
      throw new Error('Invalid Java runtime: ' + target);
    }
    const url = 'https://api.adoptium.net/v3/assets/latest/' + major +
      '/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse';
    const pkg = JSON.parse(await this.getText(url, 30000))[0]?.binary?.package;
    const prefix = 'https://github.com/adoptium/temurin' + major + '-binaries/releases/download/';
    if (!pkg?.link?.startsWith(prefix) || !pkg.link.endsWith('.zip') ||
        !/^[a-f0-9]{64}$/i.test(pkg.checksum) || !Number.isSafeInteger(pkg.size) || pkg.size <= 0) {
      throw new Error('Invalid Temurin release metadata');
    }
    fs.mkdirSync(this.root, { recursive: true });
    const staging = fs.mkdtempSync(path.join(this.root, '.install-'));
    try {
      const file = path.join(staging, 'Temurin-' + major + '.zip');
      await this.downloadFile(pkg.link, file, null, { size: pkg.size, hashes: { sha256: pkg.checksum } });
      const zip = new AdmZip(file);
      const entry = zip.getEntries().find(item => /^[\w.+-]+\/bin\/java\.exe$/.test(item.entryName));
      if (!entry || zip.getEntries().some(item => /[:\\]|(^|\/)\.\.(\/|$)|^\//.test(item.entryName))) {
        throw new Error('Invalid Temurin archive');
      }
      const unpacked = path.join(staging, 'unpacked');
      await new Promise((resolve, reject) => zip.extractAllToAsync(unpacked, false, false, err => err ? reject(err) : resolve()));
      const home = path.join(unpacked, entry.entryName.split('/')[0]);
      if (this.probe(path.join(home, 'bin', 'java.exe')) !== major) throw new Error('Temurin version check failed');
      fs.renameSync(home, target);
      return executable;
    } finally {
      fs.rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

module.exports = { ManagedJava };
