import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipPath } from './clip.mjs';

test('nothing to keep or cut: no clip', () => {
  assert.equal(clipPath(300, 400, null, null), '');
});

test('only a covering app: the old cut-out (her whole box minus what covers her)', () => {
  assert.equal(clipPath(300, 400, null, { left: 10, top: 20, right: 110, bottom: 220 }),
    'path(evenodd, "M0 0 H300 V400 H0 Z M10 20 H110 V220 H10 Z")');
});

test('inside an app: only the part of her box inside its window shows', () => {
  assert.equal(clipPath(300, 400, { left: 0, top: 50, right: 250, bottom: 400 }, null),
    'path("M0 50 H250 V400 H0 Z")');
});

test('inside an app with another window over part of it: that part is cut out too', () => {
  assert.equal(clipPath(300, 400, { left: 0, top: 50, right: 250, bottom: 400 }, { left: 200, top: 0, right: 300, bottom: 100 }),
    'path(evenodd, "M0 50 H250 V400 H0 Z M200 50 H250 V100 H200 Z")');     // (only the covered part of the window)
});

test('a cover entirely outside the window cuts nothing', () => {
  assert.equal(clipPath(300, 400, { left: 0, top: 50, right: 250, bottom: 400 }, { left: 260, top: 0, right: 300, bottom: 40 }),
    'path("M0 50 H250 V400 H0 Z")');
});

test('a keep rectangle is kept inside her box', () => {
  assert.equal(clipPath(300, 400, { left: -50, top: -10, right: 900, bottom: 900 }, null),
    'path("M0 0 H300 V400 H0 Z")');
});
