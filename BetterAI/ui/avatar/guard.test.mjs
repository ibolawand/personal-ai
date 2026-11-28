import test from 'node:test';
import assert from 'node:assert/strict';
import { pointSegmentDistance, capsuleDepth, armPushAngle } from './guard.mjs';

test('the capsule distance is zero inside the segment and exact at its ends', () => {
  assert.equal(pointSegmentDistance([0.5, 0, 0], [0, 0, 0], [1, 0, 0]), 0);
  assert.ok(Math.abs(pointSegmentDistance([0.5, 0.25, 0], [0, 0, 0], [1, 0, 0]) - 0.25) < 1e-12);
  assert.ok(Math.abs(pointSegmentDistance([0, 0.3, 0], [0, 0, 0], [1, 0, 0]) - 0.3) < 1e-12);
  assert.ok(Math.abs(pointSegmentDistance([-0.2, 0, 0], [0, 0, 0], [1, 0, 0]) - 0.2) < 1e-12);
});

test('depth is the overlap of the two radii and never negative', () => {
  assert.ok(Math.abs(capsuleDepth(0.10, 0.03, 0.12) - 0.01) < 1e-12);
  assert.equal(capsuleDepth(0.10, 0.03, 0.20), 0);
});

test('the push angle grows with depth, has margin, and is capped and finite', () => {
  assert.equal(armPushAngle(0, 0.2), 0);
  assert.equal(armPushAngle(0.02, 0), 0);
  const a = armPushAngle(0.01, 0.2), b = armPushAngle(0.03, 0.2);
  assert.ok(a > 0 && b > a);
  assert.ok(b <= 0.7);
  assert.ok(Number.isFinite(armPushAngle(10, 1e-9)));
});
