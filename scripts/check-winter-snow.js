const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const element = () => ({
  style: {}, listeners: new Map(), attributes: {},
  addEventListener(name, callback) { this.listeners.set(name, callback); },
  removeEventListener(name) { this.listeners.delete(name); },
  setAttribute(name, value) { this.attributes[name] = value; },
  removeAttribute(name) { delete this.attributes[name]; },
  append(child) { this.child = child; },
  remove() { this.removed = true; },
  setPointerCapture(id) { this.captured = id; },
  hasPointerCapture(id) { return this.captured === id; },
  releasePointerCapture() { this.captured = undefined; }
});
const canvas = Object.assign(element(), {
  width: 0, height: 0,
  getContext: () => new Proxy({}, { get: () => () => {} }),
  after(surface) { this.surface = surface; }
});
const ledge = {
  getBoundingClientRect: () => ({ left: 10, top: 160, width: 400 }),
  contains: () => true,
  closest: () => null,
  matches: () => false
};
const protectedButton = {
  offsetWidth: 30,
  getBoundingClientRect: () => ({ left: 40, top: 100, right: 70, bottom: 180 })
};
const body = { dataset: { season: 'winter' }, classList: { contains: () => false } };
const document = Object.assign(element(), {
  body,
  getElementById: id => id === 'winter-snow' ? canvas : { dataset: {}, querySelector: () => null },
  querySelector: () => ({ contains: () => false }),
  querySelectorAll: query => query.startsWith('#download-banner') ? [protectedButton] : [ledge],
  elementFromPoint: () => ledge,
  createElementNS: element
});
const deterministicMath = Object.create(Math);
deterministicMath.random = () => .8;
let draw, id = 0;
const callbacks = [];
class Observer {
  constructor(callback) { callbacks.push(callback); }
  observe() {}
  disconnect() {}
}
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../renderer/winter-snow.js'), 'utf8'), {
  Path2D: class { moveTo() {} lineTo() {} quadraticCurveTo() {} closePath() {} },
  document, window: element(), matchMedia: element, Math: deterministicMath,
  MutationObserver: Observer, ResizeObserver: Observer, innerWidth: 500, innerHeight: 300, devicePixelRatio: 1.75,
  requestAnimationFrame(callback) { draw = callback; return ++id; },
  cancelAnimationFrame() {}
});
draw(40);
assert.equal(canvas.width, 875);
assert.equal(canvas.height, 525);
const surface = canvas.surface;
const pointer = (type, x, y, button = 0) => {
  const event = { clientX: x, clientY: y, button, buttons: 1, isPrimary: true, pointerId: 1,
    preventDefault() { this.prevented = true; } };
  surface.listeners.get(type)(event);
  return event;
};
assert.equal(document.listeners.has('pointermove'), false);
assert.match(surface.child.attributes.d, /M\d+,\d+h3v/);
assert.equal(pointer('pointerdown', 60, 159).prevented, undefined);
assert.equal(pointer('pointerdown', 157, 159, 2).prevented, undefined);
assert.equal(pointer('pointerdown', 157, 101).prevented, undefined);
assert.equal(pointer('pointerdown', 157, 159).prevented, true);
assert.equal(surface.captured, 1);
pointer('pointermove', 220, 159);
pointer('pointerup', 220, 159);
assert.equal(surface.captured, undefined);
for (let time = 55; time <= 655; time += 15) draw(time);
assert.match(surface.child.attributes.d, /a\d/);
pointer('pointerdown', 218, 150);
draw(680);
assert.doesNotMatch(surface.child.attributes.d, /a\d/);
pointer('pointerdown', 157, 159);
body.dataset.gameRunning = 'true';
callbacks.at(-1)();
assert.equal(canvas.width, 0);
assert.equal(surface.removed, true);
assert.equal(surface.captured, undefined);
console.log('PASS local snow hit regions, protected controls, sculpture, break-up and game suspension');
