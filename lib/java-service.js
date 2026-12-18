const fs = require('node:fs');
const core = require('./launcher-core.node');
const childProcess = require('node:child_process');

class JavaService {
  constructor({ managed, processes = childProcess }) {
    this.managed = managed;
    this.childProcess = processes;
    this.versions = new Map();
  }
  normalizeJavaCandidate(candidate) {
    return core.normalizeJavaCandidate(String(candidate || ''));
  }

  getJavaMajorVersion(javaPath) {
    const candidate = this.normalizeJavaCandidate(javaPath);
    if (!candidate || !fs.existsSync(candidate)) return 0;

    try {
      const stat = fs.statSync(candidate);
      const fingerprint = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      const cached = this.versions.get(candidate);
      if (cached?.fingerprint === fingerprint) return cached.major;
      const result = this.childProcess.spawnSync(candidate, ['-version'], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true
      });
      const major = this.parseJavaMajorVersion(`${result.stdout || ''}\n${result.stderr || ''}`);
      if (result.error || result.signal || (result.status != null && result.status !== 0)) return 0;
      if (major) {
        if (this.versions.size >= 32) this.versions.delete(this.versions.keys().next().value);
        this.versions.set(candidate, { fingerprint, major });
      }
      return major;
    } catch (err) {
      return this.parseJavaMajorVersion(`${err.stdout || ''}\n${err.stderr || ''}`);
    }
  }

  parseJavaMajorVersion(output) { return core.javaMajor(String(output || '')); }
  collectJavaCandidates(preferredPath = '') {
    const preferred = this.normalizeJavaCandidate(preferredPath);
    return [...new Set([preferred, ...(this.managed?.candidates() || []), ...core.javaCandidates(preferredPath)].filter(Boolean))];
  }

  resolveJava17(preferredPath = '', minimumMajor = 17) {
    const candidates = this.collectJavaCandidates(preferredPath);
    let preferredMajor = 0;
    for (const candidate of candidates) {
      const major = this.getJavaMajorVersion(candidate);
      if (candidate === this.normalizeJavaCandidate(preferredPath)) {
        preferredMajor = major;
      }
      if (major >= minimumMajor) {
        return { path: candidate, major };
      }
    }

    const selected = preferredPath ? ` Выбранная Java: ${preferredMajor || 'не найдена'}.` : '';
    const error = new Error(`Для выбранной версии Minecraft нужна Java ${minimumMajor} или новее.${selected} Установите подходящую Java или выберите java.exe в настройках лаунчера.`);
    error.code = 'JAVA_REQUIRED';
    error.minimumJava = minimumMajor;
    throw error;
  }
}
module.exports = { JavaService };
