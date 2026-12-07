const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { safeName, safeChild, stageWorld, validatePack } = require('./launcher-core.node');

class ContentImporter {
  constructor({ folder, busy }) { Object.assign(this, { folder, busy }); }
  child(root, relative) { return safeChild(root, relative); }
  async exists(file) { return fs.access(file).then(() => true, () => false); }
  async importOne(type, source, context) {
    if (this.busy() && type !== 'cape') throw new Error('Сначала закройте Minecraft.');
    if (!['mods', 'resourcepack', 'shader', 'worlds', 'cape'].includes(type)) throw new Error('Выберите раздел для импорта.');
    const stat = await fs.lstat(source);
    if (stat.isSymbolicLink()) throw new Error('Перетащите исходный файл, а не ссылку.');
    const name = safeName(path.basename(source));
    const ext = path.extname(name).toLowerCase();
    const folder = path.resolve(this.folder(type, context));
    await fs.mkdir(folder, { recursive: true });
    if (type !== 'worlds') {
      const allowed = { mods: ['.jar'], resourcepack: ['.zip'], shader: ['.zip'], cape: ['.png', '.gif'] }[type];
      if (!stat.isFile() || !allowed.includes(ext)) throw new Error(`Нужен файл ${allowed.join(' / ')}.`);
      if (stat.size > (type === 'cape' ? 16 : 512) * 1024 ** 2) throw new Error('Файл слишком большой для импорта.');
      if (type !== 'cape') {
        validatePack(source, type);
      } else {
        const handle = await fs.open(source, 'r');
        try {
          const header = Buffer.alloc(8); await handle.read(header, 0, 8, 0);
          if (ext === '.png' ? header.toString('hex') !== '89504e470d0a1a0a' : !/^GIF8[79]a/.test(header.toString('ascii'))) throw new Error('Некорректный PNG/GIF.');
        } finally { await handle.close(); }
      }
      const target = path.join(folder, type === 'cape' ? `${crypto.randomUUID()}${ext}` : name);
      await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
      return { name, path: target };
    }
    if (!stat.isDirectory() && (!stat.isFile() || ext !== '.zip')) throw new Error('Перетащите ZIP мира или папку с level.dat.');
    if (stat.isFile() && stat.size > 512 * 1024 ** 2) throw new Error('ZIP мира больше 512 МБ. Используйте папку мира.');
    const target = path.join(folder, safeName(stat.isDirectory() ? name : path.basename(name, ext)));
    if (await this.exists(target)) throw new Error('Мир с таким именем уже существует. Переименуйте импортируемый мир.');
    const staging = await fs.mkdtemp(path.join(folder, '.import-'));
    try {
      await stageWorld(source, staging);
      if (this.busy()) throw new Error('Minecraft был запущен во время импорта. Повторите после закрытия игры.');
      if (await this.exists(target)) throw new Error('Мир с таким именем уже существует.');
      await fs.rename(staging, target);
      return { name: path.basename(target), path: target };
    } finally { await fs.rm(staging, { recursive: true, force: true }); }
  }
}
module.exports = { ContentImporter };
