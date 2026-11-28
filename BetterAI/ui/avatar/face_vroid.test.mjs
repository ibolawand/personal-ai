import test from 'node:test';
import assert from 'node:assert/strict';
import { VROID_FACE, VROID_MOODS, hasVroidFace, vroidFaceExpressions, clampVroidBlink } from './face_vroid.mjs';

const names = new Set([
  'Fcl_ALL_Surprised', 'Fcl_ALL_Sorrow', 'Fcl_ALL_Angry', 'Fcl_BRW_Surprised', 'Fcl_BRW_Angry', 'Fcl_BRW_Joy', 'Fcl_BRW_Fun', 'Fcl_BRW_Sorrow',
  'Fcl_EYE_Surprised', 'Fcl_EYE_Spread', 'Fcl_EYE_Joy', 'Fcl_EYE_Joy_L', 'Fcl_EYE_Joy_R', 'Fcl_EYE_Fun', 'Fcl_EYE_Sorrow', 'Fcl_EYE_Angry',
  'Fcl_EYE_Close', 'Fcl_EYE_Close_L', 'Fcl_EYE_Close_R',
  'Fcl_MTH_Joy', 'Fcl_MTH_Fun', 'Fcl_MTH_Up', 'Fcl_MTH_Neutral', 'Fcl_MTH_Close', 'Fcl_MTH_Small', 'Fcl_MTH_Sorrow', 'Fcl_MTH_Angry',
  'Fcl_MTH_Large', 'Fcl_MTH_U', 'Fcl_MTH_SkinFung_L', 'Fcl_MTH_SkinFung_R',
]);
const total = (out, prefix) => Object.entries(out).filter(([n]) => n.startsWith(prefix)).reduce((a, [, w]) => a + w, 0);

test('every VRoid face weight names a real Fcl morph', () => {
  for (const table of [VROID_FACE, VROID_MOODS]) for (const rows of Object.values(table)) for (const [name] of rows)
    assert.ok(names.has(name), name);
  assert.equal(hasVroidFace(names), true);
  assert.equal(hasVroidFace(new Set(['Fcl_BRW_Surprised'])), false);
});

test('the VRoid face mixes stay inside one expression per region', () => {
  const out = vroidFaceExpressions({ smile: 1, cheek: 1, eyeSquint: 1, browUp: 1, browDown: 1,
    mouthPress: 1, jaw: 1, amused: 1, uncertain: 1, curious: 1, focused: 1 }, names, { tired: 1, wink: 1 });
  assert.ok(total(out, 'Fcl_BRW') <= 1 + 1e-9, JSON.stringify(out));
  assert.ok(total(out, 'Fcl_EYE') <= 1 + 1e-9, JSON.stringify(out));
  assert.ok(total(out, 'Fcl_MTH') <= 1 + 1e-9, JSON.stringify(out));
  assert.ok(total(out, 'Fcl_HA') <= 1 + 1e-9);
  for (const name in out) assert.ok(names.has(name), name);
});

test('a smile uses one mouth mix, and speaking pulls the mouth back for the vowels', () => {
  const quiet = vroidFaceExpressions({ smile: 1 }, names, { speaking: 0 });
  const talking = vroidFaceExpressions({ smile: 1 }, names, { speaking: 1 });
  assert.ok(quiet.Fcl_MTH_Joy > 0.4 && quiet.Fcl_MTH_Joy < 0.9);
  assert.ok(total(talking, 'Fcl_MTH') < total(quiet, 'Fcl_MTH') && talking.Fcl_MTH_Joy < quiet.Fcl_MTH_Joy);
  for (const vowel of ['Fcl_MTH_A', 'Fcl_MTH_I', 'Fcl_MTH_U', 'Fcl_MTH_E', 'Fcl_MTH_O']) {
    assert.equal(quiet[vowel], undefined);
    assert.equal(talking[vowel], undefined);
  }
});

test('after a blink both eyelids return to the mood together; only a wink is one-sided', () => {
  const blink = vroidFaceExpressions({}, names, { tired: 1, blink: 1 });
  assert.equal(blink.Fcl_EYE_Close_L || 0, 0);
  assert.equal(blink.Fcl_EYE_Close_R || 0, 0);
  const after = vroidFaceExpressions({}, names, { tired: 1, blink: 0 });
  assert.equal(after.Fcl_EYE_Close_L, after.Fcl_EYE_Close_R);
  assert.ok(after.Fcl_EYE_Close_L > 0);
  const wink = vroidFaceExpressions({}, names, { wink: 1, winkSide: 1, blink: 0 });
  assert.ok(wink.Fcl_EYE_Close_L > 0 && (wink.Fcl_EYE_Close_R || 0) === 0);
});

test('the new expressions come from the right VRoid morphs', () => {
  const smirk = vroidFaceExpressions({ amused: 1 }, names);
  assert.ok(smirk.Fcl_EYE_Joy_L > 0 && smirk.Fcl_MTH_SkinFung_L > 0);
  const sleepy = vroidFaceExpressions({}, names, { tired: 1 });
  assert.ok(sleepy.Fcl_EYE_Close_L > 0 && sleepy.Fcl_EYE_Close_R > 0 && sleepy.Fcl_BRW_Sorrow > 0);
  const pout = vroidFaceExpressions({ uncertain: 1 }, names);
  assert.ok(pout.Fcl_MTH_U > 0 && pout.Fcl_MTH_Small > 0);
  const wink = vroidFaceExpressions({}, names, { wink: 1, winkSide: -1 });
  assert.ok(wink.Fcl_EYE_Close_R > 0 && wink.Fcl_EYE_Close_L === undefined);
  const blinking = vroidFaceExpressions({}, names, { wink: 1, winkSide: -1, blink: 1 });
  assert.equal(blinking.Fcl_EYE_Close_R, undefined);       // a blink already shuts the eye: no extra close
  const curious = vroidFaceExpressions({ curious: 1 }, names);
  assert.ok(curious.Fcl_BRW_Surprised > 0 && curious.Fcl_EYE_Surprised > 0);
  const focused = vroidFaceExpressions({ focused: 1 }, names);
  assert.ok(focused.Fcl_BRW_Angry > 0 && focused.Fcl_MTH_Close > 0);
  for (const [mood, shape] of [['surprised', 'Fcl_ALL_Surprised'], ['sad', 'Fcl_ALL_Sorrow'], ['angry', 'Fcl_ALL_Angry']]) {
    const out = vroidFaceExpressions({ [mood]: 1 }, names);
    assert.ok(out[shape] > 0, mood);
  }
  const sleepyMood = vroidFaceExpressions({ sleepy: 1 }, names, { blink: 0 });
  assert.ok(sleepyMood.Fcl_EYE_Close_L > 0 && sleepyMood.Fcl_EYE_Close_R > 0 && sleepyMood.Fcl_BRW_Sorrow > 0);
  const sleepyBlink = vroidFaceExpressions({ sleepy: 1 }, names, { blink: 1 });
  assert.equal(sleepyBlink.Fcl_EYE_Close_L || 0, 0);
  const shy = vroidFaceExpressions({ shy: 1 }, names);
  assert.ok(shy.Fcl_BRW_Sorrow > 0 && shy.Fcl_EYE_Joy > 0 && shy.Fcl_MTH_Small > 0);
  const thinking = vroidFaceExpressions({ thinking: 1 }, names);
  assert.ok(thinking.Fcl_BRW_Sorrow > 0 && thinking.Fcl_MTH_Small > 0);
  const sad = vroidFaceExpressions({ sad: 1 }, names);
  assert.ok(sad.Fcl_ALL_Sorrow > 0 && sad.Fcl_BRW_Sorrow > 0 && sad.Fcl_MTH_Sorrow > 0);
  const smirkR = vroidFaceExpressions({ amused: 1 }, names, { smirkSide: -1 });
  assert.ok(smirkR.Fcl_EYE_Joy_R > 0 && smirkR.Fcl_MTH_SkinFung_R > 0);
  const happyEyes = vroidFaceExpressions({}, names, { happyEyes: 1, blink: 0 });
  assert.ok(happyEyes.Fcl_EYE_Joy > 0.5 && happyEyes.Fcl_BRW_Joy > 0.2);
  const happyBlink = vroidFaceExpressions({}, names, { happyEyes: 1, blink: 1 });
  assert.equal(happyBlink.Fcl_EYE_Joy || 0, 0);
  assert.ok(curious.Fcl_EYE_Spread > 0);
  const effort = vroidFaceExpressions({ effort: 1 }, names, { blink: 0 });
  assert.ok(effort.Fcl_EYE_Close_L > 0 && effort.Fcl_BRW_Angry > 0 && effort.Fcl_MTH_Small > 0);
  const shock = vroidFaceExpressions({ shock: 1 }, names, { blink: 0 });
  assert.ok(shock.Fcl_ALL_Surprised > 0 && shock.Fcl_EYE_Surprised > 0);
});

test('eyelid morphs yield during blinks and clampVroidBlink prevents upper/lower lid mesh clipping', () => {
  const smileOpen = vroidFaceExpressions({ smile: 0.8, cheek: 0.6, eyeSquint: 0.5 }, names, { blink: 0 });
  const smileBlink = vroidFaceExpressions({ smile: 0.8, cheek: 0.6, eyeSquint: 0.5 }, names, { blink: 1 });
  assert.ok(smileOpen.Fcl_EYE_Joy > 0.4, 'open smile engages Fcl_EYE_Joy');
  assert.ok((smileBlink.Fcl_EYE_Joy || 0) < 0.1, 'blink yields Fcl_EYE_Joy so lids do not double-close');
  assert.equal(clampVroidBlink(1, {}), 1, 'neutral blink closes fully');
  const sadBlink = vroidFaceExpressions({ sad: 1 }, names, { blink: 1 });
  const clampedSad = clampVroidBlink(1, sadBlink);
  assert.ok(clampedSad > 0.65 && clampedSad < 0.90, `sad blink clamped cleanly to ${clampedSad}`);
  assert.ok(clampedSad + 0.32 * (sadBlink.Fcl_ALL_Sorrow || 0) <= 1.0001, 'total lid closure stays <= 1.0');
});
