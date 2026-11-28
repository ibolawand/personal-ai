// VRoid's own face morphs. A VRoid Studio face mesh carries 57 named Fcl_* morph targets, but a VRM 0.x model
// usually exposes only the 14 standard expression groups. These tables drive the unused morphs directly, so the
// standard presets, lip sync and blinks stay in the expression manager; this layer adds the finer parts on top.

/** face part -> [[morph target, weight], ...]. Weights are per unit of the part, before the region clamp. */
export const VROID_FACE = {
  browUp: [['Fcl_BRW_Surprised', 1.10]],
  browDown: [['Fcl_BRW_Angry', 1.10]],
  browTilt: [['Fcl_BRW_Joy', 0.45]],
  eyeWide: [['Fcl_EYE_Surprised', 0.95], ['Fcl_EYE_Spread', 0.50]],
  eyeSquint: [['Fcl_EYE_Joy', 0.70]],
  cheek: [['Fcl_EYE_Joy', 0.70]],
  smile: [['Fcl_MTH_Joy', 1.45], ['Fcl_MTH_Up', 0.80]],
  relaxed: [['Fcl_MTH_Neutral', 0.35], ['Fcl_MTH_Fun', 0.20]],
  mouthPress: [['Fcl_MTH_Close', 1.00], ['Fcl_MTH_Small', 0.65]],
  jaw: [['Fcl_MTH_Large', 0.60]],
};

/** Extra expressions made only from the Fcl morphs. `wink` is added per side in vroidFaceExpressions. */
export const VROID_MOODS = {
  smirk: [['Fcl_EYE_Joy_L', 0.35], ['Fcl_MTH_SkinFung_L', 0.55], ['Fcl_MTH_Up', 0.22]],
  smirkR: [['Fcl_EYE_Joy_R', 0.35], ['Fcl_MTH_SkinFung_R', 0.55], ['Fcl_MTH_Up', 0.22]],
  sleepy: [['Fcl_EYE_Close_L', 0.62], ['Fcl_EYE_Close_R', 0.62], ['Fcl_BRW_Sorrow', 0.42]],
  pout: [['Fcl_MTH_U', 0.90], ['Fcl_MTH_Small', 0.60], ['Fcl_BRW_Sorrow', 0.32]],
  curious: [['Fcl_BRW_Surprised', 0.78], ['Fcl_EYE_Surprised', 0.42], ['Fcl_EYE_Spread', 0.25]],
  focused: [['Fcl_BRW_Angry', 0.75], ['Fcl_EYE_Joy', 0.28], ['Fcl_MTH_Close', 0.32]],
  thinking: [['Fcl_BRW_Sorrow', 0.28], ['Fcl_BRW_Angry', 0.22], ['Fcl_EYE_Joy', 0.16], ['Fcl_MTH_Small', 0.32]],
  shy: [['Fcl_BRW_Sorrow', 0.42], ['Fcl_EYE_Joy', 0.32], ['Fcl_MTH_Small', 0.36], ['Fcl_MTH_Up', 0.24]],
  surprised: [['Fcl_ALL_Surprised', 0.90]],
  shock: [['Fcl_ALL_Surprised', 0.95], ['Fcl_EYE_Surprised', 0.98], ['Fcl_MTH_Large', 0.85]],
  effort: [['Fcl_EYE_Close', 0.84], ['Fcl_EYE_Close_L', 0.06], ['Fcl_EYE_Close_R', 0.06], ['Fcl_BRW_Angry', 1.15], ['Fcl_MTH_Small', 0.72], ['Fcl_MTH_Angry', 0.45]],
  sad: [['Fcl_ALL_Sorrow', 0.78], ['Fcl_BRW_Sorrow', 0.42], ['Fcl_MTH_Sorrow', 0.38]],
  angry: [['Fcl_ALL_Angry', 0.90], ['Fcl_MTH_Angry', 0.30]],
};

/** Every morph the tables can use, plus the two eyelid-close shapes and anime joy shapes. */
export const VROID_MORPH_NAMES = [...new Set([
  ...Object.values(VROID_FACE).flat().map(([name]) => name),
  ...Object.values(VROID_MOODS).flat().map(([name]) => name),
  'Fcl_EYE_Close_L', 'Fcl_EYE_Close_R', 'Fcl_EYE_Fun', 'Fcl_BRW_Fun', 'Fcl_BRW_Joy',
])];

/** Does this face mesh carry VRoid's own Fcl_* morphs? */
export function hasVroidFace(morphs) {
  return ['Fcl_BRW_Surprised', 'Fcl_BRW_Angry', 'Fcl_MTH_Joy', 'Fcl_EYE_Joy'].every(n => morphs.has(n));
}

const regionOf = name => name.startsWith('Fcl_BRW') ? 'brow'
  : name.startsWith('Fcl_EYE') ? 'eye'
  : name.startsWith('Fcl_MTH') ? 'mouth'
  : name.startsWith('Fcl_HA') ? 'teeth' : 'other';

/** What the Fcl morphs should be this frame, as { morphName: weight }. `values` are the face parts plus the mood
 *  values (curious/uncertain/focused/amused); `ctx` is { speaking, tired, wink, winkSide }. The weights are
 *  clamped per region (brow/eye/mouth/teeth) so a mix can never exceed a full expression, and while she speaks the
 *  mouth parts are pulled back so the A/I/U/E/O lip sync stays readable. Writes into `out` when given. */
export function vroidFaceExpressions(values, morphs, ctx = {}, out = {}) {
  for (const k in out) out[k] = 0;
  const add = (name, w) => { if (w > 0 && morphs.has(name)) out[name] = (out[name] || 0) + w; };
  for (const part in VROID_FACE) {
    const w = values[part] || 0;
    if (w > 0) for (const [name, k] of VROID_FACE[part]) add(name, w * k);
  }
  const mood = (part, table, k) => { const w = values[part] || 0; if (w > 0) for (const [m, v] of VROID_MOODS[table]) add(m, w * k * v); };
  mood('amused', ctx.smirkSide < 0 ? 'smirkR' : 'smirk', 0.45);   // one side, not another full smile
  mood('uncertain', 'pout', 0.40);      // a small pout
  mood('curious', 'curious', 0.45);
  mood('focused', 'focused', 0.45);
  mood('thinking', 'thinking', 0.65);
  mood('shy', 'shy', 0.72);
  for (const name of ['surprised', 'shock', 'effort', 'sad', 'angry']) mood(name, name, 0.85);
  mood('sleepy', 'sleepy', 0.78);
  const tired = Math.max(0, Math.min(1, ctx.tired || 0));
  if (tired > 0.25) for (const [m, v] of VROID_MOODS.sleepy) add(m, (tired - 0.25) / 0.75 * 0.75 * v);
  const blinkClose = Math.max(0, Math.min(1, ctx.blink || 0));
  const happyEyes = Math.max(0, Math.min(1, ctx.happyEyes || 0)) * (1 - blinkClose);
  if (happyEyes > 0) {
    add('Fcl_EYE_Joy', 0.85 * happyEyes);
    add('Fcl_BRW_Joy', 0.35 * happyEyes);
  }
  const wink = Math.max(0, Math.min(1, ctx.wink || 0)) * (1 - blinkClose);
  if (wink > 0) add(ctx.winkSide < 0 ? 'Fcl_EYE_Close_R' : 'Fcl_EYE_Close_L', 0.95 * wink);
  if (blinkClose > 0) {
    for (const name in out) {
      if (name.startsWith('Fcl_EYE_Close')) out[name] *= 1 - blinkClose;
      else if (name.startsWith('Fcl_EYE_')) out[name] *= 1 - 0.92 * blinkClose;
    }
    if (out.Fcl_ALL_Sorrow) out.Fcl_ALL_Sorrow *= 1 - 0.22 * blinkClose;
    if (out.Fcl_ALL_Angry) out.Fcl_ALL_Angry *= 1 - 0.16 * blinkClose;
  }
  const speaking = Math.max(0, Math.min(1, ctx.speaking || 0));
  const mouthK = 1 - 0.72 * speaking;
  for (const name in out) if (regionOf(name) === 'mouth') out[name] *= mouthK;
  // clamp each region: brows, eyes, mouth, teeth
  const sums = { brow: 0, eye: 0, mouth: 0, teeth: 0 };
  for (const name in out) sums[regionOf(name)] += out[name];
  for (const region of Object.keys(sums)) if (sums[region] > 1) {
    const k = 1 / sums[region];
    for (const name in out) if (regionOf(name) === region) out[name] *= k;
  }
  return out;
}

/** Clamps a VRM eyelid blink weight against active VRoid compound/eye morphs so `blinkLeft`/`blinkRight` plus
 *  `Fcl_ALL_Sorrow`/`Fcl_EYE_Joy` never push the upper eyelid mesh past 100% closure into the lower lid or cheek. */
export function clampVroidBlink(rawBlink, vroidOut = {}) {
  const b = Math.max(0, Math.min(1, +rawBlink || 0));
  if (b <= 0) return 0;
  const sorrowLid = 0.32 * (vroidOut.Fcl_ALL_Sorrow || 0);
  const angryLid = 0.14 * (vroidOut.Fcl_ALL_Angry || 0);
  const joyLid = 0.55 * ((vroidOut.Fcl_EYE_Joy || 0) + 0.5 * ((vroidOut.Fcl_EYE_Joy_L || 0) + (vroidOut.Fcl_EYE_Joy_R || 0)));
  const closeLid = Math.max(vroidOut.Fcl_EYE_Close || 0, vroidOut.Fcl_EYE_Close_L || 0, vroidOut.Fcl_EYE_Close_R || 0);
  const headroom = Math.max(0.15, 1 - Math.min(0.85, sorrowLid + angryLid + joyLid + closeLid));
  return Math.min(headroom, b * headroom + b * (1 - b) * 0.08 * headroom);
}
