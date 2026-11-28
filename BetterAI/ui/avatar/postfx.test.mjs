import test from 'node:test';
import assert from 'node:assert/strict';
import { POSTFX, shouldUseBloom, extractBrightPixel, acesFilmicRgb, compositePremultiplied } from './postfx.mjs';

test('selective bloom runs on own WebGL2 desktop renderer and pauses on battery or hosted mode', () => {
  assert.equal(shouldUseBloom({ ownRenderer: true, onBattery: false, webgl2: true }), true);
  assert.equal(shouldUseBloom({ ownRenderer: false, onBattery: false, webgl2: true }), false);
  assert.equal(shouldUseBloom({ ownRenderer: true, onBattery: true, webgl2: true }), false);
  assert.equal(shouldUseBloom({ ownRenderer: true, onBattery: false, enabled: false, webgl2: true }), false);
  assert.equal(shouldUseBloom({ ownRenderer: true, onBattery: false, webgl2: false }), false);
});

test('HDR bright-pass ignores transparent pixels and normal anime skin while extracting HDR catchlights', () => {
  assert.deepEqual(extractBrightPixel([0, 0, 0, 0]), [0, 0, 0]);
  assert.deepEqual(extractBrightPixel([2.0, 2.0, 2.0, 0]), [0, 0, 0]);
  // Normal lit pale skin (~0.75 linear, below threshold - knee) produces zero bloom so skin & outlines stay sharp
  const skin = extractBrightPixel([0.74, 0.70, 0.72, 1.0], POSTFX.threshold, POSTFX.knee);
  assert.deepEqual(skin, [0, 0, 0]);
  // HDR eye catchlight / star VFX (> threshold) produces positive bloom proportional to color
  const spark = extractBrightPixel([1.65, 1.55, 1.65, 1.0], POSTFX.threshold, POSTFX.knee);
  assert.ok(spark[0] > 0.35 && spark[2] > 0.35 && spark[0] > spark[1]);
});

test('premultiplied ACES composite keeps empty pixels at exact zero and stays fringe-free on dark and white desktops', () => {
  // 1. Fully transparent background with no bloom -> exact [0, 0, 0, 0]
  assert.deepEqual(compositePremultiplied([0, 0, 0, 0], [0, 0, 0]), [0, 0, 0, 0]);

  // 2. Opaque character pixel -> alpha 1, tone-mapped smoothly without hard clipping
  const lit = compositePremultiplied([0.85, 0.78, 0.80, 1.0], [0, 0, 0]);
  assert.equal(lit[3], 1);
  assert.ok(lit[0] > 0.75 && lit[0] < 0.98, `lit skin stays readable without blowing out: ${lit[0]}`);

  // 3. Bloom halo spilling onto transparent pixel outside silhouette: strictly valid premultiplied (0 <= rgb <= a <= 1)
  const halo = compositePremultiplied([0, 0, 0, 0], [0.22, 0.25, 0.36]);
  assert.ok(halo[3] > 0.05 && halo[3] < 0.5);
  for (let i = 0; i < 3; i++) {
    assert.ok(halo[i] >= 0 && halo[i] <= halo[3] + 1e-12, `channel ${i} (${halo[i]}) <= alpha (${halo[3]})`);
  }
  // Composited over a dark desktop (0.1) it brightens; over a pure white desktop (1.0) the peak channel stays at 1.0 (no grey border)
  const overDarkB = halo[2] + 0.1 * (1 - halo[3]);
  const overWhiteB = halo[2] + 1.0 * (1 - halo[3]);
  assert.ok(overDarkB > 0.14, 'glows over dark windows');
  assert.ok(Math.abs(overWhiteB - 1.0) < 1e-6, 'never darkens white windows');

  // Monotonic ACES curve
  assert.ok(acesFilmicRgb([1.4, 1.4, 1.4])[0] > acesFilmicRgb([0.8, 0.8, 0.8])[0]);
});
