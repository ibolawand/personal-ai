import test from 'node:test';
import assert from 'node:assert/strict';
import { drapeWeight, drapeMix, samplePath, drapePath, drapeGroup, thighTop, easeToward, skirtDrive, SKIRT_DRIVE, SKIRT_MAX_ANGLE, floorColliderY, FLOOR_MARGIN, FLOOR_RISE_RATE } from './drape.mjs';

test('the drape is all physics standing and all posed sitting', () => {
  assert.equal(drapeMix(0, 10, 30), 10);
  assert.equal(drapeMix(1, 10, 30), 30);
  assert.equal(drapeMix(0.5, 10, 30), 20);
  assert.equal(drapeWeight(-3), 0);
  assert.equal(drapeWeight(4), 1);
});

test('the path sampler and the thigh target are stable at both ends', () => {
  const path = [[0, 0, 0], [1, 0, 0], [1, 1, 0]];
  assert.deepEqual(samplePath(path, 0), [0, 0, 0]);
  assert.deepEqual(samplePath(path, 1), [1, 1, 0]);
  const t = thighTop({ thigh: [0.1, 0.1, 0], knee: [0.1, 0.1, 0.4] });
  assert.ok(Math.abs(t[2] - 0.2) < 1e-9);
  assert.ok(t[1] > 0.1);
  const handY = thighTop({ thigh: [0, 0.12, 0], knee: [0, 0.10, 0.22] })[1];
  assert.ok(handY > 0.17);                                  // hands sit above the thigh, not inside it
});

test('front, side and back chains drape where they belong, and left/right are symmetric', () => {
  const hips = [0, 0.12, 0];
  const thighL = [0.08, 0.10, 0.0], kneeL = [0.08, 0.10, 0.22];
  const thighR = [-0.08, 0.10, 0.0], kneeR = [-0.08, 0.10, 0.22];
  const frontL = drapePath({ group: 'front', root: [0.05, 0.35, 0.10], hips, thigh: thighL, knee: kneeL });
  const frontR = drapePath({ group: 'front', root: [-0.05, 0.35, 0.10], hips, thigh: thighR, knee: kneeR });
  assert.equal(drapeGroup({ root: [0.05, 0.35, 0.10], hips }), 'front');
  assert.ok(frontL[2][1] > hips[1]);                           // over the top of the thigh
  assert.ok(frontL.at(-1)[2] > kneeL[2]);                      // a little past the knee
  assert.ok(Math.abs(frontL[2][0] + frontR[2][0]) < 1e-9);     // mirrored
  const sideL = drapePath({ group: 'side', root: [0.20, 0.30, 0], hips, thigh: thighL, knee: kneeL });
  const sideR = drapePath({ group: 'side', root: [-0.20, 0.30, 0], hips, thigh: thighR, knee: kneeR });
  assert.equal(drapeGroup({ root: [0.20, 0.30, 0], hips }), 'side');
  assert.equal(drapeGroup({ root: [0, 0, 0], hips, name: 'J_Sec_L_SkirtFront1_01' }), 'front');
  assert.equal(drapeGroup({ root: [0, 0, 0], hips, name: 'J_Sec_L_SkirtBack1_01' }), 'back');
  assert.ok(sideL.at(-1)[1] <= 0.021 && sideL.at(-1)[0] > hips[0]);
  const onFloor = drapePath({ group: 'back', root: [0, 0.30, -0.12], hips, thigh: thighL, knee: kneeL, floor: 0.397 });
  assert.ok(onFloor.at(-1)[1] > 0.397 && onFloor.at(-1)[1] < 0.42);
  assert.ok(Math.abs(sideL.at(-1)[0] + sideR.at(-1)[0]) < 1e-9);
  const back = drapePath({ group: 'back', root: [0.02, 0.30, -0.12], hips, thigh: thighL, knee: kneeL });
  assert.equal(drapeGroup({ root: [0.02, 0.30, -0.12], hips }), 'back');
  assert.ok(back.at(-1)[1] <= 0.021 && back.at(-1)[2] < hips[2]);
});

test('the edge drape eases in and out without overshooting', () => {
  assert.equal(easeToward(0, 1, 0.1), 0.25);
  assert.equal(easeToward(0.9, 1, 1), 1);
  assert.equal(easeToward(1, 0, 0.2), 0.5);
  assert.equal(easeToward(0.1, 0, 1), 0);
  assert.equal(easeToward(0.4, 0.4, 1), 0.4);
});

test('sitting, the skirt keeps some physics but never strays past the limit; standing it is all physics', () => {
  assert.equal(skirtDrive(0.5, 0), 0);                                   // standing: untouched
  assert.equal(skirtDrive(0.1, 1), SKIRT_DRIVE);                         // small sway: the drive alone
  const far = 1.2, k = skirtDrive(far, 1);
  assert.ok(Math.abs(far * (1 - k) - SKIRT_MAX_ANGLE) < 1e-9);           // a big swing is held at the limit
  assert.ok(skirtDrive(far, 0.3) < k);                                   // half way down, a looser hold
  assert.equal(skirtDrive(0, 1), 0);
});

test('the floor collider tracks stageY, drops while perched, and rises smoothly without snapping on hop-down', () => {
  // Tracks arbitrary standing floor stageY (not hardcoded to y = 0) with a cushion margin
  assert.ok(Math.abs(floorColliderY(null, -0.35, 0, 1 / 60) - (-0.35 + FLOOR_MARGIN)) < 1e-9);
  // Perched: drops well below her feet so a dangling tail is never flattened
  const perchedY = floorColliderY(null, 0.5, 1, 1 / 60);
  assert.ok(perchedY < -0.3);
  // Hopping down from perched to stageY = 0: never jumps > 5 cm in a single 60 fps frame
  let y = perchedY;
  for (let i = 0; i < 120; i++) {
    const next = floorColliderY(y, 0, 0, 1 / 60);
    assert.ok(next - y <= FLOOR_RISE_RATE / 60 + 1e-9 && next - y < 0.05, `floor rise step ${next - y}`);
    y = next;
  }
  assert.ok(Math.abs(y - FLOOR_MARGIN) < 1e-6);
});
