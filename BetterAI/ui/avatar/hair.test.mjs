import test from 'node:test';
import assert from 'node:assert/strict';
import { SPRING_TABLE, SPRING_VARIATION, SPRING_COLLIDER_GROW, HAIR_TIP_GRAVITY, HAIR_TIP_SOFTNESS, MAX_SPRING_STEP, MAX_VERLET_SPEED, hairGroup, hairGroupRich, springGroup, chainHash, chainVariation, springProfile, hairJointStiffness, hairJointDrag, worldSpaceGroup, springSubsteps, springRateScale, verletVelocityScale, isTeleport } from './hair.mjs';

test('the spring table keeps bangs crisp and well-damped, flowing hair supple, and the skirt hanging naturally', () => {
  assert.ok(SPRING_TABLE.bangs.stiffness >= 0.50 && SPRING_TABLE.bangs.stiffness <= 0.62, 'bangs stiffness');
  assert.ok(SPRING_TABLE.bangs.drag >= 0.44 && SPRING_TABLE.bangs.drag <= 0.54, 'bangs drag');
  for (const group of ['side', 'tail']) {
    const p = SPRING_TABLE[group];
    assert.ok(p.stiffness >= 0.34 && p.stiffness <= 0.48, group + ' stiffness');
    assert.ok(p.gravity >= 0.3 && p.gravity <= 0.6, group + ' gravity');
    assert.ok(p.drag >= 0.3 && p.drag <= 0.42, group + ' drag');
    assert.ok(p.sway > 0 && p.sway <= 1, group + ' sway');
  }
  assert.ok(SPRING_TABLE.skirt.stiffness < 0.5 && SPRING_TABLE.skirt.gravity > 0);
  assert.ok(SPRING_TABLE.coat.gravity > 0);
  assert.ok(SPRING_TABLE.foxTail.gravity > 0 && SPRING_TABLE.foxTail.sway >= 1);
  assert.ok(SPRING_TABLE.braid.stiffness >= 0.35 && SPRING_TABLE.braid.stiffness <= 0.5);
  assert.ok(SPRING_TABLE.back.stiffness >= 0.35 && SPRING_TABLE.back.stiffness <= 0.5);
  assert.ok(SPRING_TABLE.top.stiffness >= 0.5 && SPRING_TABLE.top.gravity < 0.3);
  assert.ok(HAIR_TIP_SOFTNESS > 0 && HAIR_TIP_SOFTNESS < 0.5);
  assert.ok(SPRING_COLLIDER_GROW > 1 && SPRING_COLLIDER_GROW <= 1.15);
  assert.ok(HAIR_TIP_GRAVITY > 0 && HAIR_TIP_GRAVITY <= 0.3);
});

test('the bangs are stiffer than the tails, and the tails have the most air', () => {
  assert.ok(SPRING_TABLE.bangs.stiffness > SPRING_TABLE.tail.stiffness);
  assert.ok(SPRING_TABLE.bangs.gravity < SPRING_TABLE.tail.gravity);
  assert.ok(SPRING_TABLE.tail.sway > SPRING_TABLE.side.sway && SPRING_TABLE.side.sway > SPRING_TABLE.bangs.sway);
});

test('a hair chain is a bang only at the front and short; the longest chains are tails', () => {
  assert.equal(hairGroup({ front: true, length: 0.06 }), 'bangs');
  assert.equal(hairGroup({ front: true, length: 0.20 }), 'tail');
  assert.equal(hairGroup({ front: false, length: 0.04 }), 'side');
  assert.equal(hairGroup({ front: false, length: 0.35 }), 'tail');
  assert.equal(hairGroup({ front: false, length: 0.10 }), 'side');
  assert.equal(hairGroup({ front: false, length: 0.11 }), 'tail');
});

test('the many-chain hair separates bangs, braids, back, side and the top tufts by geometry', () => {
  assert.equal(hairGroupRich({ front: true, length: 0.06, height: 0.02 }), 'bangs');
  assert.equal(hairGroupRich({ name: 'Braid', back: true, height: -0.1, length: 0.3 }), 'braidRope');
  assert.equal(hairGroupRich({ joints: 8, back: true, height: -0.1, length: 0.3 }), 'braidRope');
  assert.equal(hairGroupRich({ back: true, height: -0.2, length: 0.05 }), 'back');
  assert.equal(hairGroupRich({ back: true, height: -0.01, length: 0.05 }), 'back');
  assert.equal(hairGroupRich({ height: 0.09, length: 0.02 }), 'top');
  assert.equal(hairGroupRich({ front: false, height: 0.0, length: 0.05 }), 'side');
  assert.equal(hairGroupRich({ front: false, height: 0.0, length: 0.12 }), 'tail');
  assert.ok(SPRING_TABLE.braid.sway > SPRING_TABLE.back.sway);
  assert.ok(SPRING_TABLE.foxTail.sway > SPRING_TABLE.braid.sway);
  assert.ok(SPRING_TABLE.top.stiffness > SPRING_TABLE.bangs.stiffness);
});

test('the hood, drawstrings and bust get their own groups', () => {
  assert.equal(springGroup('J_Sec_C_Hood_01'), 'hood');
  assert.equal(springGroup('J_Sec_L_HoodString2_01'), 'hoodString');
  assert.equal(springGroup('J_Sec_R_Bust1'), 'bust');
  assert.equal(springGroup('J_Sec_Hair1_01'), null);
  assert.equal(springGroup('J_Sec_L_SkirtFront1_01'), 'skirt');
  assert.equal(springGroup('J_Sec_L_CoatSkirtFront_01'), 'coat');
  assert.ok(SPRING_TABLE.hood.stiffness > SPRING_TABLE.hoodString.stiffness);
  assert.ok(SPRING_TABLE.hoodString.gravity > SPRING_TABLE.hood.gravity);
  assert.ok(SPRING_TABLE.bust.sway < SPRING_TABLE.hoodString.sway);
});

test('stiffness falls non-linearly down flowing strands, drag tapers at tips, and braidRope softens strongly', () => {
  const root = hairJointStiffness('braidRope', 0);
  const tip = hairJointStiffness('braidRope', 1);
  const mid = hairJointStiffness('braidRope', 0.5);
  assert.ok(root > mid && mid > tip);
  assert.ok(Math.abs(root - springProfile('braidRope', '').stiffness) < 1e-12);
  assert.ok(tip < root * 0.7);
  assert.ok(hairJointStiffness('braidRope', -1) === root && hairJointStiffness('braidRope', 2) === tip);

  for (const g of ['side', 'tail', 'back']) {
    const r = hairJointStiffness(g, 0), m = hairJointStiffness(g, 0.5), t = hairJointStiffness(g, 1);
    assert.ok(r > m && m > t && (r - m) > (m - t), `${g} exponential root-to-tip curve`);
    assert.ok(hairJointDrag(g, 0) > hairJointDrag(g, 0.5) && hairJointDrag(g, 0.5) > hairJointDrag(g, 1), `${g} tip drag taper`);
  }
  assert.equal(hairJointDrag('bangs', 0), hairJointDrag('bangs', 1), 'bangs keep full damping down to tips');
});

test('the per-chain variation is deterministic and inside ±10%', () => {
  const a = chainVariation('J_Sec_Hair1_02'), b = chainVariation('J_Sec_Hair1_02');
  const c = chainVariation('J_Sec_Hair1_05');
  assert.equal(a, b);
  assert.notEqual(a, c);
  for (let i = 1; i <= 20; i++) {
    const v = chainVariation('J_Sec_Hair' + i);
    assert.ok(Math.abs(v - 1) <= SPRING_VARIATION + 1e-12, `${i} ${v}`);
  }
  assert.ok(chainHash('J_Sec_Hair1_05') >= 0 && chainHash('J_Sec_Hair1_05') <= 1);
  const p = springProfile('tail', 'J_Sec_Hair1_05');
  assert.ok(Math.abs(p.stiffness - SPRING_TABLE.tail.stiffness * chainVariation('J_Sec_Hair1_05')) < 1e-12);
});

test('long frames split into small substeps, 144 Hz matches 60 Hz damping, and Verlet speed stays under 5 cm/frame', () => {
  const s60 = springSubsteps(1 / 60);
  assert.equal(s60.steps, 1);
  assert.ok(Math.abs(s60.step - 1 / 60) < 1e-9);
  const s20 = springSubsteps(1 / 20);
  assert.equal(s20.steps, 3);
  assert.ok(s20.step <= MAX_SPRING_STEP + 1e-9);
  const huge = springSubsteps(2.0);
  assert.ok(huge.steps >= 3 && huge.step <= MAX_SPRING_STEP + 1e-9);
  assert.equal(springSubsteps(0).steps, 0);

  const id = springRateScale(0.35, 1 / 60);
  assert.ok(Math.abs(id.drag - 0.35) < 1e-9 && Math.abs(id.forceScale - 1) < 1e-9);
  const hi = springRateScale(0.35, 1 / 144);
  assert.ok(hi.drag < 0.35 && hi.forceScale < 1);
  // Cumulative damping over 1 second matches 60 Hz
  assert.ok(Math.abs(Math.pow(1 - hi.drag, 144) - Math.pow(1 - 0.35, 60)) < 1e-9);

  // Normal motion is untouched; extreme single-step velocity is clamped strictly below 5 cm/frame
  assert.equal(verletVelocityScale(0.01, 0, 0, 1 / 60), 1);
  const k = verletVelocityScale(0.12, 0.08, 0, 1 / 60);
  assert.ok(k < 1);
  const clampedStep = Math.hypot(0.12 * k, 0.08 * k);
  assert.ok(clampedStep <= MAX_VERLET_SPEED / 60 + 1e-9 && clampedStep < 0.05);

  // Free secondary chains detach from VRM root center for real turn/jump inertia; bangs, hood, bust and braidRope stay local
  assert.equal(worldSpaceGroup('back'), true);
  assert.equal(worldSpaceGroup('foxTail'), true);
  assert.equal(worldSpaceGroup('skirt'), true);
  assert.equal(worldSpaceGroup('bangs'), false);
  assert.equal(worldSpaceGroup('hood'), false);
  assert.equal(worldSpaceGroup('bust'), false);
  assert.equal(worldSpaceGroup('braidRope'), false);

  // Teleport detection catches sudden jumps while ignoring normal per-frame movement
  assert.equal(isTeleport(0.01, 0.02, 0, 0.05), false);
  assert.equal(isTeleport(0.25, 0, 0, 0), true);
  assert.equal(isTeleport(0, 0, 0, 1.2), true);
});
