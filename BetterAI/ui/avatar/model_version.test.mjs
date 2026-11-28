import test from 'node:test';
import assert from 'node:assert/strict';
import { vrmFlip, isVrm1 } from './model_version.mjs';

test('VRM 0.x is turned round, so its local X/Z bends are mirrored; VRM 1.0 is not', () => {
  assert.equal(vrmFlip('0'), -1);
  assert.equal(vrmFlip('1'), 1);
  assert.equal(vrmFlip(undefined), 1);
  assert.equal(isVrm1('0'), false);
  assert.equal(isVrm1('1'), true);
});
