(() => {
  const canvas = document.getElementById('winter-snow');
  const ctx = canvas.getContext('2d');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const rail = document.querySelector('.app-rail');
  const launcher = document.getElementById('launcher-screen');
  const selector = '.wallpaper-preview, .log-panel, .panel-section, .instance-card, .modrinth-card, .profile-hero-card, .auth-card, .app button:not(.custom-select-option, .rail-toggle, .rail-button:not(.active))';
  const visited = new Set();
  let section = '';
  const step = 3;
  const flakes = [], loose = [];
  let banks = new WeakMap(), ledges = [], protectedAreas = [];
  let frame = 0, last = 0, dirty = true, reduced = false, collapsed = false;

  // Keep the contour separate from the current depth, including after a brush or resize.
  function extendDrift(bank, count, button, seed) {
    while (bank.limit.length < count) {
      const span = button ? 6 + Math.floor(Math.random() * 10) : 12 + Math.floor(Math.random() * 24);
      const peak = button ? 2 + Math.random() * 3 : 5 + Math.random() * 5;
      const crest = .3 + Math.random() * .4;
      for (let j = 0; j < span; j++) {
        const t = (j + .5) / span;
        const slope = t < crest ? t / crest : (1 - t) / (1 - crest);
        const depth = Math.round(1 + (peak - 1) * (.5 - .5 * Math.cos(Math.PI * slope)) + .7 * (Math.random() - .5));
        bank.limit.push(depth);
        bank.snow.push(seed ? Math.floor(depth * .65) : 0);
      }
    }
  }

  function measure() {
    dirty = false;
    const activeTab = launcher.querySelector('[data-section-panel]:not(.hidden) :is([data-settings-tab], [data-content-tab], [data-creation-tab]).active');
    const next = launcher.dataset.activeSection + '/' + (activeTab?.getAttribute('data-settings-tab') ||
      activeTab?.getAttribute('data-content-tab') || activeTab?.getAttribute('data-creation-tab') || '');
    if (section !== next) {
      for (const bank of ledges) {
        // Sample the old snow so a large panel does not obscure the new view.
        for (let i = 0; i < bank.count; i += 5) dislodge(bank, i, i + 1);
      }
      banks = new WeakMap();
      section = next;
    }
    const fresh = !visited.has(section);
    ledges = [];
    protectedAreas = [];
    for (const el of document.querySelectorAll(selector)) {
      const { left, top, width } = el.getBoundingClientRect();
      if (width < 32 || top < 45 || top > innerHeight || el.closest('.game-launch-buttons')) continue;
      // Ignore cards clipped by scroll containers or covered by a dialog.
      if (!el.contains(document.elementFromPoint(left + width / 2, top + 2))) continue;
      const count = Math.floor((width - 20) / step);
      const bank = banks.get(el) || { snow: [], limit: [] };
      extendDrift(bank, count, el.matches('button'), fresh || reduced);
      banks.set(el, bank);
      ledges.push({ x: Math.round(left + 10), y: Math.round(top), count, ...bank, sidebar: rail.contains(el) });
    }
    if (ledges.length) visited.add(section);
    for (const el of document.querySelectorAll('#download-banner, .game-launch-buttons, .window-controls, #launch-instance-name')) {
      if (el.offsetWidth) protectedAreas.push(el.getBoundingClientRect());
    }
  }

  function dislodge(bank, from, to) {
    for (let i = Math.max(0, from); i < Math.min(to, bank.count); i++) {
      const depth = bank.snow[i];
      if (depth && !reduced && loose.length < 160) {
        loose.push({ x: bank.x + i * step, y: bank.y - depth, vx: Math.random() * 90 - 45,
          vy: -Math.random() * 55, size: Math.min(4, depth + 1), age: 0 });
      }
      bank.snow[i] = 0;
    }
  }

  let previousPointer;
  function brush(event) {
    if (!canvas.width || reduced) return;
    const previous = previousPointer && event.timeStamp - previousPointer.timeStamp < 90 ? previousPointer : event;
    previousPointer = event;
    for (const bank of ledges) {
      if (Math.abs(event.clientY - bank.y) > 14) continue;
      const i = Math.floor((event.clientX - bank.x) / step);
      const start = Math.abs(previous.clientY - bank.y) <= 14 ? Math.floor((previous.clientX - bank.x) / step) : i;
      dislodge(bank, Math.min(i, start) - 4, Math.max(i, start) + 5);
    }
  }

  function settle(flake, previousY) {
    for (const { x, y, snow, count, limit } of ledges) {
      const i = Math.floor((flake.x - x) / step);
      if (i < 0 || i >= count || previousY >= y - snow[i] || flake.y < y - snow[i]) continue;
      // Let some snow blow past the upper cards and reach lower sections.
      if (snow[i] >= limit[i] || Math.random() > .55) continue;
      for (let j = Math.max(0, i - 2); j <= Math.min(count - 1, i + 2); j++) {
        snow[j] = Math.min(limit[j], snow[j] + (i === j ? 2 : 1));
      }
      return true;
    }
    return false;
  }

  function draw(now) {
    frame = 0;
    if (!reduced) frame = requestAnimationFrame(draw);
    if (!dirty && now - last < (document.body.classList.contains('economy') ? 66 : 32)) return;
    const dt = reduced ? 0 : Math.min(.08, (now - last) / 1000);
    last = now;
    if (dirty) measure();
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.fillStyle = '#e0f6ff';
    const travel = dt * Number(document.body.dataset.snowSpeed || 100) / 100;
    for (const f of flakes) {
      const prev = f.y;
      f.y += travel * f.speed;
      f.x += travel * (6 + 17 * Math.sin(now / 1300 + f.phase));
      if (f.y > innerHeight || settle(f, prev)) {
        f.y = -3;
        f.x = Math.random() * innerWidth;
      }
      ctx.globalAlpha = f.alpha;
      ctx.fillRect(Math.round(f.x), Math.round(f.y), f.size, f.size);
    }
    ctx.globalAlpha = .85;
    for (const { x, y, count, snow } of ledges) {
      for (let i = 0; i < count; i++) {
        if (snow[i]) ctx.fillRect(x + i * step, y - snow[i], step, snow[i] + 1);
      }
    }
    for (let i = loose.length - 1; i >= 0; i--) {
      const f = loose[i];
      f.age += dt;
      if (f.age >= 1.2) { loose.splice(i, 1); continue; }
      f.vy += 520 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      ctx.globalAlpha = .9 * (1 - f.age / 1.2);
      ctx.fillRect(Math.round(f.x), Math.round(f.y), f.size, f.size);
    }
    for (const rect of protectedAreas) ctx.clearRect(rect.left, rect.top, rect.width, rect.height);
  }

  function invalidate() {
    dirty = true;
    if (canvas.width && !frame) frame = requestAnimationFrame(draw);
  }

  function resize() {
    const scale = Math.min(devicePixelRatio, 1.5, Math.sqrt(2400000 / (innerWidth * innerHeight)));
    canvas.width = Math.round(innerWidth * scale);
    canvas.height = Math.round(innerHeight * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    flakes.length = 0;
    const count = Math.min(460, Math.ceil(innerWidth * innerHeight / 4600));
    for (let i = 0; i < count; i++) {
      const depth = Math.random();
      flakes.push({ x: Math.random() * innerWidth, y: Math.random() * innerHeight,
        speed: 28 + depth * 58, phase: Math.random() * 6.28, size: depth > .92 ? 3 : depth > .4 ? 2 : 1,
        alpha: .25 + depth * .45 });
    }
    invalidate();
  }

  const layout = new MutationObserver(invalidate);
  const sizes = new ResizeObserver(invalidate);
  function sync() {
    const body = document.body;
    const enabled = body.dataset.theme === 'winter' && !document.hidden && body.dataset.windowHidden !== 'true';
    if (!enabled) {
      if (!canvas.width && !frame) return;
      cancelAnimationFrame(frame);
      frame = canvas.width = canvas.height = 0;
      ledges = [];
      loose.length = flakes.length = 0;
      banks = new WeakMap();
      visited.clear();
      layout.disconnect();
      sizes.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('scroll', invalidate, true);
      document.removeEventListener('animationend', invalidate, true);
      document.removeEventListener('pointermove', brush);
      return;
    }
    reduced = motion.matches || body.classList.contains('reduce-motion');
    if (reduced) loose.length = 0;
    const next = body.classList.contains('sidebar-collapsed');
    if (next && !collapsed) {
      for (const bank of ledges) if (bank.sidebar) dislodge(bank, 0, bank.count);
    }
    collapsed = next;
    if (!canvas.width) {
      resize();
      layout.observe(document.querySelector('.app'), { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      layout.observe(document.getElementById('download-banner'), { attributes: true, attributeFilter: ['hidden'] });
      sizes.observe(rail);
      window.addEventListener('resize', resize);
      document.addEventListener('scroll', invalidate, true);
      document.addEventListener('animationend', invalidate, true);
      document.addEventListener('pointermove', brush);
    }
    invalidate();
  }
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'class', 'data-window-hidden'] });
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
})();
