import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// Exercise the page's host callbacks without WebGL, using their actual bodies: the window.aria methods (avatar.js),
// ending a hide (frame_behaviour.mjs) and what of her box shows (world.mjs applyClip, clip.mjs).
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const page = read('./avatar.js');
function callbacks() {
  const context = createContext({
    window: { innerWidth: 300, innerHeight: 520 }, canvas: { style: {} },
    her: { walk: null, jumping: null, perched: { low: true }, keepRect: null, coverRect: null },
    hide: { id: 7 }, visit: null, stageX: 0, stageY: 0, pxPerUnit: 400, t: 1,
  });
  const end = read('./frame_behaviour.mjs').match(/^function endHide\(\) \{[\s\S]*?^\}/m)[0];
  const clip = read('./clip.mjs').replace(/^export /m, '');
  const apply = read('./world.mjs').match(/^function applyClip\(\) \{[\s\S]*?^\}/m)[0];
  const methods = ['setCover', 'setClip', 'stopTrip', 'unhide'].map(name =>
    page.match(new RegExp(`^  ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^  \\},`, 'm'))[0]);
  runInContext(`${clip}\n${apply}\n${end}\nwindow.aria = {${methods.join('\n')}};`, context);
  return context;
}
const cover = { left: 0, top: 260, right: 300, bottom: 520 };

test('ending a hide clears the lower-body cut and rejects a late cover', () => {
  for (const method of ['stopTrip', 'unhide']) {
    const c = callbacks();
    c.window.aria.setCover(cover);
    assert.match(c.canvas.style.clipPath, /evenodd/);
    c.window.aria[method]();
    assert.equal(c.canvas.style.clipPath, '');
    assert.equal(c.window.ariaBehind, null);
    c.window.aria.setCover(cover);
    assert.equal(c.canvas.style.clipPath, '');
    if (method === 'stopTrip') assert.equal(c.her.perched, null);
  }
});

test('the host can clear a cover while hiding, and malformed covers cannot hide her', () => {
  const c = callbacks();
  for (const invalid of [null, { ...cover, bottom: NaN }]) {
    c.window.aria.setCover(cover);
    assert.ok(c.canvas.style.clipPath);
    c.window.aria.setCover(invalid);
    assert.equal(c.canvas.style.clipPath, '');
  }
});

test('a screen change can cancel a panel jump and discard its lower-body cover', () => {
  const c = callbacks();
  c.window.aria.setCover(cover);
  c.her.jumping = { id: 12, base: 0 };
  c.stageY = -0.5;
  c.window.aria.stopTrip();
  assert.equal(c.her.jumping, null);
  assert.equal(c.her.perched, null);
  assert.equal(c.canvas.style.clipPath, '');
  assert.deepEqual(Array.from(c.window.ariaTravel), [12, 0, false, 200]);
  c.window.aria.setCover(cover);
  assert.equal(c.canvas.style.clipPath, '', 'a delayed cover cannot crop her after relocation');
});

test('inside an app her clip stays when a cover comes and goes', () => {
  const c = callbacks();
  c.window.aria.setClip({ left: 0, top: 40, right: 280, bottom: 520 });
  assert.equal(c.canvas.style.clipPath, 'path("M0 40 H280 V520 H0 Z")');
  c.window.aria.setCover(cover);
  assert.equal(c.canvas.style.clipPath, 'path(evenodd, "M0 40 H280 V520 H0 Z M0 260 H280 V520 H0 Z")');
  c.window.aria.unhide();
  assert.equal(c.canvas.style.clipPath, 'path("M0 40 H280 V520 H0 Z")');
  c.window.aria.setClip(null);
  assert.equal(c.canvas.style.clipPath, '');
});
