import test from 'node:test';
import assert from 'node:assert/strict';
import { acknowledgement, focusStage, focusBody, writing, activeBody, LISTEN, listenStep, listenAway, listenNod, turnCue, WINDOW_VISIT, planWindowVisit, windowVisitMotion, CHARACTER_MOODS, BODY_MOODS, FACE_MOOD_CHANNELS, bodyMood, bodyMoodFor, bodyMoodFace, bodyCueStep, bodyCueActive, cutBodyCue, bodyCueLevel, bodyMoodChoice, BODY_CUE_MIN_SWITCH, characterAccent, headTurn, limitHeadTurn, HEAD_TURN_LIMIT, characterMood, vrmCharacterExpressions, clampPresetBlink, hasArkitFace, blinkExpressions, blinkPair, blinkWeights, faceTargets, poseTransitionTime, moodDynamics, planIdleFollowUp, cursorBreezeStep, trackWindowEdges, seatBalanceStep, createMicroExpressions, triggerMicroBlink, microExpressionStep, hoverNoticeStep, quietMicroBreath, listenContour } from './presence.mjs';
import * as THREE from './vendor/three.module.js';
import { buildFigure } from './figure.mjs';
import { makeIK } from './piano.mjs';
import { buildFocusDesk } from './focusdesk.mjs';
import { BONES, FACE_PARTS, poseFor, pianoLayout, PIANO, chooseIdle, gesture, GESTURES } from './logic.mjs';

test('acknowledgements are brief, bounded and reject unknown events', () => {
  assert.equal(acknowledgement('failed', 1), null);
  assert.equal(acknowledgement('taskDone', -1), null);
  assert.equal(acknowledgement('taskDone', 2.4), null);
  assert.equal(acknowledgement('noteSaved', 0).shown, 0);
  for (let t = 0; t < 2.4; t += 0.02) {
    const a = acknowledgement('timerSaved', t);
    assert.ok(a.shown >= 0 && a.shown <= 1 && Number.isFinite(a.nod));
  }
});

test('desk puts hands down after sitting, lifts them before standing and survives interruptions', () => {
  assert.equal(focusStage(0.4, true).hands, 0);
  assert.equal(focusStage(2, true).sit, 1);
  assert.equal(focusStage(0.5, false).hands, 0);
  const midway = focusStage(0.7, true);
  for (const k of Object.keys(midway)) assert.ok(Math.abs(focusStage(0, false, midway)[k] - midway[k]) < 1e-12);
  const leaving = focusStage(0.3, false, midway);
  for (const k of Object.keys(leaving)) assert.ok(Math.abs(focusStage(0, true, leaving)[k] - leaving[k]) < 1e-12);
  assert.deepEqual(focusStage(2, false, midway), { hands: 0, sit: 0, turn: 0, show: 0 });
  for (let t = 0; t < 3; t += 0.02) for (const v of Object.values(focusStage(t, false, midway))) assert.ok(v >= 0 && v <= 1);
  const early = focusStage(0.15, true);
  let last = early;
  for (let t = 0; t < 3; t += 0.02) {
    const current = focusStage(t, false, early);
    for (const k of Object.keys(current)) assert.ok(current[k] <= last[k] + 1e-12, 'leaving never grows an interrupted desk');
    last = current;
  }
});

test('writing pauses during focus desk work', () => {
  assert.ok(writing(10).pause > writing(3).pause);
});

test('the real desk and built-in rig animate with finite transforms through a complete work/break cycle', () => {
  const rig = buildFigure(THREE);
  const rest = poseFor('idle').bones;
  for (const name of BONES) rig.setBone(name, rest[name]);
  rig.root.updateMatrixWorld(true);
  const at = name => new THREE.Vector3(...rig.where(name));
  const hip = at('leftUpperLeg'), knee = at('leftLowerLeg'), shoulder = at('leftUpperArm'), elbow = at('leftLowerArm');
  const layout = pianoLayout({ hip: hip.y, thigh: hip.distanceTo(knee), shin: knee.y,
    shoulder: shoulder.y - hip.y, upperArm: shoulder.distanceTo(elbow) });
  const desk = buildFocusDesk(THREE, layout);
  for (const on of [true, false]) for (let t = 0; t <= 3; t += 1 / 30) {
    const stage = focusStage(t, on), body = focusBody(stage, t);
    for (const name of BONES) rig.setBone(name, body[name] || rest[name]);
    rig.root.position.y = layout.lift * stage.sit;
    rig.root.rotation.y = PIANO.yaw * stage.turn;
    desk.update(rig, stage, t, 0);
    if (stage.hands > 0.5) {
      const pen = desk.group.getObjectByName('focus-pen');
      const wrist = rig.wrist('right'), actual = pen.getWorldPosition(new THREE.Vector3());
      assert.ok(actual.distanceTo(wrist) < 0.04, 'pen stays in the built-in figure’s hand');
    }
    rig.root.updateMatrixWorld(true);
    for (const root of [rig.root, desk.group]) root.traverse(node => {
      assert.ok(node.matrixWorld.elements.every(Number.isFinite), node.name);
      assert.ok(node.quaternion.toArray().every(Number.isFinite), node.name);
    });
  }
  desk.update(rig, focusStage(3, false), 3, 0);
  assert.equal(desk.group.visible, false);
});


test('active body language stays quiet in silence and alternates speaking hands', () => {
  assert.deepEqual(activeBody('idle', 3, 1), {});
  for (const state of ['listening', 'speaking']) {
    for (let t = 0; t < 30; t += 0.05) {
      for (const angles of Object.values(activeBody(state, t, 0))) {
        assert.ok(angles.every(v => v === 0), `${state} moves without voice activity`);
      }
    }
  }
  assert.ok(activeBody('speaking', 1.5, 1).rightLowerArm[1] > 0.4);
  assert.ok(activeBody('speaking', 8.3, 1).leftLowerArm[1] < -0.4);
  assert.equal(activeBody('speaking', 3.5, 1).rightLowerArm[1], 0, 'hands rest between phrases');
  assert.equal(activeBody('listening', 1.5, 1).head, undefined, 'no nods on a clock: they come at your pauses');
  assert.ok(activeBody('thinking', 2.5).head[1] < 0);
  assert.equal(activeBody('thinking', 2.5).rightHand, undefined, 'chin hand remains anchored');
});

test('conversation movements stay bounded and continuous across repeated cycles', () => {
  for (const state of ['listening', 'thinking', 'speaking']) {
    let previous = {};
    for (let t = 0; t < 35; t += 1 / 120) {
      const body = activeBody(state, t, 1);
      for (const name of new Set([...Object.keys(body), ...Object.keys(previous)])) {
        assert.ok(BONES.includes(name));
        assert.ok(!/Leg|Foot|hips/.test(name), 'conversation never moves planted feet');
        for (let i = 0; i < 3; i++) {
          const value = body[name]?.[i] || 0, last = previous[name]?.[i] || 0;
          assert.ok(Number.isFinite(value) && Math.abs(value) <= 0.5);
          assert.ok(Math.abs(value - last) < 0.015, `${state}: ${name} jumps at ${t}`);
        }
      }
      previous = body;
    }
    assert.deepEqual(activeBody(state, 2, 5), activeBody(state, 2, 1));
    assert.ok(Object.values(activeBody(state, 0, 1)).flat().every(v => v === 0));
  }
});


test('turn cues prepare a reply and give attention back without inventing emotion', () => {
  assert.ok(turnCue('thinking', 'speaking', 0.4).bones.chest[0] < 0);
  for (const to of ['listening', 'idle']) {
    const cue = turnCue('speaking', to, 0.4);
    assert.ok(cue.attention > 0.9);
    assert.ok(cue.bones.chest[0] > 0);
    assert.equal(cue.face, undefined);
  }
  for (const [from, to] of [['thinking', 'speaking'], ['speaking', 'listening'], ['speaking', 'idle']]) {
    assert.ok(Object.values(turnCue(from, to, 0).bones).flat().every(v => v === 0));
    assert.deepEqual(turnCue(from, to, -1), { bones: {}, attention: 0 });
    assert.deepEqual(turnCue(from, to, 2.2), { bones: {}, attention: 0 });
    let previous = {};
    for (let t = 0; t < 2.3; t += 1 / 120) {
      const cue = turnCue(from, to, t);
      assert.ok(cue.attention >= 0 && cue.attention <= 1);
      for (const [name, angles] of Object.entries(cue.bones)) {
        assert.ok(BONES.includes(name));
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(angles[i] - (previous[name]?.[i] || 0)) < 0.004);
      }
      previous = cue.bones;
    }
  }
  assert.deepEqual(turnCue('listening', 'listening', 0.4), { bones: {}, attention: 0 });
  assert.deepEqual(turnCue('idle', 'thinking', 0.4), { bones: {}, attention: 0 });
});

test('turn variations change leading hand and timing while preserving quiet gaps', () => {
  assert.ok(activeBody('speaking', 1.6, 1, 0).rightLowerArm);
  assert.ok(activeBody('speaking', 1.6, 1, 1).leftLowerArm);
  for (let variant = 0; variant < 5; variant++) {
    let previous = {}, quiet = 0;
    for (let t = 0; t < 24; t += 1 / 120) {
      const body = activeBody('speaking', t, 1, variant);
      if (Object.values(body).flat().every(v => v === 0)) quiet++;
      for (const name of new Set([...Object.keys(body), ...Object.keys(previous)])) {
        for (let i = 0; i < 3; i++) {
          const value = body[name]?.[i] || 0;
          assert.ok(Number.isFinite(value) && Math.abs(value) <= 0.5);
          assert.ok(Math.abs(value - (previous[name]?.[i] || 0)) < 0.015);
        }
      }
      previous = body;
    }
    assert.ok(quiet > 120, 'each variation includes stillness');
    assert.ok(Object.values(activeBody('speaking', 1.6, 0, variant)).flat().every(v => v === 0));
  }
});


test('window visits use visible reachable edges, stay on screen and vary destinations', () => {
  const edges = [{ id: 1, x: -0.6, out: 1 }, { id: 2, x: 0.7, out: -1 }];
  const room = { left: 1, right: 1 };
  assert.equal(planWindowVisit([], room), null);
  assert.equal(planWindowVisit(edges, null), null);
  assert.equal(planWindowVisit([{ id: 1, x: 2, out: 1 }], room), null);
  assert.equal(planWindowVisit([{ id: 1, x: NaN, out: 1 }], room), null);
  for (let r = 0; r <= 1; r += 0.01) {
    const plan = planWindowVisit(edges, room, r, 1);
    assert.equal(plan.id, 2);
    assert.ok(plan.dx >= -room.left && plan.dx <= room.right);
    assert.ok(Math.abs(plan.dx - plan.x - plan.out * WINDOW_VISIT.distance) < 1e-12);
  }
  assert.equal(planWindowVisit([edges[0]], room, 0.5, 1).id, 1);
  for (const seated of [true, false]) for (const perched of [true, false]) {
    const picks = Array.from({ length: 1000 }, (_, i) => chooseIdle({ idleFor: 40, canVisit: true, seated, perched }, i / 1000, 0.3));
    assert.equal(picks.some(p => p.windowVisit), !seated && !perched);
  }
});

test('window contact settles before reaching and releases smoothly on interruption', () => {
  assert.equal(windowVisitMotion(-1), null);
  assert.equal(windowVisitMotion(WINDOW_VISIT.duration), null);
  assert.equal(windowVisitMotion(0.3).weight, 0);
  assert.equal(windowVisitMotion(2).weight, 1);
  assert.equal(windowVisitMotion(4.6).weight, 0);
  assert.equal(windowVisitMotion(2, 1, 0.55), null);
  assert.deepEqual(windowVisitMotion(2, 1, 0), windowVisitMotion(2, 1));
  let last = 1;
  for (let cut = 0; cut < 0.55; cut += 1 / 120) {
    const m = windowVisitMotion(2 + cut, 1, cut);
    assert.ok(m.weight <= last && m.weight >= 0);
    assert.ok(last - m.weight < 0.025);
    last = m.weight;
  }
  for (let t = 0; t < WINDOW_VISIT.duration; t += 1 / 120) {
    const left = windowVisitMotion(t, -1), right = windowVisitMotion(t, 1);
    assert.equal(left.side, 'left'); assert.equal(right.side, 'right');
    assert.equal(left.look[0], -right.look[0]);
    assert.ok(right.weight >= 0 && right.weight <= 1);
    for (const [name, angles] of Object.entries(right.bones)) {
      assert.ok(BONES.includes(name));
      assert.ok(angles.every(a => Number.isFinite(a) && Math.abs(a) < 0.1));
    }
  }
});


test('window reach puts either wrist on the edge without a frame jump', () => {
  for (const out of [-1, 1]) {
    const rig = buildFigure(THREE), ik = makeIK(THREE), rest = poseFor('idle').bones;
    let previous = null;
    for (let t = 0; t < WINDOW_VISIT.duration; t += 1 / 120) {
      const motion = windowVisitMotion(t, out);
      for (const name of BONES) {
        const base = rest[name].map((v, i) => v + (motion.bones[name]?.[i] || 0));
        rig.setBone(name, base);
      }
      rig.root.updateMatrixWorld(true);
      const pole = rig.node(motion.side + 'UpperArm').getWorldPosition(new THREE.Vector3());
      const target = new THREE.Vector3(-out * WINDOW_VISIT.distance + out * 0.012, pole.y - 0.07, pole.z + 0.035);
      pole.add(new THREE.Vector3(out * 0.08, -0.22, 0.12));
      ik.reach(rig, motion.side, target, pole, motion.weight);
      rig.root.updateMatrixWorld(true);
      const wrist = rig.wrist(motion.side);
      assert.ok(wrist.toArray().every(Number.isFinite));
      if (motion.weight === 1) assert.ok(wrist.distanceTo(target) < 0.005, 'wrist stays on its window target');
      if (previous) assert.ok(wrist.distanceTo(previous) < 0.01, 'reach and release remain continuous');
      previous = wrist.clone();
    }
  }
});


test('character moods follow known cues and never infer sentiment from speech', () => {
  assert.equal(characterMood('thinking', null), 'focused');
  assert.equal(characterMood('idle', 'curious'), 'curious');
  assert.equal(characterMood('idle', 'think'), 'uncertain');
  assert.equal(characterMood('idle', 'smile'), 'amused');
  assert.equal(characterMood('speaking', null), null);
  assert.equal(characterMood('listening', null), null);
  for (const mood of CHARACTER_MOODS) {
    assert.ok(Object.values(characterAccent(mood, 0).face).every(v => v === 0));
    assert.equal(characterAccent(mood, 4).face[mood], 1);
    assert.equal(characterAccent(mood, -1).face[mood], 0);
    for (const angles of Object.values(characterAccent(mood).bones)) assert.ok(angles.every(a => Math.abs(a) <= 0.07));
  }
  assert.deepEqual(characterAccent('unknown').bones, {});
});

test('expressive brows return to neutral and a smile yields to speech', () => {
  const rig = buildFigure(THREE);
  const brow = rig.root.getObjectByName('expression-brow-1');
  const mouth = rig.root.getObjectByName('expression-mouth');
  const smile = rig.root.getObjectByName('expression-smile');
  rig.update(1 / 30);
  const rest = brow.position.y;
  rig.setExpression('curious', 1); rig.update(1 / 30);
  assert.ok(brow.position.y > rest + 0.01);
  rig.setExpression('curious', 0); rig.setExpression('amused', 1); rig.update(1 / 30);
  assert.ok(smile.material.opacity > 0.9);
  rig.setVisemes({ aa: 1 }); rig.update(1 / 30);
  assert.equal(smile.material.opacity, 0);
  assert.ok(mouth.scale.y > 1);
  rig.setExpression('amused', 0); rig.setVisemes({}); rig.update(1 / 30);
  assert.equal(brow.position.y, rest);
  assert.equal(smile.material.opacity, 0);
});


test('blinking uses whichever eyelids the model has', () => {
  assert.deepEqual(blinkExpressions(['blink', 'blinkLeft', 'blinkRight']), ['blink']);
  assert.deepEqual(blinkExpressions(['blinkLeft', 'blinkRight', 'happy']), ['blinkLeft', 'blinkRight']);
  assert.deepEqual(blinkExpressions(['EyeBlinkLeft', 'EyeBlinkRight']), ['EyeBlinkLeft', 'EyeBlinkRight']);
  assert.deepEqual(blinkExpressions(['happy']), []);
});
test('a normal blink closes and opens both eyes together, and leaves the mood on both sides', () => {
  assert.deepEqual(blinkPair(['blink', 'blinkLeft', 'blinkRight']), ['blinkLeft', 'blinkRight']);
  assert.equal(blinkPair(['blink']), null);
  let closed = false;
  for (let i = -2; i <= 15; i++) {
    const out = blinkWeights(i / 60, 0, 1, 1);
    assert.equal(out[0], out[1], `frame ${i}: ${out}`);
    if (out[0] > 0.5) closed = true;
  }
  assert.ok(closed);
  assert.deepEqual(blinkWeights(0.21, 0, 1, 1), [0, 0]);
  assert.deepEqual(blinkWeights(0, 0, 1, 1), [0, 0]);
  for (const heavy of [0.15, 0.4, 0.7]) {           // a mood's heavy lids stay equal after the blink
    const out = blinkWeights(0.21, 0, 1, 1);
    assert.equal(Math.max(heavy, out[0]), Math.max(heavy, out[1]));
  }
});
test('a face is layered parts: a smile is mouth, cheek and eyes; curious is brows and wider eyes', () => {
  const out = {};
  faceTargets(out, { mood: 'amused', strength: 1 });
  assert.ok(out.smile > 0.3 && out.cheek > 0.2 && out.eyeSquint > 0.08, JSON.stringify(out));
  faceTargets(out, { mood: 'curious', strength: 1 });
  assert.ok(out.browUp >= 0.28 && out.browTilt >= 0.09 && out.eyeWide >= 0.16 && out.smile < 0.1, JSON.stringify(out));
  faceTargets(out, { state: 'thinking' });
  assert.ok(out.browDown >= 0.09 && out.mouthPress >= 0.1 && out.smile === 0, JSON.stringify(out));
  faceTargets(out, { state: 'speaking', speechBeat: 1 });
  assert.ok(out.browUp >= 0.07 && out.cheek >= 0.02 && out.eyeSquint >= 0.015, JSON.stringify(out));
  faceTargets(out, { state: 'speaking', speechBeat: 0 });
  assert.equal(out.browUp, 0);
  faceTargets(out, { state: 'listening' });
  assert.ok(out.smile >= 0.1 && out.smile < 0.2);
  faceTargets(out, { happy: 1 });
  assert.ok(out.smile >= 0.45 && out.cheek >= 0.2 && out.eyeSquint >= 0.1);
  faceTargets(out, { state: 'idle' });
  for (const p of FACE_PARTS) assert.equal(out[p], 0);
});

test('the layered parts reach the model as shapes, and never as a blink', () => {
  const arkit = ['BrowInnerUp', 'BrowDownLeft', 'BrowDownRight', 'BrowOuterUpLeft', 'BrowOuterUpRight',
    'CheekSquintLeft', 'CheekSquintRight', 'EyeSquintLeft', 'EyeSquintRight', 'EyeWideLeft', 'EyeWideRight',
    'MouthSmileLeft', 'MouthSmileRight', 'MouthFrownLeft', 'MouthFrownRight', 'MouthPressLeft', 'MouthPressRight',
    'JawOpen', 'NoseSneerLeft', 'NoseSneerRight'];
  const face = vrmCharacterExpressions({ smile: 1, cheek: 0.8, eyeSquint: 0.6, browUp: 0.5, browDown: 0.4,
                                         mouthPress: 0.5, jaw: 0.3 }, arkit);
  assert.ok(face.MouthSmileLeft > 0.5 && face.CheekSquintLeft > 0.3 && face.EyeSquintLeft > 0.1);
  assert.ok(face.BrowInnerUp > 0.2 && face.BrowDownLeft > 0.15 && face.MouthPressLeft > 0.15);
  const tilted = vrmCharacterExpressions({ browUp: 0.5, browTilt: 0.4 }, arkit);
  assert.ok(tilted.BrowOuterUpLeft > tilted.BrowOuterUpRight);
  assert.equal(face.blink, undefined);
  const standard = ['happy', 'relaxed', 'surprised', 'angry', 'sad'];
  const vrm0 = vrmCharacterExpressions({ smile: 1, relaxed: 0.5, browUp: 0.6, eyeWide: 0.5, browDown: 0.4 }, standard);
  assert.ok(vrm0.happy >= 0.15 && vrm0.relaxed >= 0.5 && vrm0.surprised >= 0.2 && vrm0.angry >= 0.08);
  assert.equal(vrm0.blink, undefined);                     // eye squint would otherwise land on the eyelids
  const reused = { stale: 1 };
  vrmCharacterExpressions({}, standard, reused);
  assert.equal(reused.stale, 0);
});

test('a PerfectSync face map gets brows, cheeks and a smile that reaches the eyes', () => {
  const arkit = ['BrowInnerUp', 'BrowDownLeft', 'BrowDownRight', 'BrowOuterUpLeft', 'BrowOuterUpRight',
    'CheekSquintLeft', 'CheekSquintRight', 'EyeSquintLeft', 'EyeSquintRight', 'EyeWideLeft', 'EyeWideRight',
    'MouthSmileLeft', 'MouthSmileRight', 'MouthFrownLeft', 'MouthFrownRight', 'MouthPressLeft', 'MouthPressRight',
    'JawOpen', 'NoseSneerLeft', 'NoseSneerRight'];
  assert.equal(hasArkitFace(arkit), true);
  assert.equal(hasArkitFace(['MouthSmileLeft', 'MouthSmileRight']), false);
  const amused = vrmCharacterExpressions({ amused: 0.5 }, arkit);
  assert.ok(amused.MouthSmileLeft > 0.15 && amused.CheekSquintLeft > 0.15);
  assert.equal(amused.happy, undefined, 'the face map carries the expression, not a doubled preset');
  const happy = vrmCharacterExpressions({ happy: 1 }, arkit);
  assert.ok(happy.CheekSquintLeft >= 0.3 && happy.MouthSmileRight >= 0.5);
  const none = vrmCharacterExpressions({}, arkit);
  assert.equal(none.MouthSmileLeft, 0);                     // the smile goes when the mood does
  assert.equal(none.BrowInnerUp, 0);
  const custom = vrmCharacterExpressions({ curious: 0.7 }, [...arkit, 'curious']);
  assert.equal(custom.curious, 0.7);                        // the model's own expression wins
  assert.equal(custom.BrowInnerUp, 0);
});

test('imported avatars get restrained mood fallbacks without stale expressions', () => {
  const supported = ['happy', 'relaxed', 'sad', 'angry', 'Surprised'];
  const curious = vrmCharacterExpressions({ curious: 1 }, supported);
  assert.equal(curious.Surprised, 0.16);
  assert.equal(vrmCharacterExpressions({ uncertain: 1 }, supported).sad, 0.18);
  assert.equal(vrmCharacterExpressions({ focused: 1 }, supported).angry, 0.12);
  assert.equal(vrmCharacterExpressions({ amused: 1, happy: 0.8 }, supported).happy, 0.8);
  const neutral = vrmCharacterExpressions({}, supported);
  assert.ok(Object.values(neutral).every(v => v === 0));
  const custom = vrmCharacterExpressions({ curious: 0.7 }, [...supported, 'curious']);
  assert.equal(custom.curious, 0.7);
  assert.equal(custom.Surprised, 0, 'custom mood does not double up with its fallback');
  assert.deepEqual(vrmCharacterExpressions({ uncertain: 1 }, []), {});
});


test('the chin-pose arm eases in and out without slowing her attention', () => {
  for (const [state, previous] of [['thinking', 'idle'], ['speaking', 'thinking'], ['listening', 'thinking']]) {
    assert.equal(poseTransitionTime(state, previous, 'rightUpperArm'), 0.75);
    assert.equal(poseTransitionTime(state, previous, 'rightHand'), 0.75);
    assert.equal(poseTransitionTime(state, previous, 'head'), 0.3);
  }
  assert.equal(poseTransitionTime('speaking', 'listening', 'rightUpperArm'), 0.3);
});

test('listening: a nod comes at a pause after you said something, not on every word and not too often', () => {
  const run = (s, level, seconds) => { for (let t = 0; t < seconds; t += 1 / 30) s = listenStep(s, level, 1 / 30); return s; };
  let s = run(null, 0.05, 2);                                  // two seconds of talking
  s = run(s, 0.005, 0.2);                                      // a gap between words: nothing yet
  assert.equal(s.nod, null);
  s = run(s, 0.05, 0.5);
  s = run(s, 0.005, 0.5);                                      // a real pause
  assert.ok(s.nod != null && s.count === 1);
  // the nod itself: head first, the neck a moment after, and it's over within a second
  const at = x => listenNod({ ...s, nod: x });
  assert.ok(at(0.08).head[0] / 0.08 > at(0.08).neck[0] / 0.03, 'her head leads, the neck follows');
  assert.ok(at(0.18).head[0] > 0.07 && at(0.9).head[0] < 0.01);
  s = run(s, 0.005, 1);
  assert.deepEqual(listenNod(s), {}, 'over');
  // more talking and a pause soon after: no second nod yet
  s = run(run(s, 0.05, 1.5), 0.005, 0.6);
  assert.equal(s.count, 1);
  // a short word and a pause doesn't count
  s = run(run(s, 0.005, 8), 0.05, 0.5);
  s = run(s, 0.005, 0.6);
  assert.equal(s.count, 1);
  // noise between on and off doesn't start talking
  assert.equal(run(null, (LISTEN.on + LISTEN.off) / 2, 3).bout, 0);
  // the next one is a tilt
  s = run(run(s, 0.05, 2), 0.005, 0.6);
  assert.equal(s.count, 2);
  const tilt = listenNod({ ...s, nod: 0.4 });
  assert.ok(Math.abs(tilt.head[2]) > 0.05 && tilt.head[0] < 0.03);
});

test('between turns she remembers her last nod: no nod every turn, and dips and tilts keep taking turns', () => {
  const run = (s, level, seconds) => { for (let t = 0; t < seconds; t += 1 / 30) s = listenStep(s, level, 1 / 30); return s; };
  let s = run(run(null, 0.05, 2), 0.005, 0.5);
  assert.equal(s.count, 1);
  for (let t = 0; t < 2; t += 1 / 30) s = listenAway(s, 1 / 30);   // she answers briefly
  assert.ok(s.nod === null && s.bout === 0 && s.count === 1);
  s = run(run(s, 0.05, 2), 0.005, 0.5);                            // you go on: under 7 s since the last nod
  assert.equal(s.count, 1);
  for (let t = 0; t < 6; t += 1 / 30) s = listenAway(s, 1 / 30);
  s = run(run(s, 0.05, 2), 0.005, 0.5);
  assert.equal(s.count, 2, 'the next one, a tilt');
  assert.equal(listenAway(null, 1), null);
});

test('pointer reach lowers the elbow, comes forward, and points from the wrist toward the pointer', async () => {
  const { pointerReach, pointerDirection } = await import('./presence.mjs');
  for (const side of ['left', 'right']) {
    const r = pointerReach([0, 1, 0], side);
    assert.equal(r.forward, 0.2);
    assert.deepEqual(r.pole, [side === 'left' ? 0.12 : -0.12, 0.65, 0.12]);
  }
  assert.deepEqual(pointerDirection([1, 1, 1], [2, 1, 1]), [1, 0, 0]);
  assert.deepEqual(pointerDirection([1, 1, 1], [1, 1, 1]), [0, 0, 1]);
  const direction = pointerDirection([0, 0, 0], [1, 2, 3]);
  assert.ok(Math.abs(Math.hypot(...direction) - 1) < 1e-12);
  // A small articulated rig includes a fingertip, so this exercises the VRM hand-orientation path too.
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? 1 : -1, root = new THREE.Group();
    const upper = new THREE.Bone(), lower = new THREE.Bone(), hand = new THREE.Bone(), tip = new THREE.Bone();
    root.add(upper); upper.add(lower); lower.add(hand); hand.add(tip);
    lower.position.x = sign * 0.3; hand.position.x = sign * 0.25; tip.position.x = sign * 0.08;
    const rig = { root, node: name => ({ [side + 'UpperArm']: upper, [side + 'LowerArm']: lower, [side + 'Hand']: hand })[name],
      wrist: (_, out) => hand.getWorldPosition(out), fingerTip: (_, out) => tip.getWorldPosition(out) };
    const target = new THREE.Vector3(sign * 0.3, -0.15, 0.2), pole = new THREE.Vector3(sign * 0.12, -0.35, 0.12);
    const point = new THREE.Vector3().fromArray(pointerDirection(target.toArray(), [sign * 0.4, -0.1, 0.2]));
    const ik = makeIK(THREE);
    ik.reach(rig, side, target, pole, 1, point);
    const actual = tip.getWorldPosition(new THREE.Vector3()).sub(hand.getWorldPosition(new THREE.Vector3())).normalize();
    assert.ok(actual.dot(point) > 0.9999, 'fingers aim at the pointer instead of upright');
    const pointer = new THREE.Vector3(sign * 0.4, -0.1, 0.2);
    upper.quaternion.identity(); lower.quaternion.identity(); hand.quaternion.identity();
    const before = new THREE.Vector3().fromArray(pointerDirection(hand.getWorldPosition(new THREE.Vector3()).toArray(), pointer.toArray()));
    ik.reach(rig, side, target, pole, 1, before, null, pointer);
    const wrist = hand.getWorldPosition(new THREE.Vector3());
    const after = tip.getWorldPosition(new THREE.Vector3()).sub(wrist).normalize();
    assert.ok(after.dot(pointer.clone().sub(wrist).normalize()) > 0.9999, 'direction uses the reached wrist, not its old position');
    const bent = lower.quaternion.clone();
    upper.quaternion.identity(); lower.quaternion.identity(); hand.quaternion.identity();
    ik.reach(rig, side, target, pole, 1, point, { UpperArm: 0.3, LowerArm: 1, Hand: 1 });
    assert.ok(lower.quaternion.angleTo(bent) < 1e-7, 'IK release keeps the solved elbow bend while the upper arm lowers');
  }
});


test('sleeve target stays below the chest and fan stays forward on an articulated arm', () => {
  // Representative 30 cm upper arm / 25 cm forearm; spatial check complements the pose bounds.
  for (const side of [1, -1]) {
    const h = side === 1 ? 'left' : 'right', sign = side;
    const upper = new THREE.Bone(), lower = new THREE.Bone(), hand = new THREE.Bone();
    upper.add(lower); lower.add(hand);
    lower.position.x = sign * 0.3; hand.position.x = sign * 0.25;
    const apply = (bone, target, rest, weight) => {
      bone.quaternion.setFromEuler(new THREE.Euler(...rest));
      bone.quaternion.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(...target)), weight);
    };
    for (let t = 0; t < GESTURES.brushSleeve; t += 1 / 60) {
      const g = gesture('brushSleeve', t, side);
      apply(upper, g.bones[h + 'UpperArm'], [0, 0, -sign * 1.4], g.weights[h + 'UpperArm']);
      apply(lower, g.bones[h + 'LowerArm'], [0, -sign * 0.15, 0], g.weights[h + 'LowerArm']);
      const elbow = lower.getWorldPosition(new THREE.Vector3());
      const wrist = hand.getWorldPosition(new THREE.Vector3());
      const target = elbow.lerp(wrist, g.ik.along); target.y += g.ik.above;
      assert.ok(target.y < -0.15, `below chest on entry, hold and exit at ${t}`);
    }
    const fan = gesture('fingerFan', 2, side);
    upper.rotation.set(...fan.bones[h + 'UpperArm']); lower.rotation.set(...fan.bones[h + 'LowerArm'].slice(0, 3));
    lower.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), fan.bones[h + 'LowerArm'][3] || 0));
    const wrist = hand.getWorldPosition(new THREE.Vector3());
    assert.ok(wrist.z > 0.35 && wrist.z < 0.42, 'hand stays forward on the representative arm');
    assert.ok(wrist.y > -0.21 && wrist.y < -0.17, 'chest height rather than under the chin');
    assert.ok(wrist.x * sign > 0.12, 'hand sits out from her centre');
    hand.rotation.set(...fan.bones[h + 'Hand']);
    const rotation = hand.getWorldQuaternion(new THREE.Quaternion());
    const palmNormal = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
    const fingers = new THREE.Vector3(sign, 0, 0).applyQuaternion(rotation);
    assert.ok(Math.abs(palmNormal.z) > 0.5, 'fan plane faces the viewer instead of being edge-on');
    assert.ok(fingers.y > 0.85, 'fingers point up, clear of the sleeve');
  }
});


test('brace protects the upper chest without raising the hand over her mouth, on either side', () => {
  for (const side of [1, -1]) {
    const name = side === 1 ? 'right' : 'left', sign = -side;
    const upper = new THREE.Bone(), lower = new THREE.Bone(), hand = new THREE.Bone();
    upper.add(lower); lower.add(hand);
    lower.position.x = sign * 0.3; hand.position.x = sign * 0.25;
    const g = gesture('brace', 0.6, side);
    upper.rotation.set(...g.bones[name + 'UpperArm']); lower.rotation.set(...g.bones[name + 'LowerArm']);
    const wrist = hand.getWorldPosition(new THREE.Vector3());
    assert.ok(wrist.y < -0.05 && wrist.y > -0.1, 'wrist stays below shoulder height');
    assert.ok(Math.abs(wrist.x) < 0.03 && wrist.z > 0.3, 'forearm folds across the chest and stays forward');
  }
});


test('the dress seat puts her hands on her thighs, not between her knees', () => {
  for (const mood of ['sad', 'shy', 'sleepy', 'thinking', 'happy', 'amused', 'uncertain', 'angry', 'curious']) {
    const ik = bodyMood(mood, 1, { sitting: true, dressSit: true }).ik;
    assert.ok(ik, mood);
    for (const side of ['left', 'right']) {
      if (!ik[side]) continue;
      assert.ok(ik[side].at[1] >= 0.55, `${mood} ${side} hand is above the thigh`);
    }
  }
});

test('bell sleeves keep the forearms down instead of pointing the cuffs at the camera', () => {
  const bell = bodyMood('focused', 1, { bellSleeves: true }).arms;
  const old = bodyMood('focused', 1).arms;
  assert.ok(bell.leftLowerArm[1] > old.leftLowerArm[1] + 0.7);
  assert.ok(Math.abs(bell.leftUpperArm[2]) > 1.1);
  assert.equal(bodyMood('focused', 1, { bellSleeves: true }).hands.left, 'relaxed');
});

test('every body mood has a pose, fades with strength, and keeps the legs still when sitting', () => {
  for (const mood of BODY_MOODS) {
    const full = bodyMood(mood, 1, { t: 1.3 });
    assert.ok(Object.keys(full.bones).length > 0, mood);
    for (const angles of Object.values(full.bones)) assert.ok(angles.every(v => Number.isFinite(v)), mood);
    const none = bodyMood(mood, 0, { t: 1.3 });
    assert.deepEqual(none.bones, {}, mood);
    const half = bodyMood(mood, 0.5, { t: 1.3 }).bones;
    const strong = bodyMood(mood, 1, { t: 1.3 }).bones;
    for (const [name, angles] of Object.entries(half)) {
      assert.ok(Math.abs(angles[0]) <= Math.abs(strong[name][0]) + 1e-9, mood + ' ' + name);
    }
    const sitting = bodyMood(mood, 1, { sitting: true, t: 1.3 }).bones;
    for (const leg of ['hips', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot']) {
      assert.equal(sitting[leg], undefined, mood + ' ' + leg);
    }
  }
});

test('body moods come from what she is doing, and sleepiness wins', () => {
  assert.equal(bodyMoodFor({ state: 'thinking' }), 'thinking');
  assert.equal(bodyMoodFor({ gesture: 'curious' }), 'curious');
  assert.equal(bodyMoodFor({ gesture: 'wave' }), 'happy');
  assert.equal(bodyMoodFor({ gesture: 'sigh' }), 'sad');
  assert.equal(bodyMoodFor({ mood: 'amused' }), 'happy');
  assert.equal(bodyMoodFor({ tired: 0.8 }), null);       // tired at night: no head-down pose all evening
  assert.equal(bodyMoodFor({}), null);
});


test('mood arms are absolute targets, not idle-swing offsets', () => {
  for (const mood of ['thinking', 'curious', 'focused', 'amused', 'uncertain', 'angry']) {
    const body = bodyMood(mood, 1, { t: 1 });
    assert.ok(body.arms, mood);
    assert.equal(body.armWeight, 1, mood);
    for (const [name, angles] of Object.entries(body.arms)) {
      assert.ok(['leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand',
                 'leftShoulder', 'rightShoulder'].includes(name), mood + ' ' + name);
      assert.ok(angles.every(v => Number.isFinite(v)), mood + ' ' + name);
    }
  }
  assert.equal(bodyMood('thinking', 1, { t: 1 }).arms.rightUpperArm[2], 0.9);
  assert.equal(bodyMood('focused', 1, { t: 1 }).arms.leftUpperArm[2], -1.28);
  assert.ok(bodyMood('angry', 1, { t: 1 }).arms.rightUpperArm);
});

test('mood face turns stay under the limit, except shy', () => {
  for (const mood of BODY_MOODS) {
    if (mood === 'shy') continue;
    assert.ok(Math.abs(headTurn(bodyMood(mood, 1, { t: 0.7 }).bones)) <= HEAD_TURN_LIMIT + 1e-9, mood);
  }
  for (const mood of ['amused', 'uncertain', 'sleepy', 'angry', 'curious']) {
    assert.ok(Math.abs(headTurn(bodyMood(mood, 1, { sitting: true, t: 0.7 }).bones)) <= HEAD_TURN_LIMIT + 1e-9, mood);
  }
  const tooFar = { spine: [0, 0.3, 0], chest: [0, 0.2, 0], neck: [0, 0.2, 0], head: [0, 0.3, 0] };
  limitHeadTurn(tooFar);
  assert.ok(Math.abs(headTurn(tooFar) - HEAD_TURN_LIMIT) < 1e-9);
  const otherWay = { head: [0, -1.2, 0] };
  limitHeadTurn(otherWay);
  assert.equal(headTurn(otherWay), -HEAD_TURN_LIMIT);
});

test('the seated moods that anchor both hands do it in her own frame', () => {
  for (const mood of ['amused', 'uncertain', 'sleepy', 'angry', 'curious']) {
    const body = bodyMood(mood, 1, { sitting: true, t: 1.2 });
    assert.ok(body.ik, mood);
    for (const side of ['left', 'right']) {
      const target = body.ik[side];
      assert.ok(Array.isArray(target.at) && target.at.length === 3, mood + ' ' + side);
      assert.ok(Array.isArray(target.pole) && target.pole.length === 3, mood + ' ' + side);
      assert.ok([...target.at, ...target.pole].every(Number.isFinite), mood + ' ' + side);
      if (target.point) assert.ok(target.point.length === 3 && target.point.every(Number.isFinite), mood + ' finger direction');
      assert.ok(target.at[1] > 0.6 && target.at[1] < 0.85, mood + ' ' + side + ' height');
      assert.ok(target.at[2] > 0.05 && target.at[2] < 0.25, mood + ' ' + side + ' in front');
    }
    // the standing arm targets are gone: the seated IK owns both arms
    assert.equal(body.arms?.leftUpperArm, undefined, mood);
    assert.equal(body.arms?.rightLowerArm, undefined, mood);
  }
  for (const mood of ['happy', 'excited', 'sad', 'surprised', 'thinking']) {
    assert.equal(bodyMood(mood, 1, { sitting: true, t: 1.2 }).ik, null, mood);
  }
  assert.equal(bodyMood('amused', 1, { sitting: true, perched: true }).ik, null);
  assert.deepEqual(bodyMood('uncertain', 1, { sitting: true, t: 1 }).ik.right.point, [0, 0.65, 0.76]);
});

test('a sentence mood from Python wins, repeats without a restart, and a very short change is skipped', () => {
  const first = bodyCueStep(null, { name: 'sad', strength: 0.6, seconds: 2 }, 10);
  assert.deepEqual({ name: first.name, start: first.start, until: first.until }, { name: 'sad', start: 10, until: 12 });
  const same = bodyCueStep(first, { name: 'sad', strength: 0.8, seconds: 1 }, 10.6);
  assert.equal(same.start, 10);                       // the same mood keeps going, no restart
  assert.equal(same.until, 12);
  assert.equal(same.strength, 0.8);
  const short = bodyCueStep(same, { name: 'happy', strength: 0.7, seconds: BODY_CUE_MIN_SWITCH - 0.1 }, 10.9);
  assert.equal(short.name, 'sad');                    // a flicker does not replace it
  const long = bodyCueStep(short, { name: 'happy', strength: 0.7, seconds: 1.2 }, 11.0);
  assert.equal(long.name, 'happy');
  assert.equal(long.start, 11.0);
  const expired = { name: 'sad', strength: 0.6, start: 0, until: 1 };
  assert.equal(bodyCueStep(expired, { name: 'happy', strength: 0.7, seconds: 0.3 }, 5).name, 'happy');
});

test('cutBodyCue shortens an active sentence mood smoothly on interrupt without extending a nearly-done cue', () => {
  const active = { name: 'excited', strength: 0.9, start: 10, until: 18 };
  const cut = cutBodyCue(active, 11, 0.45);
  assert.equal(cut.name, 'excited');
  assert.equal(cut.until, 11.45);
  const endingSoon = { name: 'happy', strength: 0.7, start: 10, until: 11.1 };
  assert.equal(cutBodyCue(endingSoon, 11, 0.45).until, 11.1);
  assert.equal(cutBodyCue(endingSoon, 12, 0.45), null);
  assert.equal(cutBodyCue(null, 11), null);
});

test('the Python mood is chosen before the slow base and the automatic guess, and expires', () => {
  const say = { name: 'sad', strength: 0.6, start: 10, until: 12 };
  const base = { name: 'angry', strength: 0.3, start: 5, until: 95 };
  let pick = bodyMoodChoice(say, base, 'happy', 10.5);
  assert.equal(pick.name, 'sad');
  assert.equal(pick.from, 'sentence');
  pick = bodyMoodChoice(say, base, 'happy', 12.5);
  assert.equal(pick.name, 'angry');
  assert.equal(pick.from, 'base');
  assert.deepEqual(bodyMoodChoice(null, null, 'happy', 1), { name: 'happy', strength: null, from: 'auto' });
  assert.equal(bodyMoodChoice(null, null, null, 1), null);
});

test('a body cue fades in and out instead of snapping', () => {
  const cue = { name: 'sad', strength: 0.6, start: 10, until: 12 };
  assert.equal(bodyCueLevel(cue, 10), 0);
  assert.equal(bodyCueLevel(cue, 10.2), 1);
  assert.ok(bodyCueLevel(cue, 11.9) > 0 && bodyCueLevel(cue, 11.9) < 1);
  assert.equal(bodyCueLevel(cue, 12), 0);
  assert.equal(bodyCueActive(cue, 12), null);
});

test('angry folds her forearms across her chest instead of dropping her arms', () => {
  const arms = bodyMood('angry', 1, { t: 1.1 }).arms;
  assert.ok(arms.leftUpperArm[2] < -0.7 && arms.leftUpperArm[2] > -1.1, 'left elbow down and out');
  assert.ok(arms.rightUpperArm[2] > 1.0, 'right elbow down and out');
  assert.ok(arms.leftLowerArm[1] < -1.0, 'left forearm folded');
  assert.ok(arms.rightLowerArm[1] > 1.4, 'right forearm folded');
  assert.equal(bodyMood('angry', 1, { t: 1.1 }).ik, null);
});

test('the thick hoodie on the floor keeps her hands on her knees in every mood (no arm pose, no hand targets)', () => {
  for (const mood of ['sad', 'shy', 'thinking', 'happy', 'curious', 'angry', 'amused', 'focused', 'sleepy', 'excited', 'uncertain', 'surprised']) {
    const b = bodyMood(mood, 1, { sitting: true, hoodie: true });
    assert.equal(b.ik, null, mood);
    assert.ok(!b.arms || !Object.keys(b.arms).some(n => /Arm|Hand/.test(n)), mood);
    assert.ok(!Object.keys(b.bones).some(n => /UpperArm|LowerArm|Hand$/.test(n) && b.bones[n].some(v => v)), mood);
  }
  // the old slim models still place their seated hands
  assert.ok(bodyMood('amused', 1, { sitting: true }).ik?.left);
});

test('perched on a window edge, moods keep her hands resting on her thighs instead of applying standing arms', () => {
  for (const mood of BODY_MOODS) {
    const b = bodyMood(mood, 1, { perched: true, hoodie: true });
    assert.equal(b.ik, null, mood);
    assert.ok(!b.arms || !Object.keys(b.arms).some(n => /UpperArm|LowerArm|Hand$/.test(n)), mood);
    assert.ok(!Object.keys(b.bones).some(n => /UpperArm|LowerArm|Hand$/.test(n) && b.bones[n].some(v => v)), mood);
  }
});

test('seated and perched moods soften downward head pitch so she never stares permanently at her lap', () => {
  for (const mood of ['sad', 'sleepy', 'shy', 'angry']) {
    const stand = bodyMood(mood, 1, { t: 0.5 }).bones;
    const floor = bodyMood(mood, 1, { sitting: true, hoodie: true, t: 0.5 }).bones;
    const edge = bodyMood(mood, 1, { perched: true, hoodie: true, t: 0.5 }).bones;
    const standDrop = (stand.head?.[0] || 0) + (stand.neck?.[0] || 0);
    const floorDrop = (floor.head?.[0] || 0) + (floor.neck?.[0] || 0);
    const edgeDrop = (edge.head?.[0] || 0) + (edge.neck?.[0] || 0);
    assert.ok(edgeDrop < standDrop, `${mood} perched softens head drop (${edgeDrop.toFixed(3)} vs ${standDrop.toFixed(3)})`);
    assert.ok(floorDrop < 0.18, `${mood} floor head+neck drop stays gentle (${floorDrop.toFixed(3)})`);
    assert.ok(edgeDrop < 0.14, `${mood} perched head+neck drop stays gentle (${edgeDrop.toFixed(3)})`);
  }
});

test('explicit body moods drive matching facial expressions and distinct hoodie arm poses', () => {
  for (const mood of ['angry', 'sad', 'surprised', 'sleepy', 'curious', 'uncertain', 'focused', 'amused']) {
    const f = bodyMoodFace(mood, 1);
    assert.ok(f[mood] > 0.5, `${mood} drives face mood channel`);
  }
  assert.ok(bodyMoodFace('thinking', 1).focused > 0.4);
  const out = {};
  faceTargets(out, { state: 'idle', bodyMood: 'happy', bodyStrength: 1 });
  assert.ok(out.smile > 0.3 && out.cheek > 0.15);
  faceTargets(out, { state: 'idle', bodyMood: 'angry', bodyStrength: 1 });
  assert.ok(out.browDown > 0.25 && out.mouthPress > 0.15);
  faceTargets(out, { state: 'idle', bodyMood: 'surprised', bodyStrength: 1 });
  assert.ok(out.eyeWide > 0.4 && out.browUp > 0.3);
  // Hoodie moods are distinct poses, not one copy-pasted arm target
  const c = bodyMood('curious', 1, { hoodie: true }).arms.rightUpperArm;
  const u = bodyMood('uncertain', 1, { hoodie: true }).arms.rightUpperArm;
  const a = bodyMood('amused', 1, { hoodie: true }).arms.rightUpperArm;
  assert.ok(Math.abs(c[0] - u[0]) > 0.2 && Math.abs(u[0] - a[0]) > 0.2, 'hoodie moods have distinct arm silhouettes');
});

test('standing face-contact moods emit faceIk while seated/perched/walking clear it, and standing moods are asymmetric', () => {
  for (const [mood, kind] of [['curious', 'chin'], ['thinking', 'chin'], ['amused', 'mouth']]) {
    const stand = bodyMood(mood, 1, { hoodie: true, t: 0.8 });
    assert.equal(stand.faceIk?.kind, kind, `${mood} standing emits ${kind} faceIk`);
    assert.equal(bodyMood(mood, 1, { sitting: true, hoodie: true, t: 0.8 }).faceIk, null, `${mood} floor sit clears faceIk`);
    assert.equal(bodyMood(mood, 1, { perched: true, hoodie: true, t: 0.8 }).faceIk, null, `${mood} perched clears faceIk`);
    assert.equal(bodyMood(mood, 1, { walking: true, hoodie: true, t: 0.8 }).faceIk, null, `${mood} walking clears faceIk`);
  }
  // Standing two-handed moods break robotic left/right mirror symmetry
  for (const mood of ['happy', 'excited', 'surprised', 'shy', 'sad', 'sleepy']) {
    const arms = bodyMood(mood, 1, { hoodie: true, t: 0 }).arms;
    const l = arms.leftUpperArm, r = arms.rightUpperArm;
    const diff = Math.abs(l[0] - r[0]) + Math.abs(l[2] + r[2]) + Math.abs((l[3] || 0) - (r[3] || 0));
    assert.ok(diff > 0.02, `${mood} standing arms are subtly asymmetric (diff=${diff.toFixed(3)})`);
  }
  assert.ok(bodyMoodFace('thinking', 1).thinking > 0.5, 'thinking drives its own contemplative face channel');
  assert.ok(bodyMoodFace('shy', 1).shy > 0.5, 'shy drives its own shy face channel');
  assert.ok(bodyMood('focused', 1, { hoodie: true, t: 0 }).arms.leftUpperArm[0] <= -0.30, 'focused clears hoodie chest');
});

test('moodDynamics scales movement tempo, spring responsiveness, blink cadence, and happyEyes', () => {
  const excited = moodDynamics('excited', 1, 0);
  const sleepy = moodDynamics('sleepy', 1, 0.8);
  assert.ok(excited.idleTempo > 1.15 && excited.followScale < 0.85 && excited.headHzScale > 1.15);
  assert.ok(excited.happyEyesBoost > 0.15);
  assert.ok(sleepy.idleTempo < 0.78 && sleepy.followScale > 1.25 && sleepy.blinkSlowScale > 1.20);
  assert.equal(sleepy.happyEyesBoost, 0);
  // Bounded even at extreme values
  assert.ok(moodDynamics('sleepy', 2, 2).idleTempo >= 0.68);
});

test('planIdleFollowUp chains complementary second beats and prefers pushBook when near a prop', () => {
  const afterLook = planIdleFollowUp('lookAround', { perched: false, settledCalm: 0.5 }, 0.1, 0.2);
  assert.ok(afterLook && afterLook.delay > 0.5 && ['daydream', 'tailGlance', 'quietGlance', 'smile'].includes(afterLook.act.gesture));
  const afterStrollProp = planIdleFollowUp('stroll', { perched: false, nearProp: true }, 0.2, 0.4);
  assert.equal(afterStrollProp?.act.gesture, 'pushBook');
  const afterPerch = planIdleFollowUp('perch', { perched: true, canCross: true }, 0.1, 0.1);
  assert.equal(afterPerch?.act.gesture, 'crossAnkles');
  for (const finished of ['stroll', 'curious', 'lookAround']) {
    for (let i = 0; i < 20; i++) {
      const fu = planIdleFollowUp(finished, { perched: false }, 0.05, i / 20);
      assert.notEqual(fu?.act.gesture, 'swayHum');
    }
  }
  assert.equal(planIdleFollowUp('lookAround', {}, 0.99, 0.5), null);
  assert.equal(planIdleFollowUp('unknownAction', {}, 0.1, 0.5), null);
});

test('cursorBreezeStep triggers directional hair/eye/lean impulse on fast cursor whip and ignores normal hover', () => {
  let s = cursorBreezeStep(null, -0.55, 0.85, false, 1.0, 1 / 60);
  assert.equal(s.justTriggered, false);
  // Gentle normal hover (< 2.2 m/s) — even when batched on the same animation tick — does NOT trigger a glitch
  s = cursorBreezeStep(s, -0.50, 0.85, true, 1.001, 1 / 60);
  assert.equal(s.justTriggered, false);
  // Render-loop decay with `undefined` must NOT erase last pointer (x, y, t)
  s = cursorBreezeStep(s, undefined, undefined, false, 1.08, 1 / 60);
  assert.equal(s.x, -0.50);
  // Fast horizontal whip (> 1.85 m/s) straight across her head between 15 Hz polls
  s = cursorBreezeStep(s, 0.55, 0.86, true, 1.147, 0.067);
  assert.equal(s.justTriggered, true);
  assert.ok(s.weight < 1e-6, 'starts smoothly near 0 on trigger frame');
  s = cursorBreezeStep(s, undefined, undefined, false, 1.24, 0.09);
  assert.ok(s.weight > 0.4 && s.breezeX > 0.10 && s.lookX > 0.20 && s.leanZ < -0.02 && s.surprised > 0.05);
  // Decays cleanly back to 0
  s = cursorBreezeStep(s, null, null, false, 2.5, 0.05);
  assert.equal(s.weight, 0);

  const known = new Set();
  assert.equal(trackWindowEdges(known, [{ id: 10, x: 200 }], []), 0, 'first seed stays silent');
  assert.equal(trackWindowEdges(known, [{ id: 10, x: 200 }, { id: 11, x: -250 }], []), -1, 'new left window flags -1');
  assert.equal(trackWindowEdges(known, [{ id: 11, x: -250 }], []), 0, 'existing window stays silent');
});

test('seatBalanceStep triggers inertia counter-lean on window shift and precarious wobble on seat loss', () => {
  // Micro 2 px jitter is ignored
  let s = seatBalanceStep(null, { dx: 2, dy: 1, lost: false }, 1.0, 1 / 60);
  assert.equal(s.justTriggered, false);
  assert.equal(s.weight, 0);
  // Sliding window right (+60 px) pitches Aria left (-dir) briefly with balance arms
  s = seatBalanceStep(s, { dx: 60, dy: 0, lost: false }, 1.05, 1 / 60);
  assert.equal(s.justTriggered, true);
  s = seatBalanceStep(s, null, 1.13, 1 / 60);
  assert.ok(s.weight > 0.5 && s.leanZ < -0.02 && s.armOut > 0.10 && s.lookY < -0.20 && s.surprised > 0.05);
  // Decays back to 0 cleanly
  s = seatBalanceStep(s, null, 2.2, 0.05);
  assert.equal(s.weight, 0);
  // Lost seat triggers a precarious balance wobble before hopDown
  s = seatBalanceStep(s, { dx: 0, dy: 0, lost: true }, 3.0, 1 / 60);
  assert.equal(s.justTriggered, true);
  s = seatBalanceStep(s, null, 3.10, 1 / 60);
  assert.ok(s.weight > 0.5 && s.armOut > 0.10 && s.surprised > 0.1);
});

test('faceTargets drives living brow/eye micro-expressions across listening, thinking, and speaking', () => {
  const l1 = {}, l2 = {};
  faceTargets(l1, { state: 'listening', t: 0.5 });
  faceTargets(l2, { state: 'listening', t: 3.2 });
  assert.ok(l1.cheek > 0 && l1.eyeWide > 0, 'listening has soft cheek warmth and attentive eyes');
  assert.notEqual(l1.browUp, l2.browUp, 'listening brows breathe subtly over time');

  const th1 = {}, th2 = {};
  faceTargets(th1, { state: 'thinking', t: 0.5 });
  faceTargets(th2, { state: 'thinking', t: 4.0 });
  assert.notEqual(th1.browTilt, th2.browTilt, 'thinking brow tilt shifts naturally over time');

  const sp = {};
  faceTargets(sp, { state: 'speaking', speechBeat: 1 });
  assert.ok(sp.browUp >= 0.12 && sp.eyeWide >= 0.05 && sp.browTilt >= 0.08, 'speaking emphasis lifts brows and eyes');

  // turnCue starts with a brief forward anticipation gather before the speaking intake lift, with spine & staggered shoulders
  const anti = turnCue('thinking', 'speaking', 0.04).bones;
  const peak = turnCue('thinking', 'speaking', 0.36).bones;
  assert.ok(anti.chest[0] > 0 && peak.chest[0] < -0.05, 'anticipation dip before brisk speaking intake');
  assert.ok(peak.spine[0] < 0 && peak.leftShoulder[2] !== -peak.rightShoulder[2], 'spine joins and shoulders stagger');
});

test('microExpressionStep drives 0.10–0.18 base mood, double-blink anti-chaining, eyelid clamping, and turn/jump/speech cues', () => {
  const m = createMicroExpressions(0.42);
  // 1) Awake idle maintains a subtle 0.10–0.18 living base mood that yields to strong conflicting emotions
  microExpressionStep(m, { t: 1.0, state: 'idle' }, 1 / 60);
  assert.ok(m.baseMood >= 0.10 && m.baseMood <= 0.18, `baseMood in [0.10, 0.18]: ${m.baseMood}`);
  assert.ok(m.parts.relaxed >= 0.10 && m.parts.smile > 0.02, 'warm idle micro-expression');
  microExpressionStep(m, { t: 1.1, state: 'idle', angry: 1 }, 1 / 60);
  assert.ok(m.baseMood < 0.04, `angry suppresses warm baseMood: ${m.baseMood}`);

  // 2) Forced high random values (> 0.90) trigger one double-blink beat, then block triple-blinking on the next beat
  const mb = createMicroExpressions(0.5);
  mb.blinkAt = 1.0;
  microExpressionStep(mb, { t: 1.25, state: 'idle' }, 1 / 60, 0.95);
  const firstGap = mb.blinkAt - 1.25;
  assert.ok(firstGap > 0.10 && firstGap < 0.16 && mb.wasDouble === true, `double blink scheduled: ${firstGap}`);
  assert.ok(mb.strength >= 0.78 && mb.strength <= 0.89, `softer second flutter: ${mb.strength}`);
  const afterSecond = mb.blinkAt + 0.25;
  microExpressionStep(mb, { t: afterSecond, state: 'idle' }, 1 / 60, 0.95);
  assert.ok(mb.blinkAt - afterSecond >= 2.35 && mb.wasDouble === false, 'never chains into a triple blink');
  assert.equal(triggerMicroBlink(mb, afterSecond + 0.05, 0.8), false, 'refractory gap blocks machine-gun blinks');

  // 3) Preset/ARKit blink clamping prevents happy/sad eyelid double-closure
  const presetBlink = vrmCharacterExpressions({ happy: 0.9, sad: 0.6 }, ['happy', 'sad', 'relaxed'], {}, 1);
  assert.ok(presetBlink.happy < 0.10, `happy preset yields during blink: ${presetBlink.happy}`);
  const effPreset = clampPresetBlink(1, { happy: 0.25, sad: 0.5 });
  assert.ok(effPreset > 0.5 && effPreset < 0.65, `preset blink clamped cleanly: ${effPreset}`);

  // 4) Turn, 3-phase jump (prep -> air -> land), and speech onset/flux reactions
  const mt = createMicroExpressions(0.3);
  for (let i = 0; i < 6; i++) microExpressionStep(mt, { t: 2 + i / 60, state: 'idle', turnDir: -1, turnU: 0.35 }, 1 / 60);
  assert.ok(mt.parts.browUp > 0.13 && mt.parts.browTilt < -0.04 && mt.parts.eyeWide > 0.05, 'walking turn lifts & tilts brows');

  const mj = createMicroExpressions(0.3);
  microExpressionStep(mj, { t: 3.0, state: 'idle', jumpPrep: 0.9 }, 1 / 60);
  assert.ok(mj.parts.browDown > 0.10 && mj.parts.eyeSquint > 0.09, 'jump crouch gathers brows & squints');
  microExpressionStep(mj, { t: 3.2, state: 'idle', jumpAir: 0.95 }, 1 / 60);
  assert.ok(mj.parts.browUp > 0.22 && mj.parts.eyeWide > 0.22, 'airborne flight lifts brows & widens eyes');
  microExpressionStep(mj, { t: 3.5, state: 'idle', jumpAir: 0, jumpLand: 0.8, jumpDy: -0.25 }, 1 / 60);
  assert.ok(mj.parts.eyeSquint > 0.15 && mj.landPulse > 0.8, 'landing absorbs with brief squint');

  const ms = createMicroExpressions(0.3);
  microExpressionStep(ms, { t: 4.0, state: 'idle', talk: 0 }, 1 / 60);
  for (let i = 1; i <= 6; i++) microExpressionStep(ms, { t: 4.0 + i / 60, state: 'speaking', talk: 0.65 }, 1 / 60);
  assert.ok(ms.parts.browUp > 0.14 && ms.parts.eyeWide > 0.06, 'speech onset & voice flux lift brows and eyes');
});

test('hoverNoticeStep, quietMicroBreath, and listenContour add subtle micro-awareness without arm drift or pops', () => {
  // 1) hoverNoticeStep triggers when cursor calmly enters after >= 1.8 s away, then respects 7 s cooldown
  let h = hoverNoticeStep(null, 0.8, 0.8, 0);
  assert.equal(h.justTriggered, false);
  h = hoverNoticeStep(h, undefined, undefined, 2.0);
  h = hoverNoticeStep(h, 0.12, 0.76, 2.1);
  assert.equal(h.justTriggered, true);
  h = hoverNoticeStep(h, undefined, undefined, 2.30);
  assert.ok(h.weight > 0.5 && h.browUp > 0.08 && h.smile > 0.06 && h.headTilt < -0.02);
  // Leaving and re-entering within 7 s cooldown does not re-trigger
  h = hoverNoticeStep(h, 0.9, 0.9, 3.0);
  h = hoverNoticeStep(h, 0.10, 0.76, 5.2);
  assert.equal(h.justTriggered, false);

  // 2) quietMicroBreath stays 0 when busy/early, touches upper body only, and keeps < 0.002 rad/frame continuity
  const qb = quietMicroBreath(8, 5);
  assert.equal(qb.weight, 0);
  let sawInhale = false, sawExhale = false, maxBoneStep = 0;
  let prevChest = 0;
  for (let t = 0; t < 25; t += 1 / 60) {
    quietMicroBreath(t, 20, { tired: 0.3 }, qb);
    assert.ok(!('leftUpperArm' in qb.bones) && !('rightHand' in qb.bones), 'never moves arms or IK hands');
    if (qb.bones.chest[0] < -0.015) sawInhale = true;
    if (qb.bones.chest[0] > 0.010 && qb.relaxed > 0.08) sawExhale = true;
    maxBoneStep = Math.max(maxBoneStep, Math.abs(qb.bones.chest[0] - prevChest));
    prevChest = qb.bones.chest[0];
  }
  assert.ok(sawInhale && sawExhale && maxBoneStep < 0.002, `smooth staggered quiet breath (maxStep=${maxBoneStep.toFixed(5)})`);

  // 3) listenContour tracks live speech before pause-nod and clears on silence
  let ls = null;
  for (let i = 0; i < 20; i++) ls = listenStep(ls, 0.08, 1 / 30);
  const lc = listenContour(ls, 0.08, 1.2);
  assert.ok(lc.weight > 0.5 && lc.headPitch > 0.008 && lc.browUp > 0.05);
  assert.equal(listenContour({ ...ls, talking: false }, 0, 1.5).weight, 0);
});
