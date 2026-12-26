// Workshop labels are plain text. Conditions are data, never JavaScript.
function sceneCondition(condition, values) {
  if (!condition || typeof condition !== 'string') return true;
  return condition.split('||').some(group => group.split('&&').every(term => {
    const match = /^\s*(!?)\s*(\w+)\.value(?:\s*(==|!=|>=|<=|>|<)\s*['"]?([\w.-]+)['"]?)?\s*$/.exec(term);
    if (!match || !Object.hasOwn(values, match[2])) return true;
    const [, negate, key, op, expected] = match;
    const actual = values[key];
    let result;
    switch (op) {
      case '==': result = String(actual) === expected; break;
      case '!=': result = String(actual) !== expected; break;
      case '>': result = Number(actual) > Number(expected); break;
      case '<': result = Number(actual) < Number(expected); break;
      case '>=': result = Number(actual) >= Number(expected); break;
      case '<=': result = Number(actual) <= Number(expected); break;
      default: result = Boolean(actual);
    }
    return negate ? !result : result;
  }));
}

class SceneControls {
  constructor(host, onChange) {
    this.host = host;
    this.onChange = onChange;
    this.panel = document.getElementById('scene-settings');
    this.fields = document.getElementById('scene-fields');
    this.status = document.getElementById('scene-status');
    this.search = document.getElementById('scene-search');
    this.search.addEventListener('input', () => this.filter?.());
    this.rate = document.getElementById('scene-rate');
    this.rate.addEventListener('input', () => this.updateRate());
    this.rate.addEventListener('change', () => this.commit());
    document.getElementById('scene-reset').addEventListener('click', () => {
      this.overrides = {};
      this.rate.value = 100;
      this.updateRate();
      this.render();
      this.commit();
    });
  }

  updateRate() {
    this.rate.closest('label').querySelector('output').value = this.rate.value + '%';
    syncRange(this.rate);
  }

  commit() {
    if (!this.id) return;
    const settings = { rate: this.rate.valueAsNumber, properties: { ...this.overrides } };
    // These controls already show the local edit. Keep them mounted when sync echoes it.
    if (this.definitions) this.signature = JSON.stringify([this.id, settings, this.language]);
    this.onChange(this.id, settings);
  }

  async show(id, settings, language) {
    const signature = JSON.stringify([id, settings, language]);
    if (this.signature === signature) return;
    this.signature = signature;
    const changed = id !== this.id;
    this.id = id;
    this.language = language;
    this.panel.hidden = !id;
    this.fields.replaceChildren();
    this.filter = null;
    if (changed) this.search.value = '';
    this.search.hidden = true;
    this.status.textContent = '';
    this.overrides = { ...settings?.properties };
    this.rate.value = settings?.rate ?? 100;
    this.updateRate();
    if (changed) this.definitions = null;
    if (!id) return;
    try {
      if (!this.definitions) {
        const definitions = await this.host.properties(id);
        if (signature !== this.signature) return;
        this.definitions = definitions || {};
      }
      this.render();
    } catch {
      if (signature === this.signature) this.status.textContent = 'Не удалось прочитать параметры сцены. Обновите список.';
    }
  }

  render() {
    const entries = Object.entries(this.definitions || {}).filter(([, def]) => def && typeof def === 'object')
      .sort((a, b) => (a[1].order ?? a[1].index ?? 0) - (b[1].order ?? b[1].index ?? 0));
    const values = Object.fromEntries(entries.map(([key, def]) => [key, this.overrides[key] ?? def.value]));
    const conditions = [];
    this.filter = () => {
      const query = this.search.value.trim().toLowerCase();
      for (const [label, condition, text] of conditions) {
        label.hidden = !sceneCondition(condition, values) || !text.includes(query);
      }
      for (const heading of this.fields.querySelectorAll('h4')) heading.hidden = Boolean(query);
    };
    const fragment = document.createDocumentFragment();
    let external = false;
    for (const [key, def] of entries) {
      if (!/^[a-z0-9_]{1,96}$/i.test(key) || ['rate','volume','__proto__','constructor','prototype'].includes(key)) continue;
      const title = key === 'schemecolor' ? localizer.value('Цветовая схема', {}, 'text')
        : String(def.text || key).replace(/<[^>]*>|\[\/?(?:b|i|u|color|size|url)[^\]]*\]/gi, '').trim().slice(0, 120);
      if (def.type === 'group') {
        const heading = document.createElement('h4');
        heading.textContent = title;
        fragment.append(heading);
        continue;
      }
      if (!['color','bool','slider','combo','textinput'].includes(def.type)) {
        if (def.type && def.type !== 'text') {
          external = true;
          const note = document.createElement('span');
          note.className = 'hint';
          note.textContent = (title || key) + ' · Wallpaper Engine';
          conditions.push([note, def.condition, (title + ' ' + key).toLowerCase()]);
          fragment.append(note);
        }
        continue;
      }
      const label = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = title || key;
      const field = document.createElement(def.type === 'combo' ? 'select' : 'input');
      field.dataset.sceneProperty = key;
      field.id = 'scene-prop-' + key;
      label.htmlFor = field.id;
      const initial = values[key];
      let read = () => field.value;
      if (def.type === 'bool') {
        label.className = 'check-row setting-check';
        field.type = 'checkbox';
        field.checked = Boolean(initial);
        read = () => field.checked;
        label.append(field, name);
      } else if (def.type === 'slider') {
        label.className = 'transparency-setting';
        field.type = 'range';
        field.min = def.min ?? 0;
        field.max = def.max ?? 100;
        field.step = Number(def.step) > 0 ? def.step : def.fraction ? 10 ** -Math.min(5, def.precision || 2) : 1;
        field.value = initial;
        const output = document.createElement('output');
        output.htmlFor.add(field.id);
        const track = document.createElement('span');
        track.className = 'setting-range';
        track.append(field);
        label.append(name, output, track);
        const preview = () => { output.value = field.value; syncRange(field); };
        field.addEventListener('input', preview);
        preview();
        read = () => field.valueAsNumber;
      } else {
        if (def.type === 'combo') {
          if (!Array.isArray(def.options)) continue;
          for (const item of def.options) {
            if (item?.value != null) field.add(new Option(String(item.label ?? item.value).slice(0,120), item.value));
          }
          field.value = initial;
          read = () => def.options.find(item => String(item?.value) === field.value)?.value;
        } else if (def.type === 'color') {
          label.className = 'scene-color';
          field.type = 'color';
          const channels = String(initial).trim().split(/\s+/);
          field.value = '#' + [0,1,2].map(n => Math.max(0, Math.min(255, Math.round(Number(channels[n] || 0) * 255))).toString(16).padStart(2, '0')).join('');
          read = () => [1,3,5].map(i => (parseInt(field.value.slice(i, i + 2), 16) / 255).toFixed(5)).join(' ');
        } else {
          field.type = 'text';
          field.maxLength = 256;
          field.value = initial ?? '';
        }
        label.append(name, field);
      }
      field.addEventListener('change', () => {
        values[key] = this.overrides[key] = read();
        this.filter();
        this.commit();
      });
      conditions.push([label, def.condition, (title + ' ' + key).toLowerCase()]);
      fragment.append(label);
    }
    this.fields.replaceChildren(fragment);
    this.search.hidden = conditions.length < 15;
    this.filter();
    this.status.textContent = external ? 'Файлы, текстуры и ярлыки настраиваются в Wallpaper Engine.' : '';
  }
}
window.SceneControls = SceneControls;
