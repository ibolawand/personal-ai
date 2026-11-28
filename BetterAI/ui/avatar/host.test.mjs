import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostConfig } from './host.mjs';

test('no host: the overlay page as today', () => {
  assert.deepEqual(hostConfig(undefined), { hosted: false, ownRenderer: true, ownLights: true, ownLoop: true, pxPerUnit: 400, base: './' });
});

test('a host: her rig goes into its stage, nothing of her own', () => {
  const c = hostConfig({ scene: {}, camera: {}, stage: {}, base: 'assets/aria/' });
  assert.equal(c.hosted, true);
  assert.equal(c.ownRenderer, false);
  assert.equal(c.ownLights, false);
  assert.equal(c.ownLoop, false);
  assert.equal(c.pxPerUnit, 1000);
  assert.equal(c.base, 'assets/aria/');
});

test('a host can set its own scale', () => {
  assert.equal(hostConfig({ scene: {}, camera: {}, stage: {}, base: 'a/', pxPerUnit: 250 }).pxPerUnit, 250);
});

test('a host without a stage is refused', () => {
  assert.throws(() => hostConfig({ scene: {}, camera: {} }), /stage/);
});

test('a host base gets a trailing slash', () => {
  assert.equal(hostConfig({ scene: {}, camera: {}, stage: {}, base: 'assets/aria' }).base, 'assets/aria/');
});
