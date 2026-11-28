import test from 'node:test';
import assert from 'node:assert/strict';
import { lightingForHour, blendDesktopLight, shadowState, cozyFloorPropState, tuftMoodBias, createTuftTwitch, tuftTwitchStep, SHADING, shadingKind, makeAnimeMatcapData } from './atmosphere.mjs';

test('time-of-day lighting shifts smoothly across 24 hours and boosts rim highlight at night', () => {
  const noon = lightingForHour(12.5);
  const golden = lightingForHour(18.5);
  const night = lightingForHour(0.5);
  assert.ok(noon.keyIntensity > night.keyIntensity);
  assert.ok(night.rimIntensity > noon.rimIntensity, 'night strengthens anime rim separation');
  assert.notEqual(golden.keyColor, noon.keyColor);
  assert.deepEqual(lightingForHour(0), lightingForHour(24));
  // Smooth continuity across midnight wrap
  const a = lightingForHour(23.95), b = lightingForHour(0.05);
  assert.ok(Math.abs(a.keyIntensity - b.keyIntensity) < 0.02);
  assert.ok(Math.abs(a.rimIntensity - b.rimIntensity) < 0.02);
});

test('contact shadow stays grounded under feet/ledge, shrinks when jumping, and hides when carried or occluded', () => {
  const stand = shadowState({ lift: 0, sitW: 0, perchW: 0, held: 0, hidden: false });
  const jump = shadowState({ lift: 0.14, sitW: 0, perchW: 0, held: 0, hidden: false });
  const sit = shadowState({ lift: 0, sitW: 1, perchW: 0, held: 0, hidden: false });
  const perch = shadowState({ lift: 0, sitW: 0, perchW: 1, held: 0, hidden: false, ledgeY: 0.47 });
  const carried = shadowState({ lift: 0, sitW: 0, perchW: 0, held: 0.5, hidden: false });
  const hidden = shadowState({ lift: 0, sitW: 0, perchW: 0, held: 0, hidden: true });

  assert.equal(stand.visible, true);
  assert.ok(jump.visible && jump.opacity < stand.opacity && jump.scaleX < stand.scaleX);
  assert.ok(sit.scaleX > stand.scaleX && sit.scaleZ > stand.scaleZ);
  assert.ok(perch.visible && Math.abs(perch.offsetY - 0.47) < 0.01);
  assert.equal(carried.visible, false);
  assert.equal(hidden.visible, false);
});

test('cozy floor cushion and mug only appear when settled on the floor in casual wear', () => {
  assert.equal(cozyFloorPropState({ sitW: 0 }).target, 0);
  assert.equal(cozyFloorPropState({ sitW: 1, dress: true }).target, 0);
  assert.equal(cozyFloorPropState({ sitW: 1, perched: true }).target, 0);
  assert.equal(cozyFloorPropState({ sitW: 1, atPiano: true }).target, 0);
  assert.equal(cozyFloorPropState({ sitW: 1, atDesk: true }).target, 0);
  assert.equal(cozyFloorPropState({ sitW: 1, carried: true }).target, 0);

  const daySit = cozyFloorPropState({ sitW: 1, hour: 14 });
  const nightSit = cozyFloorPropState({ sitW: 1, hour: 21, asleep: false });
  const sleepSit = cozyFloorPropState({ sitW: 1, hour: 23, asleep: true });
  assert.ok(daySit.target > 0.5 && nightSit.target === 1);
  assert.ok(nightSit.steam > sleepSit.steam && sleepSit.steam > 0);
});

test('ear-tuft bias perks up for curiosity/surprise/startle and softens when tired or sad', () => {
  assert.ok(tuftMoodBias({ mood: 'curious', strength: 1 }) > 0.25);
  assert.ok(tuftMoodBias({ startled: true }) > 0.35);
  assert.ok(tuftMoodBias({ mood: 'sad', strength: 1, tired: 0.8 }) < -0.2);
  const clamped = tuftMoodBias({ mood: 'excited', strength: 5, startled: true });
  assert.ok(clamped <= 0.45 && clamped >= -0.35);
});

test('MToon shading separates warm skin shadows from cool hair/cloth shadows, classifies eyes/brows, and builds MatCap', () => {
  const noon = lightingForHour(12.5);
  // Restrained hemisphere fill keeps MToon diffuse sum under ~0.95 linear so pale faces never clip to solid white
  assert.ok(noon.hemiIntensity <= 0.65 && noon.hemiIntensity >= 0.40);
  assert.ok(SHADING.face.shade[0] > SHADING.face.shade[1], 'warm subsurface rose tint on face shadow');
  assert.ok(SHADING.skin.shade[0] > SHADING.skin.shade[1], 'warm subsurface rose tint on skin shadow');
  assert.ok(SHADING.hair.shade[2] > SHADING.hair.shade[0], 'cool indigo-violet tint on hair shadow');
  assert.ok(SHADING.cloth.shade[2] > SHADING.cloth.shade[0], 'cool slate-indigo tint on cloth shadow');
  assert.equal(shadingKind('F00_000_00_EyeHighlight_00_EYE'), 'eyeHighlight');
  assert.equal(shadingKind('F00_000_00_EyeIris_00_EYE'), 'eyeIris');
  assert.equal(shadingKind('F00_000_00_EyeWhite_00_EYE'), null);
  assert.equal(shadingKind('F00_000_00_FaceBrow_00_FACE'), null);
  assert.equal(shadingKind('F00_000_00_FaceMouth_00_FACE'), null);
  assert.equal(shadingKind('F00_000_00_Face_00_SKIN'), 'face');
  const matcap = makeAnimeMatcapData(32);
  assert.equal(matcap.length, 32 * 32 * 4);
  // Upper-hemisphere angel-ring row (y=23, ny≈0.48) is brighter than bottom hemisphere (y=6)
  const midX = 16;
  const upperB = matcap[(23 * 32 + midX) * 4 + 2];
  const lowerB = matcap[(6 * 32 + midX) * 4 + 2];
  assert.ok(upperB > 120 && upperB > lowerB * 4);
});

test('blendDesktopLight adapts brightness and rim to dark editors vs bright pages while keeping null unchanged', () => {
  const base = lightingForHour(12.5);
  assert.deepEqual(blendDesktopLight(base, null), base);
  const darkIde = blendDesktopLight(base, { r: 0.10, g: 0.12, b: 0.18, luma: 0.12 });
  const whitePage = blendDesktopLight(base, { r: 0.96, g: 0.95, b: 0.92, luma: 0.95 });
  assert.ok(darkIde.keyIntensity < base.keyIntensity && darkIde.keyIntensity >= base.keyIntensity * 0.84);
  assert.ok(darkIde.rimIntensity > base.rimIntensity, 'dark editor boosts rim separation');
  assert.ok(whitePage.keyIntensity > darkIde.keyIntensity);
  assert.ok(whitePage.rimIntensity < darkIde.rimIntensity);
  // Cool blue editor pushes rim blue channel above red
  const rimR = (darkIde.rimColor >> 16) & 255;
  const rimB = darkIde.rimColor & 255;
  assert.ok(rimB > rimR);
});

test('tuftTwitchStep perks reactively on voice/window/cursor cues and flicks aperiodically while awake', () => {
  const st = createTuftTwitch(0.41);
  // Reactive voice start triggers an asymmetric double-flick and respects refractory cooldown
  tuftTwitchStep(st, { t: 1.0, voiceStarted: true });
  tuftTwitchStep(st, { t: 1.07 });
  assert.ok(st.lift > 0.22 && Math.abs(st.tiltX) > 0.02, `voice perk lifts & tilts tufts (${st.lift}, ${st.tiltX})`);
  tuftTwitchStep(st, { t: 1.21 });
  assert.ok(st.lift > 0.12, 'voice start schedules a dainty second flick');
  const activeBefore = st.activeAt;
  tuftTwitchStep(st, { t: 1.50, newWindow: true });
  assert.equal(st.activeAt, activeBefore, 'cooldown prevents back-to-back twitch spam');

  // Spontaneous idle flicks fire across 25 s awake and zero immediately when asleep
  const idleSt = createTuftTwitch(0.62);
  let sawSpontaneous = false;
  for (let t = 0; t < 25; t += 0.05) {
    tuftTwitchStep(idleSt, { t });
    if (idleSt.lift > 0.12) sawSpontaneous = true;
  }
  assert.ok(sawSpontaneous, 'awake idle produces occasional spontaneous ear-tuft flicks');
  tuftTwitchStep(idleSt, { t: idleSt.activeAt + 0.07, asleep: true });
  assert.equal(idleSt.lift, 0);
  assert.equal(idleSt.tiltX, 0);
});
