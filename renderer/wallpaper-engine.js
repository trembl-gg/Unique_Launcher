class WallpaperEngineBackground {
  constructor({ save, isPlaying }) {
    this.host = window.api.wallpaperEngine;
    if (!this.host) return;
    this.isPlaying = isPlaying;
    this.canvas = document.getElementById('wallpaper-engine-frame');
    this.toggle = document.getElementById('wallpaper-engine-enabled');
    this.options = document.getElementById('wallpaper-engine-options');
    this.scene = document.getElementById('wallpaper-engine-scene');
    this.refresh = document.getElementById('wallpaper-engine-refresh');
    this.dim = document.getElementById('wallpaper-engine-dim');
    this.output = document.getElementById('wallpaper-engine-dim-value');
    this.status = document.getElementById('wallpaper-engine-status');
    this.muted = document.getElementById('wallpaper-engine-muted');
    this.volume = document.getElementById('wallpaper-engine-volume');
    this.scenes = {};
    this.controls = new window.SceneControls(this.host, (id, settings) => {
      if (id !== this.sceneId) return;
      this.scenes = { ...this.scenes, [id]: settings };
      this.updateScene();
      void save(this.settings());
    });
    document.getElementById('wallpaper-engine-settings').classList.remove('hidden');

    const persist = () => {
      const settings = this.settings();
      this.configure(settings);
      void save(settings);
    };
    this.toggle.addEventListener('change', persist);
    this.scene.addEventListener('change', () => { this.failure = null; this.sceneId = this.scene.value; persist(); });
    this.refresh.addEventListener('click', () => this.loadScenes());
    this.dim.addEventListener('input', () => this.updateDim());
    this.dim.addEventListener('change', persist);
    this.muted.addEventListener('change', persist);
    this.volume.addEventListener('input', () => {
      this.muted.checked = this.volume.valueAsNumber === 0;
      this.updateVolume();
      clearTimeout(this.volumeTimer);
      this.volumeTimer = setTimeout(() => this.updateScene(), 120);
    });
    this.volume.addEventListener('change', persist);
    document.addEventListener('visibilitychange', () => this.sync());
    const observer = new MutationObserver(() => this.sync());
    observer.observe(document.getElementById('launcher-screen'), { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('pagehide', () => { observer.disconnect(); this.stop(); }, { once: true });
  }

  settings() {
    return { enabled: this.toggle.checked, sceneId: this.sceneId, dim: this.dim.valueAsNumber,
      volume: this.volume.valueAsNumber, muted: this.muted.checked, scenes: this.scenes };
  }

  updateVolume() {
    this.volume.closest('label').querySelector('output').value = this.volume.value + '%';
    syncRange(this.volume);
  }

  optionsForScene() {
    const scene = this.scenes[this.sceneId];
    return { sceneId: this.sceneId, economy: document.body.classList.contains('economy'),
      volume: this.muted.checked ? 0 : this.volume.valueAsNumber,
      rate: scene?.rate ?? 100, properties: scene?.properties || {} };
  }

  updateScene() {
    const stream = this.stream;
    if (!stream?.token || stream.id !== this.sceneId) return;
    const settings = this.optionsForScene();
    const signature = JSON.stringify(settings);
    if (signature === stream.signature) return;
    stream.signature = signature;
    void this.host.update({ ...settings, token: stream.token }).catch(() => {
      if (this.stream !== stream) return;
      this.stop();
      this.failure = 'Не удалось применить настройки сцены. Обновите список.';
      this.sync();
    });
  }

  configure(settings) {
    if (!this.host) return;
    clearTimeout(this.volumeTimer);
    this.muted.checked = settings?.muted !== false;
    this.volume.value = settings?.volume ?? 30;
    this.scenes = settings?.scenes || {};
    this.updateVolume();
    this.toggle.checked = settings?.enabled === true;
    const id = typeof settings?.sceneId === 'string' ? settings.sceneId : '';
    if (this.sceneId !== id) this.failure = null;
    this.sceneId = id;
    this.scene.value = id;
    if (this.scene.selectedIndex < 0) this.scene.value = '';
    this.dim.value = Number.isFinite(settings?.dim) ? settings.dim : 35;
    this.updateDim();
    this.options.classList.toggle('hidden', !this.toggle.checked);
    if (!this.toggle.checked) {
      this.catalog = this.failure = null;
      void this.controls.show('');
      this.stop();
      return;
    }
    if (!this.catalog && !this.refresh.disabled) void this.loadScenes();
    else this.sync();
  }

  updateDim() {
    this.output.textContent = this.dim.value + '%';
    this.canvas.style.filter = 'brightness(' + (100 - Number(this.dim.value)) + '%)';
  }

  async loadScenes() {
    this.stop();
    this.catalog = this.failure = null;
    void this.controls.show('');
    this.refresh.disabled = this.scene.disabled = true;
    this.status.textContent = 'Поиск сцен Workshop…';
    try {
      this.catalog = await this.host.list();
    } catch {
      this.catalog = { available: false, scenes: [] };
    }
    this.refresh.disabled = false;
    if (!this.toggle.checked) {
      this.catalog = null;
      return;
    }
    const placeholder = new Option('Выберите сцену', '');
    placeholder.disabled = true;
    const options = this.catalog.scenes.map(({ id, title }) => new Option(title, id));
    this.scene.replaceChildren(placeholder, ...options);
    this.scene.disabled = !options.length;
    this.scene.value = this.sceneId;
    if (this.scene.selectedIndex < 0) this.scene.value = '';
    this.sync();
  }

  sync() {
    if (!this.host || !this.toggle.checked || !this.catalog) return;
    void this.controls.show(this.scene.value, this.scenes[this.scene.value], currentSettings?.language);
    const hidden = document.hidden || document.body.dataset.windowHidden === 'true'
      || document.getElementById('launcher-screen').classList.contains('hidden');
    const reduced = document.body.classList.contains('reduce-motion');
    let message = '';
    if (!this.catalog.available) message = 'Запустите Wallpaper Engine и обновите список сцен.';
    else if (!this.catalog.scenes.length) message = 'В Workshop нет установленных сцен .pkg.';
    else if (this.sceneId && !this.scene.value) message = 'Сцена недоступна. Выберите другую или обновите список.';
    else if (this.isPlaying()) message = 'Живой фон приостановлен на время игры.';
    else if (reduced) message = 'Чтобы включить живой фон, отключите «Уменьшить анимации».';
    else if (this.failure) message = this.failure;

    if (document.body.classList.contains('economy') || hidden || message || !this.sceneId) {
      this.stop();
      this.status.textContent = message;
      return;
    }
    if (this.stream?.id !== this.sceneId || this.stream.economy !== document.body.classList.contains('economy')) void this.play(this.sceneId);
    else this.updateScene();
  }

  stop() {
    if (!this.stream) return;
    this.stream = null;
    delete document.body.dataset.wallpaperEngine;
    this.canvas.width = this.canvas.height = 0;
    void this.host.select(null).catch(() => {});
  }

  async play(id) {
    this.stop();
    const settings = this.optionsForScene();
    const stream = { id, economy: settings.economy, signature: JSON.stringify(settings) };
    this.stream = stream;
    this.status.textContent = 'Запуск сцены…';
    try {
      const context = this.canvas.getContext('2d', { alpha: false });
      if (!context || typeof VideoFrame === 'undefined' || !window.chrome?.webview?.releaseBuffer) throw new Error('capture');
      const token = await this.host.select(settings);
      if (this.stream !== stream) return;
      stream.token = token;
      this.updateScene();
      if (!token) throw new Error('closed');
      while (this.stream === stream) {
        const started = performance.now();
        const frame = await this.host.frame(token, !this.canvas.width);
        try {
          if (this.stream !== stream) return;
          if (this.canvas.width !== frame.displayWidth || this.canvas.height !== frame.displayHeight) {
            this.canvas.width = frame.displayWidth;
            this.canvas.height = frame.displayHeight;
          }
          context.drawImage(frame, 0, 0);
        } finally {
          frame.close();
        }
        if (!document.body.dataset.wallpaperEngine) {
          document.body.dataset.wallpaperEngine = 'live';
          this.status.textContent = '';
        }
        if (document.body.classList.contains('economy')) {
          const wait = 100 - (performance.now() - started);
          if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
        }
      }
    } catch (error) {
      if (this.stream !== stream) return;
      this.stop();
      const reason = {
        properties: 'Не удалось применить настройки сцены. Обновите список.',
        missing: 'Сцена недоступна. Выберите другую или обновите список.',
        unavailable: 'Запустите Wallpaper Engine и обновите список сцен.',
        stalled: 'Сцена остановилась. Обновите список для повтора.'
      };
      this.failure = reason[error.message] || 'Захват прерван. Показан обычный фон. Нажмите «Обновить» для повтора.';
      this.status.textContent = this.failure;
    }
  }
}

window.WallpaperEngineBackground = WallpaperEngineBackground;
