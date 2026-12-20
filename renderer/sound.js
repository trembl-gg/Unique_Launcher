class LauncherSound {
  constructor(save) {
    this.clicks = document.getElementById('click-sounds');
    this.clickVolume = document.getElementById('click-volume');
    this.videoVolume = document.getElementById('video-volume');
    this.videoMuted = document.getElementById('video-muted');
    this.status = document.getElementById('click-sound-status');
    this.active = new Set();
    const persist = () => save({
      clicks: this.clicks.checked, clickVolume: this.clickVolume.valueAsNumber,
      videoMuted: this.videoMuted.checked, videoVolume: this.videoVolume.valueAsNumber
    });
    this.clicks.addEventListener('change', () => {
      if (!this.clicks.checked) { this.retryAfter = 0; this.stop(); this.status.textContent = ''; }
      persist();
    });
    this.clickVolume.addEventListener('input', () => this.update());
    this.clickVolume.addEventListener('change', () => { persist(); void this.play(); });
    this.videoMuted.addEventListener('change', () => { updateWallpaperPlayback(); persist(); });
    this.videoVolume.addEventListener('input', () => {
      this.videoMuted.checked = this.videoVolume.valueAsNumber === 0;
      this.update(); updateWallpaperPlayback();
    });
    this.videoVolume.addEventListener('change', persist);
    document.addEventListener('click', event => {
      if (!event.isTrusted || !this.clicks.checked) return;
      // Label activation also emits a click on its input. Count that one only.
      const target = event.target.closest?.('button, input[type=checkbox], input[type=radio], [role=switch]');
      if (target && !target.matches(':disabled, [aria-disabled=true]')) void this.play();
    }, true);
    document.addEventListener('visibilitychange', () => { if (launcherHidden()) this.stop(); });
    window.addEventListener('pagehide', () => this.stop());
  }

  configure(settings) {
    this.clicks.checked = settings?.clicks === true;
    this.clickVolume.value = settings?.clickVolume ?? 35;
    this.videoVolume.value = settings?.videoVolume ?? 30;
    this.videoMuted.checked = settings?.videoMuted !== false;
    this.update();
    if (!this.clicks.checked) { this.stop(); this.status.textContent = ''; }
  }

  update() {
    for (const input of [this.clickVolume, this.videoVolume]) {
      input.closest('label').querySelector('output').value = input.value + '%';
      syncRange(input);
    }
    if (this.gain) this.gain.gain.value = this.clickVolume.valueAsNumber / 100;
  }

  stop() {
    this.serial = (this.serial || 0) + 1;
    for (const source of this.active) source.stop();
    this.active.clear();
    if (this.context) void this.context.close().catch(() => {});
    this.context = this.gain = null;
  }

  async play() {
    if (!this.clicks.checked || !this.clickVolume.valueAsNumber || launcherHidden() || Date.now() < this.retryAfter) return;
    const serial = this.serial = (this.serial || 0) + 1;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.gain = this.context.createGain();
        this.gain.connect(this.context.destination);
        this.update();
      }
      const ctx = this.context;
      if (ctx.state === 'suspended') await ctx.resume();
      if (ctx !== this.context) return;
      this.buffer ??= window.api.minecraftClick().then(data => {
        if (!data) throw Error('missing');
        return ctx.decodeAudioData(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer);
      }).catch(error => { this.buffer = null; throw error; });
      const buffer = await this.buffer;
      if (serial !== this.serial || ctx !== this.context || launcherHidden()) return;
      this.status.textContent = '';
      if (this.active.size >= 4) this.active.values().next().value.stop();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.gain);
      source.onended = () => { this.active.delete(source); source.disconnect(); };
      this.active.add(source);
      source.start();
    } catch {
      if (serial !== this.serial) return;
      this.stop();
      this.retryAfter = Date.now() + 15000;
      this.status.textContent = 'Не удалось загрузить звук Minecraft. Проверьте подключение и повторите попытку.';
    }
  }
}
window.LauncherSound = LauncherSound;
