(() => {
  const canvas = document.getElementById('winter-snow');
  const ctx = canvas.getContext('2d');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const rail = document.querySelector('.app-rail');
  const launcher = document.getElementById('launcher-screen');
  const selector = '.wallpaper-preview, .log-panel, .panel-section, .instance-card, .modrinth-card, .profile-hero-card, .app input:not([type=hidden]), .auth-card, .app button:not(.custom-select-option, .rail-toggle, .rail-button:not(.active))';
  const visited = new Set();
  let section = '';
  const step = 3;
  const flakes = [], loose = [];
  const frameInterval = 1000 / 60;
  let nextDraw = 0;
  let banks = new WeakMap(), ledges = [], protectedAreas = [];
  let frame = 0, last = 0, dirty = true, hitDirty = true, reduced = false, collapsed = false;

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
    hitDirty = true;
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
      const bank = banks.get(el) || { snow: [], limit: [], figure: { mass: 0, pos: .5 } };
      extendDrift(bank, count, el.matches('button'), fresh || reduced);
      banks.set(el, bank);
      ledges.push({ x: Math.round(left + 10), y: Math.round(top), count, ...bank, sidebar: rail.contains(el) });
    }
    if (ledges.length) visited.add(section);
    for (const el of document.querySelectorAll('#download-banner, .game-launch-buttons, .window-controls, #launch-instance-name, .app input, .app textarea, .custom-select-button, .app-rail, .app button, .app a, .app select, .app [role=button], [role=dialog], dialog')) {
      if (el.offsetWidth) protectedAreas.push(el.getBoundingClientRect());
    }
    for (const bank of ledges) {
      bank.blockers = protectedAreas.filter(r => r.right > bank.x && r.left < bank.x + bank.count * step &&
        r.bottom > bank.y - 46 && r.top < bank.y);
    }
  }

  function dislodge(bank, from, to, lateral = 0) {
    markSnow(bank);
    for (let i = Math.max(0, from); i < Math.min(to, bank.count); i++) {
      const depth = bank.snow[i];
      if (depth && !reduced && loose.length < 160) {
        loose.push({ x: bank.x + i * step, y: bank.y - depth, vx: lateral + Math.random() * 70 - 35,
          vy: -Math.random() * 55, size: Math.min(4, depth + 1), age: 0 });
      }
      bank.snow[i] = 0;
    }
  }

  function markSnow(bank) {
    bank.contour = null;
    bank.hitSnow = null;
    hitDirty = true;
  }

  function drawBank(bank) {
    const {x, y, count, snow} = bank;
    if (!bank.contour) {
      const outline = new Path2D();
      for (let i = 0; i < count;) {
        if (!snow[i]) { i++; continue; }
        const start = i;
        outline.moveTo(x + start * step, y);
        outline.lineTo(x + (start + .5) * step, y - snow[i++]);
        while (i < count && snow[i]) {
          const edge = x + i * step;
          outline.quadraticCurveTo(edge, y - (snow[i - 1] + snow[i]) / 2, edge + step / 2, y - snow[i]);
          i++;
        }
        outline.lineTo(x + i * step, y);
        outline.closePath();
      }
      bank.contour = outline;
    }
    ctx.fill(bank.contour);
  }

  // Drag along a ledge to roll loose snow into three stacked balls.
  function sculpt(bank, i, start) {
    if (bank.count < 18 || bank.y < 62 || i < 0 || i >= bank.count) return;
    const figure = bank.figure;
    if (figure.mass >= 96) return;
    for (let j = Math.max(0, Math.min(start, i) - 3); j <= Math.min(bank.count - 1, Math.max(start, i) + 3); j++) {
      figure.mass = Math.min(96, figure.mass + bank.snow[j]);
      bank.snow[j] = 0;
    }
    figure.pos = i / bank.count;
  }

  function drawFigure({ x, y, count, figure }, dt) {
    if (!figure.mass || count < 18 || y < 62) return;
    if (figure.size !== figure.mass) hitDirty = true;
    figure.size = reduced ? figure.mass : Math.min(figure.mass, (figure.size || 0) + dt * 220);
    const cx = x + Math.max(14, Math.min(count * step - 14, figure.pos * count * step));
    const scale = Math.min(1, (y - 41) / 46);
    ctx.save();
    ctx.translate(cx, y);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -y);
    function dot(dx, dy, r, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx + dx, y - dy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const [offset, radius, threshold] of [[10, 11, 0], [26, 8, 32], [38, 6, 64]]) {
      const r = radius * Math.sqrt(Math.min(1, Math.max(0, figure.size - threshold) / 32));
      if (!r) break;
      dot(0, offset, r, '#9ccfe7');
      dot(-r * .1, offset + r * .12, r * .87, '#f3fcff');
    }
    if (figure.size >= 96) {
      for (const dx of [-2, 2]) dot(dx, 39, 1, '#213346');
      dot(1, 36, 1.5, '#ed8727');
      dot(0, 25, 1.4, '#213346');
      ctx.fillStyle = '#d74455';
      ctx.fillRect(cx - 7, y - 34, 14, 3);
      ctx.fillRect(cx + 3, y - 32, 3, 8);
    }
    ctx.restore();
  }

  function figureShape({ x, y, count, figure }) {
    const cx = x + Math.max(14, Math.min(count * step - 14, figure.pos * count * step));
    const scale = Math.min(1, (y - 41) / 46);
    return [[10, 11, 0], [26, 8, 32], [38, 6, 64]].map(([offset, radius, threshold]) => ({
      cx, cy: y - offset * scale,
      r: radius * scale * Math.sqrt(Math.min(1, Math.max(0, (figure.size || 0) - threshold) / 32))
    }));
  }

  const svgNS = 'http://www.w3.org/2000/svg';
  const surface = document.createElementNS(svgNS, 'svg');
  const hitPath = document.createElementNS(svgNS, 'path');
  surface.setAttribute('aria-hidden', 'true');
  Object.assign(surface.style, {
    position: 'fixed', inset: '0', width: '100%', height: '100%', zIndex: '170', pointerEvents: 'none'
  });
  hitPath.setAttribute('fill', 'transparent');
  hitPath.style.stroke = 'none'; // Global SVG outlines must not expose the hit grid.
  hitPath.style.pointerEvents = 'fill';
  hitPath.style.cursor = 'grab';
  surface.append(hitPath);
  let drag, hitRegions = [], hitGeometry = '';

  function syncHits() {
    hitDirty = false;
    const regions = [];
    const paths = [];

    if (!reduced) {
      for (const bank of ledges) {
        const available = (x, y, width, height) => !bank.blockers.some(rect =>
          x < rect.right && y < rect.bottom && x + width > rect.left && y + height > rect.top);
        if (!bank.hitSnow) {
          const bankRegions = [], pieces = [];
          for (let i = 0; i < bank.count; i++) {
            const depth = bank.snow[i];
            const x = bank.x + i * step;
            if (depth < 1 || !available(x, bank.y - depth, step, depth)) continue;
            bankRegions.push({ bank, i, x, y: bank.y - depth, depth });
            pieces.push(`M${x},${bank.y - depth}h${step}v${depth}h-${step}z`);
          }
          bank.hitSnow = { regions: bankRegions, path: pieces.join('') };
        }
        for (const region of bank.hitSnow.regions) regions.push(region);
        paths.push(bank.hitSnow.path);
        if (!bank.figure.mass) continue;
        for (const { cx, cy, r } of figureShape(bank)) {
          if (r < 1 || !available(cx - r, cy - r, 2 * r, 2 * r)) continue;
          regions.push({ bank, cx, cy, r });
          paths.push(`M${cx-r},${cy}a${r},${r} 0 1 1 ${2*r},0a${r},${r} 0 1 1 ${-2*r},0z`);
        }
      }
    }
    hitRegions = regions;
    const next = paths.join('');
    if (next !== hitGeometry) {
      hitGeometry = next;
      hitPath.setAttribute('d', next);
    }
  }

  surface.addEventListener('pointerdown', event => {
    if (reduced || drag || event.button !== 0 || !event.isPrimary) return;
    const { clientX: x, clientY: y } = event;
    const figure = hitRegions.find(region => region.r &&
      Math.hypot(x - region.cx, y - region.cy) <= region.r);
    if (figure) {
      const { bank } = figure;
      for (const { cx, cy, r } of figureShape(bank)) {
        for (let n = 0; n < r && loose.length < 160; n++) {
          loose.push({ x: cx + (Math.random() - .5) * r, y: cy, vx: (Math.random() - .5) * 190,
            vy: -25 - Math.random() * 100, size: 1.5 + Math.random() * 2, age: 0 });
        }
      }
      bank.figure.mass = bank.figure.size = 0;
      hitDirty = true;
      return;
    }
    const snow = hitRegions.find(region => region.depth && x >= region.x && x < region.x + step &&
      y >= region.y && y <= region.y + region.depth);
    if (!snow) return;
    event.preventDefault();
    surface.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, figure: snow.bank.figure, i: snow.i };
  });

  surface.addEventListener('pointermove', event => {
    if (!drag && !event.buttons && event.movementX && !reduced) {
      const {clientX:x,clientY:y}=event;
      const patch=hitRegions.find(p=>p.depth && x>=p.x && x<p.x+step && y>=p.y && y<p.y+p.depth);
      if (patch) {
        const {bank,i}=patch, next=i+Math.sign(event.movementX)*2;
        if (next>=0 && next<bank.count && bank.snow[i]>1 && bank.snow[next]<bank.limit[next]) {
          bank.snow[i]--;
          bank.snow[next]++;
          markSnow(bank);
        }
      }
      return;
    }
    if (!drag || drag.id !== event.pointerId || !(event.buttons & 1)) return;
    const bank = ledges.find(item => item.figure === drag.figure);
    if (!bank || Math.abs(event.clientY - bank.y) > 24) return;
    const i = Math.max(0, Math.min(bank.count - 1, Math.floor((event.clientX - bank.x) / step)));
    if (i === drag.i) return;
    const direction = Math.sign(i - drag.i);
    let start = Math.abs(i - drag.i) > 32 ? i - direction : drag.i;
    while (start !== i) {
      start += direction;
      const push = Math.min(1, bank.snow[start]);
      const next = start + direction * 3;
      if (push && next >= 0 && next < bank.count && bank.snow[next] < bank.limit[next]) {
        bank.snow[start] -= push;
        bank.snow[next] += push;
      } else if (push) {
        dislodge(bank, start, start + 1, direction * 115);
      }
    }
    sculpt(bank, i, Math.abs(i - drag.i) > 32 ? i : drag.i);
    drag.i = i;
    markSnow(bank);
  });

  function endDrag(event) {
    if (drag && (!event || event.pointerId === drag.id)) {
      const { id } = drag;
      drag = null;
      if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    }
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(name, endDrag);

  function settle(flake, previousY) {
    for (const bank of ledges) {
      const { x, y, snow, count, limit } = bank;
      const i = Math.floor((flake.x - x) / step);
      if (i < 0 || i >= count || previousY >= y - snow[i] || flake.y < y - snow[i]) continue;
      // Let some snow blow past the upper cards and reach lower sections.
      if (snow[i] >= limit[i] || Math.random() > .55) continue;
      for (let j = Math.max(0, i - 2); j <= Math.min(count - 1, i + 2); j++) {
        snow[j] = Math.min(limit[j], snow[j] + (i === j ? 2 : 1));
      }
      markSnow(bank);
      return true;
    }
    return false;
  }

  function draw(now) {
    frame = 0;
    if (!reduced) frame = requestAnimationFrame(draw);
    if (!reduced && now + .75 < nextDraw) return;
    nextDraw = !nextDraw || now - nextDraw > frameInterval ? now + frameInterval : nextDraw + frameInterval;
    const dt = reduced || !last ? 0 : Math.min(.05, (now - last) / 1000);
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
    }
    for (let layer = 0; layer < 4; layer++) {
      ctx.globalAlpha = .28 + layer * .12;
      ctx.beginPath();
      for (const f of flakes) {
        if (f.layer !== layer) continue;
        ctx.moveTo(f.x + f.size, f.y);
        ctx.arc(f.x, f.y, f.size, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = .85;
    for (const bank of ledges) drawBank(bank);
    for (let i = loose.length - 1; i >= 0; i--) {
      const f = loose[i];
      f.age += dt;
      if (f.age >= 1.2) { loose.splice(i, 1); continue; }
      f.vy += 520 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      ctx.globalAlpha = .9 * (1 - f.age / 1.2);
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.size / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const bank of ledges) drawFigure(bank, dt);
    if (hitDirty) syncHits();
    for (const rect of protectedAreas) ctx.clearRect(rect.left, rect.top, rect.width, rect.height);
  }

  function invalidate() {
    dirty = true;
    if (canvas.width && !frame) frame = requestAnimationFrame(draw);
  }

  function resize() {
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(4000000 / (innerWidth * innerHeight)));
    canvas.width = Math.round(innerWidth * scale);
    canvas.height = Math.round(innerHeight * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    flakes.length = 0;
    const count = Math.min(460, Math.ceil(innerWidth * innerHeight / 4600));
    for (let i = 0; i < count; i++) {
      const depth = Math.random();
      flakes.push({ x: Math.random() * innerWidth, y: Math.random() * innerHeight,
        speed: 28 + depth * 58, phase: Math.random() * 6.28, size: .45 + depth * 1.1,
        layer: Math.floor(depth * 4) });
    }
    invalidate();
  }

  const layout = new MutationObserver(invalidate);
  const sizes = new ResizeObserver(invalidate);
  function sync() {
    const body = document.body;
    const enabled = body.dataset.season === 'winter' && body.dataset.snowSpeed !== '0' &&
      !body.classList.contains('economy') && body.dataset.gameRunning !== 'true' && !document.hidden && body.dataset.windowHidden !== 'true';
    if (!enabled) {
      if (!canvas.width && !frame) return;
      last = nextDraw = 0;
      cancelAnimationFrame(frame);
      frame = canvas.width = canvas.height = 0;
      endDrag();
      surface.remove();
      hitRegions = [];
      hitGeometry = '';
      hitPath.removeAttribute('d');
      ledges = [];
      loose.length = flakes.length = 0;
      banks = new WeakMap();
      visited.clear();
      layout.disconnect();
      sizes.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('scroll', invalidate, true);
      document.removeEventListener('animationend', invalidate, true);
      return;
    }
    reduced = motion.matches || body.classList.contains('reduce-motion');
    if (reduced) { loose.length = 0; endDrag(); }
    const next = body.classList.contains('sidebar-collapsed');
    if (next && !collapsed) {
      for (const bank of ledges) if (bank.sidebar) dislodge(bank, 0, bank.count);
    }
    collapsed = next;
    if (!canvas.width) {
      canvas.after(surface);
      resize();
      layout.observe(document.querySelector('.app'), { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      layout.observe(document.getElementById('download-banner'), { attributes: true, attributeFilter: ['hidden'] });
      sizes.observe(rail);
      window.addEventListener('resize', resize);
      document.addEventListener('scroll', invalidate, true);
      document.addEventListener('animationend', invalidate, true);
    }
    invalidate();
  }
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['data-season', 'data-snow-speed', 'data-game-running', 'class', 'data-window-hidden'] });
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
})();
