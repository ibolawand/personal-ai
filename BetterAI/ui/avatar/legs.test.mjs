// The leg solve by itself, on a skeleton with known bone lengths: her ankle lands on the target it was given, the
// foot keeps the angle it was posed with, and a target the leg can't reach doesn't make it bend backwards or NaN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './vendor/three.module.js';
import { makeFeet } from './legs.mjs';

/** A leg like hers: hip at 0.90, straight down 0.44 to the knee, 0.42 to the ankle at 0.04. */
function leg() {
  const root = new THREE.Object3D();
  const hips = new THREE.Object3D();
  hips.position.set(0, 0.90, 0);
  root.add(hips);
  const upper = new THREE.Object3D();
  hips.add(upper);
  const lower = new THREE.Object3D();
  lower.position.set(0, -0.44, 0.02);
  upper.add(lower);
  const foot = new THREE.Object3D();
  foot.position.set(0, -0.42, 0);
  lower.add(foot);
  root.updateMatrixWorld(true);
  return { root, hips, upper, lower, foot, node: name => ({ leftUpperLeg: upper, leftLowerLeg: lower, leftFoot: foot })[name] };
}

const near = (a, b, eps = 1e-5) => a.distanceTo(b) < eps;

test('her ankle stays where it was while her hip moves over it', () => {
  const r = leg();
  const foot0 = r.foot.getWorldPosition(new THREE.Vector3());
  r.foot.rotation.x = 0.3;                       // a posed foot (rolled): it must stay rolled
  const posed = r.foot.getWorldQuaternion(new THREE.Quaternion());
  r.hips.position.x += 0.03;                     // weight over one leg
  r.hips.position.y -= 0.02;                     // and a little down
  r.hips.position.z += 0.01;
  r.root.updateMatrixWorld(true);
  makeFeet(THREE).plant(r, { left: foot0 }, 1);
  const now = r.foot.getWorldPosition(new THREE.Vector3());
  assert.ok(near(now, foot0), `ankle ${now.toArray()} vs ${foot0.toArray()}`);
  const turn = r.foot.getWorldQuaternion(new THREE.Quaternion());
  assert.ok(Math.abs(turn.dot(posed)) > 0.9999, 'the foot kept its angle');
});

test('a half-applied solve leaves her leg between where it was and the target', () => {
  const r = leg();
  const foot0 = r.foot.getWorldPosition(new THREE.Vector3());
  r.hips.position.x += 0.03;
  r.root.updateMatrixWorld(true);
  makeFeet(THREE).plant({ ...r, node: r.node }, { left: foot0 }, 0.5);
  const half = r.foot.getWorldPosition(new THREE.Vector3());
  const off = half.distanceTo(foot0);
  assert.ok(off > 0.01 && off < 0.02, `half way: ${off}`);
});

test('a target out of reach straightens the leg without bending it the wrong way', () => {
  const r = leg();
  const knee0 = r.lower.getWorldPosition(new THREE.Vector3());
  const foot0 = r.foot.getWorldPosition(new THREE.Vector3());
  const hip = r.upper.getWorldPosition(new THREE.Vector3());
  const a = hip.distanceTo(knee0), b = knee0.distanceTo(foot0);
  const far = hip.clone().add(new THREE.Vector3(0.9, 0, 0));
  makeFeet(THREE).plant({ ...r, node: r.node }, { left: far }, 1);
  const knee = r.lower.getWorldPosition(new THREE.Vector3());
  const ankle = r.foot.getWorldPosition(new THREE.Vector3());
  for (const v of [knee, ankle]) assert.ok(v.toArray().every(Number.isFinite), 'finite');
  assert.ok(ankle.distanceTo(hip) <= a + b + 1e-4, 'no further than the leg is long');
  assert.ok(ankle.distanceTo(hip) > a + b - 0.01, 'as far as it goes');
});

test('weight 0 does not touch her leg', () => {
  const r = leg();
  const q = r.upper.quaternion.clone();
  const foot0 = r.foot.getWorldPosition(new THREE.Vector3());
  r.hips.position.x += 0.03;
  r.root.updateMatrixWorld(true);
  makeFeet(THREE).plant({ ...r, node: r.node }, { left: foot0 }, 0);
  assert.ok(r.upper.quaternion.equals(q));
});

test('footOrient sets exact ground-relative sole pitch and softLimit keeps a knee cushion at full reach', () => {
  const r = leg();
  const foot0 = r.foot.getWorldPosition(new THREE.Vector3());
  const hip0 = r.upper.getWorldPosition(new THREE.Vector3());
  const knee0 = r.lower.getWorldPosition(new THREE.Vector3());
  const maxL = hip0.distanceTo(knee0) + knee0.distanceTo(foot0);
  // 1) Ground-relative pitch (heel strike -0.22 rad) holds regardless of hip displacement
  r.hips.position.z -= 0.12;
  r.hips.position.y -= 0.02;
  r.root.updateMatrixWorld(true);
  makeFeet(THREE).plant(r, { left: foot0 }, 1, ['left'], { left: { yaw: 0, pitch: -0.22 } }, { softLimit: true });
  const wantQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.22);
  const gotQ = r.foot.getWorldQuaternion(new THREE.Quaternion());
  assert.ok(Math.abs(gotQ.dot(wantQ)) > 0.9999, 'foot matches ground-relative heel-strike pitch');
  // 2) Soft knee limit cushions an out-of-reach target below full extension (no straight-leg lock/pop)
  const far = hip0.clone().add(new THREE.Vector3(0, -maxL * 1.15, 0));
  makeFeet(THREE).plant(r, { left: far }, 1, ['left'], { left: { yaw: 0, pitch: 0 } }, { softLimit: true });
  const ankle = r.foot.getWorldPosition(new THREE.Vector3());
  const hip = r.upper.getWorldPosition(new THREE.Vector3());
  assert.ok(ankle.distanceTo(hip) <= maxL * 0.9976, `soft knee cushion held: ${ankle.distanceTo(hip)} vs ${maxL}`);
  // 3) Smooth poleBlend interpolates knee bend direction between gait forward and clipPoles without snapping
  const targetBend = hip0.clone().add(new THREE.Vector3(0, -maxL * 0.85, 0));
  const sidePole = { left: hip0.clone().add(new THREE.Vector3(0.4, -0.2, 0.2)) };
  makeFeet(THREE).plant(r, { left: targetBend }, 1, ['left'], { left: { yaw: 0, pitch: 0 } }, { softLimit: true, poles: sidePole, poleBlend: 0 });
  const k0 = r.lower.getWorldPosition(new THREE.Vector3());
  makeFeet(THREE).plant(r, { left: targetBend }, 1, ['left'], { left: { yaw: 0, pitch: 0 } }, { softLimit: true, poles: sidePole, poleBlend: 0.5 });
  const kHalf = r.lower.getWorldPosition(new THREE.Vector3());
  makeFeet(THREE).plant(r, { left: targetBend }, 1, ['left'], { left: { yaw: 0, pitch: 0 } }, { softLimit: true, poles: sidePole, poleBlend: 1 });
  const k1 = r.lower.getWorldPosition(new THREE.Vector3());
  assert.ok(kHalf.x > k0.x + 0.01 && k1.x > kHalf.x + 0.01, `smooth poleBlend x: ${k0.x}, ${kHalf.x}, ${k1.x}`);
});
