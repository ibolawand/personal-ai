import test from 'node:test';
import assert from 'node:assert/strict';
import { tailJointPhysics, irregularSway, createTailState, createTailOutput, moodTailTarget, tailPose } from './tail.mjs';

function step(st, input, seconds, dt = 1 / 60) {
  const out = createTailOutput(6);
  const steps = Math.max(1, Math.round(seconds / dt));
  let t = input.t || 0;
  for (let i = 0; i < steps; i++) {
    t += dt;
    tailPose(st, { ...input, t }, dt, out);
  }
  return out;
}

test('tail spring profile grades smoothly: firm base follows hips, soft heavier tip lags and settles', () => {
  const joints = Array.from({ length: 6 }, (_, i) => tailJointPhysics(i, 6));
  for (let i = 1; i < joints.length; i++) {
    assert.ok(joints[i].stiffness < joints[i - 1].stiffness, `stiffness drops ${i}`);
    assert.ok(joints[i].gravity > joints[i - 1].gravity, `gravity grows ${i}`);
    assert.ok(joints[i].drag < joints[i - 1].drag, `drag softens ${i}`);
  }
  assert.ok(joints[0].stiffness > joints[5].stiffness * 4, 'base is much firmer than tip');
  assert.ok(joints[2].hitRadius > joints[0].hitRadius && joints[2].hitRadius > joints[5].hitRadius, 'fluffy mid-tail radius');
});

test('idle sway is irregular (not a fixed-period sine) and stays finite and bounded', () => {
  const st = createTailState();
  const out = createTailOutput(6);
  const wags = [];
  for (let i = 0; i < 600; i++) {
    tailPose(st, { t: i / 60, state: 'idle' }, 1 / 60, out);
    for (const j of out.joints) {
      for (const a of j) {
        assert.ok(Number.isFinite(a), 'finite angle');
        assert.ok(Math.abs(a) <= 1.3, `bounded angle ${a}`);
      }
    }
    if (i % 30 === 0) wags.push(out.joints[5][2]);
  }
  const span = Math.max(...wags) - Math.min(...wags);
  assert.ok(span > 0.15, `idle tail visibly sways (${span.toFixed(3)})`);
  // Non-periodic: compare two intervals 2*pi apart; they should not match exactly.
  assert.ok(Math.abs(irregularSway(1.0) - irregularSway(1.0 + 2 * Math.PI)) > 0.05);
});

test('moods produce distinct silhouettes: happy/excited wag high, curious curls tip, surprised spikes then relaxes, sad/sleepy hang low, angry flicks sharp, shy tucks', () => {
  const happy = moodTailTarget('happy', 0.14);
  const excited = moodTailTarget('excited', 0.09);
  const curious = moodTailTarget('curious', 1.0);
  const surprisedEarly = moodTailTarget('surprised', 0.3, 0.25);
  const surprisedLate = moodTailTarget('surprised', 2.5, 2.2);
  const sad = moodTailTarget('sad', 1.0);
  const sleepy = moodTailTarget('sleepy', 1.0);
  const shy = moodTailTarget('shy', 1.0);

  assert.ok(excited.basePitch > happy.basePitch && happy.basePitch > 0.25);
  assert.ok(curious.basePitch > 0.3 && curious.tipPitch > 0.35, 'curious raised with curled tip');
  assert.ok(surprisedEarly.basePitch > 0.45 && surprisedEarly.stiffnessScale > 1.4, 'surprised quick stiff raise');
  assert.ok(surprisedLate.basePitch < surprisedEarly.basePitch - 0.2, 'surprised relaxes afterwards');
  assert.ok(sad.basePitch < 0 && sad.gravityScale > 1.2, 'sad hangs low and heavy');
  assert.ok(sleepy.basePitch < 0 && sleepy.gravityScale > 1.2, 'sleepy hangs low and heavy');
  assert.ok(shy.basePitch < 0 && shy.midWag > 0.25, 'shy tucks low toward legs');

  // Angry stays low at the base and produces sharp tip flicks over a cycle.
  let maxAngryTip = 0;
  for (let i = 0; i < 300; i++) {
    const a = moodTailTarget('angry', i / 60);
    assert.ok(a.basePitch < 0.15, 'angry stays low');
    maxAngryTip = Math.max(maxAngryTip, Math.abs(a.tipWag));
  }
  assert.ok(maxAngryTip > 0.45, `angry has sharp tip flicks (${maxAngryTip.toFixed(2)})`);
});

test('walking counter-swings opposite hips; hop lags down on launch and whips down on landing', () => {
  const stL = createTailState(), stR = createTailState();
  const walkA = step(stL, { walking: 1, walkPhase: Math.PI / 2, hipYaw: 0.08 }, 0.8);
  const walkB = step(stR, { walking: 1, walkPhase: -Math.PI / 2, hipYaw: -0.08 }, 0.8);
  assert.ok(walkA.joints[0][0] > 0.2, 'walking lifts tail into trail');
  assert.ok(walkA.joints[0][2] * walkB.joints[0][2] < 0, 'walking swings opposite sides on opposite strides');

  const stH = createTailState();
  const out = createTailOutput(6);
  // Settle at idle first
  for (let i = 0; i < 60; i++) tailPose(stH, { t: i / 60 }, 1 / 60, out);
  const baseIdle = out.joints[0][0];
  let minRise = 9, maxApex = -9, minLand = 9;
  for (let i = 0; i < 60; i++) {
    const ht = i / 60;
    tailPose(stH, { t: 1 + ht, hopAge: ht }, 1 / 60, out);
    if (ht >= 0.16 && ht <= 0.32) minRise = Math.min(minRise, out.joints[0][0]);
    if (ht >= 0.34 && ht <= 0.46) maxApex = Math.max(maxApex, out.joints[0][0]);
    if (ht >= 0.46 && ht <= 0.62) minLand = Math.min(minLand, out.joints[0][0]);
  }
  assert.ok(minRise < baseIdle - 0.10, `hop lags down on rise (${minRise.toFixed(2)} vs ${baseIdle.toFixed(2)})`);
  assert.ok(maxApex > minRise + 0.10, 'tail lifts briefly around apex');
  assert.ok(minLand < maxApex - 0.12, 'tail whips down on landing');
});

test('music bob sways on the beat; floor sit curls beside her; perched swings with dangling legs; sleep stays still', () => {
  const stM1 = createTailState(), stM2 = createTailState();
  const beatA = step(stM1, { bob: 1, beatPhase: 0.5 }, 0.6);
  const beatB = step(stM2, { bob: 1, beatPhase: 1.5 }, 0.6);
  assert.ok(beatA.joints[0][2] * beatB.joints[0][2] < 0, 'music bob alternates sides on successive beats');

  const stSit = createTailState();
  const sitPos = step(stSit, { sitting: 1, sitSide: 1 }, 1.2);
  const stSitNeg = createTailState();
  const sitNeg = step(stSitNeg, { sitting: 1, sitSide: -1 }, 1.2);
  assert.ok(Math.abs(sitPos.joints[2][2]) > 0.35, 'floor sit curls tail clearly to the side');
  assert.ok(sitPos.joints[2][2] * sitNeg.joints[2][2] < 0, 'floor sit curls to the visible side for either sitSide');

  const stP1 = createTailState(), stP2 = createTailState();
  const pA = step(stP1, { perched: 1, perchSide: 1, dangleLeg: 0.4 }, 1.0);
  const pB = step(stP2, { perched: 1, perchSide: 1, dangleLeg: -0.4 }, 1.0);
  assert.ok(pA.ledgeWeight > 0.9, 'perched enables window ledge collider weight');
  assert.ok(pA.joints[4][2] > pB.joints[4][2] + 0.15, 'perched tail swings with dangling legs');

  const stSleep = createTailState();
  const s1 = step(stSleep, { t: 0, sitting: 1, asleep: true }, 1.5);
  const s2 = step(stSleep, { t: 1.5, sitting: 1, asleep: true }, 1.0);
  assert.ok(Math.abs(s1.joints[5][2] - s2.joints[5][2]) < 0.08, 'sleeping curled tail stays calm and still');
});

test('mood transitions blend smoothly without single-frame snaps', () => {
  const st = createTailState();
  const out = createTailOutput(6);
  for (let i = 0; i < 60; i++) tailPose(st, { t: i / 60, mood: 'happy', moodStrength: 1 }, 1 / 60, out);
  const before = out.joints.map(j => [...j]);
  // Abrupt switch to angry on the very next frame
  tailPose(st, { t: 1 + 1 / 60, mood: 'angry', moodStrength: 1 }, 1 / 60, out);
  for (let i = 0; i < 6; i++) {
    for (let k = 0; k < 3; k++) {
      const jump = Math.abs(out.joints[i][k] - before[i][k]);
      assert.ok(jump < 0.20, `smooth transition on joint ${i}[${k}]: jump=${jump.toFixed(3)}`);
    }
  }
});

test('idle rest motion stays calm (no twitch/jitter), floor sit rests above floor, and carried trails with drag', () => {
  const st = createTailState();
  const out = createTailOutput(6);
  // Settle 2 s, then measure 20 s of idle per-frame tip angle step (must stay gentle: < 1 mm/frame on ~0.35 m tail)
  for (let i = 0; i < 120; i++) tailPose(st, { t: i / 60, state: 'idle' }, 1 / 60, out);
  let prev = out.joints[5].slice();
  let maxStepRad = 0;
  for (let i = 120; i < 1320; i++) {
    tailPose(st, { t: i / 60, state: 'idle' }, 1 / 60, out);
    const cur = out.joints[5];
    const d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]);
    if (d > maxStepRad) maxStepRad = d;
    prev = cur.slice();
  }
  // Across 20 s of idle, smooth per-frame angle step stays small (under ~0.008 rad/frame)
  assert.ok(maxStepRad < 0.008, `calm idle tail motion: maxStepRad=${maxStepRad.toFixed(5)}`);

  // Floor sit keeps gentle upward base/tip pitch and restrained gravity so the tail rests on top of the floor
  const stSit = createTailState();
  const sat = step(stSit, { sitting: 1, sitSide: 1 }, 1.5);
  assert.ok(sat.joints[0][0] > 0.05 && sat.joints[5][0] > 0, `floor sit keeps tail above floor (${sat.joints[0][0]}, ${sat.joints[5][0]})`);
  assert.ok(sat.gravityScale <= 1.1, `floor sit does not pull tail downward into floor (${sat.gravityScale})`);

  // Carried drag visibly trails the tail opposite the swing
  const stCL = createTailState(), stCR = createTailState();
  const cL = step(stCL, { held: 1, carrySway: 0.45 }, 0.8);
  const cR = step(stCR, { held: 1, carrySway: -0.45 }, 0.8);
  assert.ok(cL.joints[5][2] > 0.25 && cR.joints[5][2] < -0.25, 'carried tail trails clearly with drag');

  // Shared ambient music bleed gently moves tip even when bob === 0
  const stPlain = createTailState(), stAmb = createTailState();
  const plain = step(stPlain, { bob: 0, ambientBob: 0, beatPhase: 0.5 }, 0.6);
  const amb = step(stAmb, { bob: 0, ambientBob: 0.85, beatPhase: 0.5 }, 0.6);
  assert.notEqual(amb.joints[5][2], plain.joints[5][2], 'ambient music gently sways tail tip');
});

test('gesture-synced fox-tail personality lifts & swishes on tailGlance and curls cozy on cozyClasp', () => {
  const stGlance = createTailState(), stIdle = createTailState();
  const glance = step(stGlance, { gesture: 'tailGlance', gestureW: 1, gestureSide: 1 }, 0.9);
  const idle = step(stIdle, {}, 0.9);
  assert.ok(glance.joints[0][0] > idle.joints[0][0] + 0.12, 'tailGlance lifts tail proudly');
  assert.ok(glance.joints[2][2] > 0.15, 'tailGlance curves toward her glancing side');

  const stClasp = createTailState();
  const clasp = step(stClasp, { gesture: 'cozyClasp', gestureW: 1, gestureSide: 1 }, 1.0);
  assert.ok(clasp.joints[2][2] > 0.10, 'cozyClasp curls softly beside her hip');

  // Cursor hover micro-perk lifts tail tip smoothly while yielding when asleep
  const stHover = createTailState(), stBase = createTailState();
  const hov = step(stHover, { hoverPerk: 0.85 }, 0.45);
  const base = step(stBase, { hoverPerk: 0 }, 0.45);
  assert.ok(hov.joints[5][0] > base.joints[5][0] + 0.08, 'hoverPerk curls tail tip up inquisitively');
});
