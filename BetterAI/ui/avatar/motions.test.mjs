// The pure parts of her motion clips (motions.mjs): which frame a time falls on, and that the bone map is whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { frameAt, RIGS, PARENT, MOVED, SOURCES, MASKS, STANCE, walkTime } from './motions.mjs';
import { BONES } from './logic.mjs';

test('a clip loops: time past its end comes round to the start, and in between frames is a share', () => {
  assert.deepEqual(frameAt(0, 30), [0, 1, 0]);
  const [i, j, k] = frameAt(0.5 + 1 / 60, 30);
  assert.equal(i, 15); assert.equal(j, 16); assert.ok(Math.abs(k - 0.5) < 1e-6);
  assert.deepEqual(frameAt(29.5 / 30, 30).slice(0, 2), [29, 0]);           // the last frame blends into the first
  assert.deepEqual(frameAt(-1 / 30, 30).slice(0, 2), [29, 0]);
});

test('every bone her code moves gets the clip, and every bone has its parent in the map', () => {
  for (const rig of Object.values(RIGS)) {
    for (const b of BONES) assert.ok(rig[b], b);
    for (const b of MOVED) assert.ok(rig[b], b);
    assert.ok(rig.toes);
  }
  for (const b of BONES) assert.ok(MOVED.includes(b), b);
  assert.equal(PARENT.hips, undefined);
  const keys = SOURCES.flatMap(s => Object.keys(s.clips));
  for (const k of ['sit', 'sitTalk', 'stand', 'jumpLoop', 'dance', 'walk']) assert.ok(keys.includes(k), k);
  // standing, the clip moves all of her, legs too: only its hips over her own stance made her stand crooked
  for (const b of ['hips', 'spine', 'leftUpperLeg', 'rightLowerLeg', 'leftFoot', 'leftUpperArm']) assert.equal(MASKS.stand[b], 1, b);
  assert.ok(MASKS.stand.head < 1 && MASKS.stand.neck < 1);           // where she looks stays hers
  // talking she keeps the standing clip; the looping talking clip waved her hands at her chin
  assert.ok(!keys.includes('standTalk'));
  const clipsJs = readFileSync(new URL('./frame_attention.mjs', import.meta.url), 'utf8');   // (stepClips)
  assert.ok(/\['stand', clipClock, standClipW, 'stand'\]/.test(clipsJs) && !/standTalk/.test(clipsJs));
  // the stance is narrowed, never widened, and turned to face her viewer
  assert.ok(STANCE.stand.wide > 0 && STANCE.stand.wide < 1 && STANCE.stand.step > 0 && STANCE.stand.step < 1);
});

test('sitting moves only her body above the hips; walking moves all of her including her hips', () => {
  for (const leg of ['leftUpperLeg', 'rightLowerLeg', 'leftFoot']) {
    assert.ok(!MASKS.sit[leg]);
    assert.equal(MASKS.full[leg], 1);
  }
  assert.ok(!MASKS.sit.hips && MASKS.full.hips && MASKS.sit.chest && MASKS.sit.leftHand);
});

test('a walk clip follows her steps: her left leg forward (phase π/2) is the clip\'s left leg forward', () => {
  const clip = { duration: 1.2, lead: 0.3, cycles: 1 };
  assert.ok(Math.abs(walkTime(Math.PI / 2, clip) - 0.3) < 1e-9);
  assert.ok(Math.abs(walkTime(Math.PI / 2 + Math.PI, clip) - 0.9) < 1e-9);             // half a stride on
  assert.ok(Math.abs(walkTime(Math.PI / 2 + 4 * Math.PI, clip) - 0.3) < 1e-9);         // two strides on: the same
  assert.ok(Math.abs(walkTime(Math.PI / 2 + Math.PI, { ...clip, cycles: 2 }) - 0.6) < 1e-9);
  // lead near the end of the clip wraps cleanly into [0, duration)
  const nearEnd = walkTime(Math.PI / 2 + Math.PI, { duration: 1.2, lead: 1.0, cycles: 1 });
  assert.ok(nearEnd >= 0 && nearEnd < 1.2 && Math.abs(nearEnd - 0.4) < 1e-9, `wrapped ${nearEnd}`);
  // walkUpper keeps legs free for planted-foot IK
  assert.ok(MASKS.walkUpper.chest && MASKS.walkUpper.hips && !MASKS.walkUpper.leftUpperLeg && !MASKS.walkUpper.leftFoot);
});
