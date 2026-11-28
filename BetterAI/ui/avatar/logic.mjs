// The avatar's decisions that need no 3D and no page: which pose a state means, how her whole body moves while
// idle, the one-off gestures (a wave, a hop), when she blinks, how far her mouth opens, where the things orbiting
// her are. avatar.js applies these to the model's bones; logic.test.mjs checks them.
//
// Angles are radians [x, y, z] on a figure that faces the viewer (+z) in a T-pose, her left arm along +x, applied
// in three.js' default order. So: x nods or swings forward (positive = head and spine forward; negative = an arm
// or thigh forward), y turns (and bends an elbow: negative for the left arm, positive for the right), z tilts
// (and lowers the arms: negative for the left, positive for the right). An optional fourth number is a twist
// about the bone's own length, applied before the others: it is what turns an upper arm so the elbow can bend
// upward, the way a real arm does when it waves. The built-in figure (figure.mjs) and a VRM's normalised bones
// (vrmrig.mjs) share this convention.

export const STATES = ['idle', 'listening', 'thinking', 'speaking'];

export const BONES = ['hips', 'spine', 'chest', 'neck', 'head',
  'leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand',
  'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot'];
// (a foot's x: positive points her toes down, negative lifts them. A model without foot bones, like the built-in
// figure, just keeps its feet square to its shins.)

/** What she shows for the overlay's state. Awake with the microphone closed is "listening" for the orb, idle for her. */
export function avatarState(uiState, micOpen) {
  if (uiState === 'listening') return micOpen ? 'listening' : 'idle';
  return uiState === 'thinking' || uiState === 'speaking' ? uiState : 'idle';
}

// standing relaxed: arms rest naturally close to her sides (guardArms in vrmrig.mjs prevents any skirt/hip contact)
// with subtle left/right asymmetry rather than an A-pose or mirrored mannequin stance
const REST = {
  leftShoulder: [0, 0, -0.065], rightShoulder: [0, 0, 0.075],
  leftUpperArm: [0.01, 0, -1.25, 0.14], rightUpperArm: [-0.03, 0, 1.27, 0.20],
  // gentle forearm pronation turns palms softly back/inward toward her thighs instead of flat paddles
  leftLowerArm: [0, -0.34, 0, 0.16], rightLowerArm: [0, 0.28, 0, 0.22],
  leftHand: [0.05, 0.04, -0.10], rightHand: [0.04, -0.05, 0.12],
};

// what each state changes from standing relaxed
const POSES = {
  idle: { bones: {}, expressions: {} },
  listening: {                                  // leans in attentively, subtle S-curve chest openness, head tilted
    bones: { spine: [0.08, 0, 0.01], chest: [-0.02, 0.015, -0.015], neck: [0.03, 0, 0.01], head: [0.02, 0, 0.11],
             leftShoulder: [0, -0.015, -0.045], rightShoulder: [0, 0.015, 0.055],
             leftUpperArm: [-0.07, 0, -1.21, 0.32], rightUpperArm: [-0.10, 0, 1.24, 0.40],
             leftLowerArm: [0, -0.48, 0, -0.22], rightLowerArm: [0, 0.56, 0, -0.28],
             leftHand: [0.04, 0.03, -0.10], rightHand: [0.03, -0.04, 0.11] },
    expressions: {},
  },
  thinking: {                                   // looks up and aside, weight on one leg, chin hand + loose resting left arm
    bones: { hips: [0, 0, 0.05], spine: [0, 0, -0.05], neck: [-0.06, 0.08, 0], head: [-0.18, 0.22, -0.06],
             // fitted on her model: the tip of her index finger on her chin, her thumb under it
             leftUpperArm: [-0.10, 0, -1.20, 0.52], leftLowerArm: [0, -0.82, 0, -0.15], leftHand: [0.04, 0.08, -0.08],
             rightUpperArm: [-0.63, 0, 1.11, 0.21], rightLowerArm: [0, 2.5, 0, 0.28], rightHand: [0.06, 0.33, 0.05],
             leftUpperLeg: [0, 0, -0.05], rightUpperLeg: [-0.1, 0, -0.05], rightLowerLeg: [0.2, 0, 0] },
    hands: { right: 'chin' },
    expressions: {},
  },
  speaking: {                                   // open and relaxed: arms down by her sides, loose & subtly asymmetric
    // (her hands used to come up in front of her thighs and pump back and forth, which looked awkward)
    bones: { spine: [0.02, 0, 0], head: [0.02, 0, 0.015],
             leftUpperArm: [0.04, 0, -1.22, 0.14], rightUpperArm: [0.01, 0, 1.24, 0.20],
             leftLowerArm: [0, -0.36, 0], rightLowerArm: [0, 0.44, 0] },
    expressions: { relaxed: 0.5 },
  },
};

const four = a => [a[0] || 0, a[1] || 0, a[2] || 0, a[3] || 0];

/** The whole-body pose for a state: every bone in BONES, plus expression weights. */
export function poseFor(state) {
  const p = POSES[state] || POSES.idle;
  const bones = {};
  for (const name of BONES) bones[name] = four(p.bones[name] || REST[name] || [0, 0, 0]);
  const hands = Object.fromEntries(Object.entries(p.hands || {}).map(([side, shape]) => [side, HANDS[shape]]));
  return { bones, expressions: { ...p.expressions }, hands };
}

/** Which leg she stands on at time t, -1…1 (positive: her hip is out to one side and her right knee is loose).
 *  She settles onto a leg, stays there 6 to 12 seconds, then shifts: quickly, a little too far, and settles back.
 *  Sometimes she stays nearly even. Never the same twice in a row, and it doesn't repeat. */
export function weightShift(t) {
  const u = t / 9 + 0.35 * Math.sin(t * 0.19), k = Math.floor(u), f = u - k;
  const at = n => (hash(n * 1.7) < 0.5 ? -1 : 1) * (hash(n * 1.7) < 0.5 === hash(n * 1.7 - 1.7) < 0.5 ? 0.25 : 1) *
                  (0.55 + 0.45 * hash(n + 0.4));
  return at(k - 1) + (at(k) - at(k - 1)) * windUp(f / 0.17);
}

/** How far her pelvis moves over her planted feet at time t, [x, y, z] in metres of her model: toward the leg she
 *  stands on (weightShift positive means her right knee is loose, so that is her left), and a little down when she
 *  is clearly on one leg. Her legs are solved back to the floor (legs.mjs), so the feet don't travel with it. */
export function weightOffset(t) {
  const w = Math.max(-1, Math.min(1, weightShift(t)));
  return [0.015 * w, -0.0015 - 0.006 * Math.abs(w), 0];
}

/** The small movement of her whole body while she just stands there, added on top of the pose. Nothing in it
 *  repeats exactly. She stands on one leg at a time (weightShift) with the other knee loose, and sways a little on
 *  top of that on two slow rhythms; each part of her follows the one below it a moment late (hips, then spine,
 *  chest, neck, head), so she never moves as one stiff block. Her shoulders tip against her hips, her legs lean
 *  against them so her feet stay where they are, her knees are never locked, and each arm hangs and drifts on a
 *  rhythm of its own with a loose wrist trailing it. */
/** Her breath at time t (late: that many seconds behind, for the parts that follow): −1…1, a wandering pace (about
 *  four to five seconds between breaths), a deeper breath now and then, and quicker in than out. */
export function breathAt(t, late = 0) {
  const u = t - late, a = 2 * Math.PI * (u / 4.3 + 0.12 * Math.sin(u * 0.17));
  return (0.8 + 0.2 * Math.sin(t * 0.091 + 1)) * Math.sin(a + 0.4 * Math.sin(a));
}

export function idleMotion(t) {
  const wave = (period, late = 0) => Math.sin(2 * Math.PI * (t - late) / period);
  // `late`: seconds behind her hips (incommensurate periods keep the motion organic, never a fixed loop)
  const sway = late => 0.045 * weightShift(t - late) + 0.014 * wave(7.3, late) + 0.006 * wave(3.1, late - 0.5);
  const breath = late => breathAt(t, late);
  // standing on one leg turns her pelvis a little as well as tipping it; her chest turns back against it a moment
  // later, and her thighs turn back too so her feet keep pointing where they did
  const twist = late => 0.4 * sway(late);
  const drift = 0.038 * wave(11.3) + 0.016 * wave(4.7) + 0.011 * wave(17.1, 2.3);
  const hips = sway(0), on = weightShift(t - 0.15);
  const knee = side => 0.055 + 0.105 * Math.max(0, side * on) + 0.008 * wave(5.9, side);   // the leg she isn't standing on
  const arm = (period, late) => 0.58 * sway(0.45 + late) + 0.014 * wave(period, late);
  const [armL, armR] = [arm(5.3, 0), arm(6.7, 1.9)];
  const [handL, handR] = [0.85 * sway(0.9) + 0.022 * wave(3.7, 0.4), 0.85 * sway(1.05) + 0.024 * wave(4.1, 2.2)];
  return {
    hips: [0, twist(0), hips], spine: [-0.011 * breath(0.26), -0.4 * twist(0.12), -0.55 * sway(0.12)],
    chest: [-0.030 * breath(0), -0.7 * twist(0.26), -0.45 * sway(0.26)],
    neck: [0.009 * breath(0.52) + 0.004 * wave(16.7, 2.7), 0.3 * drift, 0.16 * sway(0.42)],
    head: [-0.007 * breath(0.74) + 0.008 * wave(16.7, 3.1), 0.7 * drift, 0.32 * sway(0.6) + 0.018 * wave(14.3, 1.1)],
    // on inhale the ribcage opens upright and clavicles lift & gently retract before the arms follow
    leftShoulder: [-0.006 * breath(0.15), -0.012 * breath(0.18), 0.015 * breath(0.15) - 0.45 * sway(0.34)],
    rightShoulder: [-0.006 * breath(0.21), 0.012 * breath(0.24), -0.014 * breath(0.21) - 0.42 * sway(0.38)],
    leftUpperLeg: [-0.5 * knee(-1), -twist(0), -hips], rightUpperLeg: [-0.5 * knee(1), -twist(0), -hips],
    leftLowerLeg: [knee(-1), 0, 0], rightLowerLeg: [knee(1), 0, 0],
    // the shin of a loose knee slants back by half the bend: the foot turns up as much, so its sole stays on the floor
    leftFoot: [-0.5 * knee(-1), 0, 0], rightFoot: [-0.5 * knee(1), 0, 0],
    leftUpperArm: [armL, 0, 0.014 * breath(0.30)], rightUpperArm: [-armR, 0, -0.012 * breath(0.36)],
    leftLowerArm: [0, -0.85 * Math.abs(armL) - 0.024 * (1 + wave(8.3)), 0, 0.030 * breath(0.42) + 0.018 * wave(9.1, 0.7)],
    rightLowerArm: [0, 0.85 * Math.abs(armR) + 0.022 * (1 + wave(9.7, 3)), 0, 0.028 * breath(0.48) - 0.018 * wave(10.3, 2.4)],
    leftHand: [handL + 0.010 * breath(0.54), 0.014 * wave(6.4, 0.9) + 0.008 * breath(0.58), 0.014 * wave(7.1, 0.5)],
    rightHand: [-handR - 0.010 * breath(0.60), -0.014 * wave(7.7, 2.1) - 0.008 * breath(0.64), -0.014 * wave(8.9, 1.7)],
  };
}

/** How curled the fingers of each hand are at time t, as a share of their relaxed curl: { left, right }, each
 *  [index, middle, ring, little]. A hanging hand curls more toward the little finger, with subtle left/right
 *  asymmetry so her two hands never mirror like a mannequin, and each hand drifts on its own slow rhythm. */
export function fingerCurl(t, out = { left: new Array(4), right: new Array(4) }) {
  const hand = (gains, p1, p2, late, dst) => {
    for (let i = 0; i < 4; i++) {
      dst[i] = gains[i] * (1 + 0.14 * Math.sin(2 * Math.PI * (t - late - 0.12 * i) / p1)
                              + 0.08 * Math.sin(2 * Math.PI * (t - late - 0.2 * i) / p2)
                              + 0.04 * Math.sin(2 * Math.PI * (t - late - 0.3 * i) / 13.7));   // a slow third rhythm
    }
  };
  hand([0.82, 1.02, 1.18, 1.35], 7.9, 3.3, 0, out.left);
  hand([0.75, 0.94, 1.10, 1.26], 9.1, 2.9, 1.7, out.right);
  return out;
}

// The fingers have three joints; the middle does most of the curl and the tip a little less. These are the shape
// multipliers applied to the finger's curl, before its own cascade and life are added.
export const JOINT_SHAPE = [0.86, 1.0, 0.88];
const LIFE_PERIOD = [9.7, 12.9, 11.3, 15.1], LIFE_PHASE = [0, 1.9, 3.7, 5.2];
const LIFE_AMP = [0.06, 0.10, 0.14], LIFE_LAG = [0, 0.11, 0.22];
const LIFE_CASCADE = [-0.01, 0.02, 0.06, 0.10], LIFE_CASCADE_JOINT = [0.7, 1.0, 0.85];

/** The little life in one hand's fingers at time t, as 12 additive curl shares (proximal, middle, distal per
 *  finger). The ring and little fingers sit a little more curled, and every finger drifts on its own slow period,
 *  left and right out of step; the middle joint follows the base by 0.11 s and the tip by 0.22 s. `side` is
 *  'left' or 'right'. Writes into `out` when given, so the per-frame path makes nothing. */
export function fingerLife(t, side, out = new Array(12)) {
  const offset = side === 'right' ? 0.9 : 0;
  for (let f = 0; f < 4; f++) {
    for (let j = 0; j < 3; j++) {
      const wave = 2 * Math.PI * (t - LIFE_LAG[j]) / LIFE_PERIOD[f] + LIFE_PHASE[f] + offset;
      out[f * 3 + j] = LIFE_CASCADE[f] * LIFE_CASCADE_JOINT[j] + LIFE_AMP[j] * Math.sin(wave);
    }
  }
  return out;
}

/** Tactile finger micro-animations layered onto `fingerLife` without moving the wrist (preserving 100% ledge/knee IK
 *  contact): left-hand thumb-against-index rubbing while thinking (`HANDS.fiddle`), gentle on-beat finger taps on her
 *  resting right hand when music plays, and rare aperiodic sequential finger ripples or index taps while perched or
 *  floor-seated. All surface taps use non-positive curl deltas (slight lift -> rest) so fingers never press into mesh.
 *  Writes into `out = { joints: Array(12), thumb: 0 }` (zero allocations). */
export function fingerMicroLife(t, side, { perched = false, sitting = false, thinking = false, busy = false,
                                           ambientBeat = 0, beatPhase = 0, asleep = false } = {}, out = null) {
  const dst = out || { joints: new Array(12).fill(0), thumb: 0 };
  if (!dst.joints) dst.joints = new Array(12);
  for (let k = 0; k < 12; k++) dst.joints[k] = 0;
  dst.thumb = 0;
  if (asleep || busy) return dst;

  // 1. Thinking: her free left hand gently rubs thumb & index together in irregular bouts (pausing between bouts).
  if (thinking && side === 'left' && !perched && !sitting) {
    const period = 4.4, slot = Math.floor(t / period), local = t - slot * period;
    const onset = 0.45 + 1.15 * hash(slot * 3.7 + 1.3), dur = 1.65;
    const age = local - onset;
    if (age > 0 && age < dur) {
      const env = smooth(age / 0.28) * smooth((dur - age) / 0.36);
      const rub = Math.sin(2 * Math.PI * 2.1 * age) * env;
      dst.thumb = 0.16 * rub;
      dst.joints[1] = -0.12 * rub;
      dst.joints[2] = -0.16 * rub;
      dst.joints[4] = -0.05 * Math.sin(2 * Math.PI * 2.1 * age - 0.55) * env;
    }
    return dst;
  }

  // 2. Perched on a ledge or seated on the floor: subtle fingertip taps while palms stay 100% anchored.
  if (perched || sitting) {
    const beatW = Math.max(0, Math.min(1, +ambientBeat || 0));
    if (beatW > 0.15) {
      if (side === 'right') {
        const p = (((+beatPhase || 0) % 1) + 1) % 1;
        const liftIdx = p > 0.50 && p < 0.96 ? Math.sin(Math.PI * smooth((p - 0.50) / 0.46)) : 0;
        const liftMid = p > 0.56 && p < 0.99 ? Math.sin(Math.PI * smooth((p - 0.56) / 0.43)) : 0;
        dst.joints[0] -= 0.14 * beatW * liftIdx;
        dst.joints[1] -= 0.20 * beatW * liftIdx;
        dst.joints[2] -= 0.12 * beatW * liftIdx;
        dst.joints[3] -= 0.09 * beatW * liftMid;
        dst.joints[4] -= 0.13 * beatW * liftMid;
      }
      return dst;
    }
    const period = 8.6, slot = Math.floor(t / period), local = t - slot * period;
    const activeSide = hash(slot * 5.3 + 2.1) < 0.58 ? 'right' : 'left';
    if (side !== activeSide) return dst;
    const onset = 1.3 + 4.5 * hash(slot * 7.1 + (side === 'right' ? 0.7 : 3.9));
    const age = local - onset;
    if (age <= 0 || age >= 0.95) return dst;
    if (hash(slot * 11.3 + 0.4) < 0.52) {
      // Little -> ring -> middle -> index cascading finger ripple
      for (let f = 0; f < 4; f++) {
        const lag = (3 - f) * 0.095, width = 0.34, u = (age - lag) / width;
        if (u > 0 && u < 1) {
          const lift = Math.sin(Math.PI * smooth(u));
          dst.joints[f * 3] -= 0.16 * lift;
          dst.joints[f * 3 + 1] -= 0.22 * lift;
          dst.joints[f * 3 + 2] -= 0.12 * lift;
        }
      }
    } else {
      // Soft two-beat index finger tap
      for (const tapStart of [0, 0.31]) {
        const u = (age - tapStart) / 0.25;
        if (u > 0 && u < 1) {
          const lift = Math.sin(Math.PI * smooth(u));
          dst.joints[0] -= 0.15 * lift;
          dst.joints[1] -= 0.21 * lift;
          dst.joints[2] -= 0.12 * lift;
        }
      }
    }
  }
  return dst;
}

// ── her hands ──
// A hand is { curl: [index, middle, ring, little], spread, thumb }: each finger's curl as a share of the relaxed
// curl (0 straight, 1 hanging relaxed, about 3 a fist), how far the fingers fan out (0 together … 1 wide), and the
// thumb (0 held out … 1 relaxed … 2 folded across the palm). The rig turns that into finger joints (vrmrig.mjs).
// A hand may also carry an optional `joints` array of 12 absolute shares (proximal/middle/distal for each of the
// four fingers), when the joints should not all follow the finger's curl; the rig falls back to `curl` otherwise.

/** The shapes her hands take. Fingers never all do the same: the little finger curls most, the index least. */
/** Her standing stance (2026-11-26): both hands in her hoodie's front pocket while she stands and listens or waits.
 *  `fit`: where the hands go (metres from her hip joints: up her body, in front, apart; vrmrig pocketHandIK).
 *  `keep`: the idle moves that leave both there; `oneHand`: those that take out only the hand they use. */
export const POCKET = { fit: { up: -0.03, out: 0.03, side: 0.06 }, keep: new Set(['quietGlance', 'lookAround', 'smile', 'nod', 'headShake']),
  oneHand: new Set(['tuckHair', 'yawn']),
  // with her hands in her pocket: shoulders up a touch and her head tilted a little (her own; the clip moves under it)
  bones: { leftShoulder: [0, 0, 0.05], rightShoulder: [0, 0, -0.05], neck: [0, 0, 0.025], head: [0.02, 0, 0.06] } };
/** How much each hand wants to be in her pocket now ({ left, right }, 0 or 1; avatar.js eases them): only standing
 *  still on the floor with them free, so talking, thinking or a clear mood arm pose takes both out, and a move that
 *  needs one hand (`oneHand`: side 1 is her right hand) takes out only that one. */
export function pocketWanted({ standing, hoodie, state, doing = null, side = 1, moodArms = 0 }) {
  const none = { left: 0, right: 0 };
  if (!standing || !hoodie || moodArms > 0.5) return none;       // (a mood's arm pose wins only when it is clear)
  if (state !== 'idle' && state !== 'listening' && state !== 'companion') return none;
  if (!doing || POCKET.keep.has(doing)) return { left: 1, right: 1 };
  if (POCKET.oneHand.has(doing)) return side === 1 ? { left: 1, right: 0 } : { left: 0, right: 1 };
  return none;
}

export const HANDS = {
  // Natural anime drape: index lightly poised, middle & ring gently paired, pinky gracefully curled inward
  relaxed: { curl: [0.80, 0.98, 1.18, 1.38],
             joints: [0.56, 0.88, 0.66, 0.74, 1.08, 0.82, 0.94, 1.28, 0.98, 1.16, 1.46, 1.12],
             spread: 0.14, thumb: 1.05 },
  // Graceful anime open wave: never a flat wooden rake — progressive curve from index to pinky, soft thumb
  open: { curl: [0.06, 0.06, 0.14, 0.26],
          joints: [0.10, 0.20, 0.16, 0.08, 0.18, 0.14, 0.22, 0.36, 0.28, 0.38, 0.56, 0.44],
          spread: 0.52, thumb: 0.48 },
  // WuWa expressive soft open: delicate S-curve from poised index to softly curled pinky (daydream, happy, breeze)
  softOpen: { curl: [0.30, 0.44, 0.68, 0.94],
              joints: [0.22, 0.36, 0.28, 0.32, 0.52, 0.40, 0.54, 0.78, 0.62, 0.78, 1.08, 0.86],
              spread: 0.26, thumb: 0.70 },
  splay: { curl: [-0.1, -0.15, -0.1, 0], spread: 1.2, thumb: 0 },          // a stretch/fingerFan: fingers wide
  flat: { curl: [0.46, 0.52, 0.64, 0.82], spread: -0.06, thumb: 1.05 },    // cupped gently together: over a yawn, amused, sleeve brush
  loose: { curl: [1.35, 1.62, 1.82, 2.02], spread: -0.05, thumb: 1.25 },   // softly closed: relaxed grip or resting
  grip: { curl: [2.5, 2.8, 2.95, 3.1], spread: 0, thumb: 1.9 },            // closed round a handle or a hem
  pinch: { curl: [1.5, 1.7, 1.95, 2.2], spread: 0.1, thumb: 1.6 },         // a card between fingers and thumb
  // Delicate anime hair-strand hold: index & thumb curved gently together, middle poised, ring & pinky gracefully curled
  hairGrace: { curl: [0.95, 1.08, 1.42, 1.62],
               joints: [0.68, 1.18, 0.96, 0.80, 1.26, 1.04, 1.16, 1.56, 1.24, 1.38, 1.74, 1.36],
               spread: 0.10, thumb: 1.38 },
  chin: { curl: [0.45, 2.05, 2.25, 2.45], spread: -0.04, thumb: 0.72 },    // thinking: index resting softly on chin, other fingers folded gracefully
  point: { curl: [0.1, 1.7, 2.0, 2.3], spread: 0, thumb: 1.2 },            // her index finger out, reaching for the pointer
  // Warm speaking palm-up offer: soft progressive curve, never stiff or flat
  offer: { curl: [0.36, 0.48, 0.68, 0.92],
           joints: [0.26, 0.42, 0.34, 0.36, 0.56, 0.44, 0.54, 0.78, 0.62, 0.76, 1.04, 0.82],
           spread: 0.24, thumb: 0.66 },
  fiddle: { curl: [1.05, 1.42, 1.64, 1.86], spread: 0.02, thumb: 1.45 },   // thumb rubbing the index while she thinks
  shy: { curl: [1.28, 1.48, 1.66, 1.84],
         joints: [0.96, 1.44, 1.20, 1.12, 1.60, 1.34, 1.28, 1.76, 1.48, 1.44, 1.92, 1.60],
         spread: -0.08, thumb: 1.28 },                                     // softly curled & cozy
  laced: { curl: [1.10, 1.28, 1.46, 1.64],
           joints: [0.84, 1.34, 1.12, 0.98, 1.48, 1.24, 1.14, 1.62, 1.36, 1.30, 1.78, 1.48],
           spread: -0.06, thumb: 1.12 },                                   // fingers draped softly over the other hand
  // perched on a window/taskbar edge: knuckles gently angled, mid/tip joints curling softly over the front edge
  ledge: { curl: [0.98, 1.16, 1.32, 1.50],
           joints: [0.42, 1.08, 1.26, 0.52, 1.22, 1.40, 0.66, 1.38, 1.54, 0.78, 1.50, 1.68],
           spread: -0.18, thumb: 1.22 },
  ledgeRight: { curl: [0.90, 1.06, 1.22, 1.40],
                joints: [0.36, 0.98, 1.16, 0.44, 1.12, 1.30, 0.58, 1.26, 1.44, 0.70, 1.40, 1.58],
                spread: -0.15, thumb: 1.16 },
  // perched & floor knee rest: relaxed fingers draped naturally over the curve of her knees (asymmetric left/right)
  kneeRest: { curl: [1.02, 1.22, 1.40, 1.60],
              joints: [0.68, 1.14, 1.28, 0.82, 1.32, 1.46, 1.00, 1.48, 1.62, 1.16, 1.64, 1.78],
              spread: -0.16, thumb: 1.24 },
  kneeRestRight: { curl: [0.91, 1.10, 1.28, 1.48],
                   joints: [0.58, 1.02, 1.16, 0.72, 1.20, 1.34, 0.90, 1.36, 1.50, 1.06, 1.52, 1.66],
                   spread: -0.13, thumb: 1.18 },
};

/** The hand shape a mood or a state asks for, without adding anything random: shy/uncertain hands together, tired
 *  hands loose, listening hands together, thinking's free hand fiddling, and a quiet open-palm offer under a
 *  stressed syllable. While `perched` or `sitting` (on the floor), hands stay softly curled on the surface they
 *  touch instead of splaying flat/open or pulling into a chin hook. Writes into `out`. */
export function handMeaning(out, { state = 'idle', mood = null, strength = 0, tired = 0, beat = 0, perched = false, sitting = false } = {}) {
  out.left = out.right = null; out.weight = 0;
  if (perched || sitting) {
    if (mood === 'angry') {
      out.left = HANDS.loose; out.right = HANDS.loose; out.weight = 0.30 * strength;
    } else if (mood === 'shy') {
      out.left = HANDS.shy; out.right = HANDS.shy; out.weight = 0.24 * strength;
    } else if (mood === 'sad' || mood === 'sleepy') {
      out.left = HANDS.loose; out.right = HANDS.loose; out.weight = 0.22 * strength;
    } else if (mood === 'excited' || mood === 'happy' || mood === 'surprised') {
      out.left = HANDS.relaxed; out.right = HANDS.relaxed; out.weight = 0.18 * strength;
    } else if (mood === 'focused') {
      out.left = HANDS.laced; out.right = HANDS.laced; out.weight = 0.18 * strength;
    } else if (mood === 'curious' || mood === 'thinking' || mood === 'amused' || mood === 'uncertain') {
      out.left = HANDS.relaxed; out.right = HANDS.relaxed; out.weight = 0.12 * strength;
    } else if (tired > 0.25) {
      out.left = HANDS.loose; out.right = HANDS.loose; out.weight = 0.22 * tired;
    }
    return out;
  }
  if (mood === 'excited' || mood === 'happy') {
    out.left = HANDS.softOpen; out.right = HANDS.softOpen; out.weight = 0.55 * strength;
  } else if (mood === 'surprised') {
    out.left = HANDS.softOpen; out.right = HANDS.softOpen; out.weight = 0.6 * strength;
  } else if (mood === 'angry') {
    out.left = HANDS.loose; out.right = HANDS.loose; out.weight = 0.5 * strength;
  } else if (mood === 'sad' || mood === 'sleepy') {
    out.left = HANDS.loose; out.right = HANDS.loose; out.weight = 0.45 * strength;
  } else if (mood === 'shy') {
    out.left = HANDS.shy; out.right = HANDS.shy; out.weight = 0.65 * strength;
  } else if (mood === 'focused') {
    out.left = HANDS.laced; out.right = HANDS.laced; out.weight = 0.75 * strength;
  } else if (mood === 'amused') {
    out.left = HANDS.relaxed; out.right = HANDS.flat; out.weight = 0.55 * strength;
  } else if (mood === 'uncertain') {
    out.left = HANDS.relaxed; out.right = HANDS.offer; out.weight = 0.55 * strength;
  } else if (mood === 'curious' || mood === 'thinking') {
    out.right = HANDS.chin; out.left = HANDS.fiddle; out.weight = 0.55 * strength;
  } else if (tired > 0.25) {
    out.left = HANDS.loose; out.right = HANDS.loose; out.weight = 0.32 * tired;
  } else if (state === 'listening') {
    out.left = HANDS.shy; out.right = HANDS.shy; out.weight = 0.3;
  } else if (state === 'thinking') {
    out.left = HANDS.fiddle; out.weight = 0.45;
  } else if (state === 'speaking' && beat > 0.5) {
    out.right = HANDS.offer; out.weight = 0.18;              // a small "you know?" at the stress, not a flag
  }
  return out;
}

/** How much her fingers are dragged open by a moving hand: 0 while still, 1 at about 6 rad/s of wrist turn. The
 *  wrist itself already lags on its own spring (LOOSE); this is the fingers catching up. */
export function handDrag(speed) {
  return Math.max(0, Math.min(1, (speed || 0) / 6));
}

/** Her hands hanging relaxed at time t: { left, right }. Never quite still (fingerCurl), and as the fingers close
 *  a little the thumb comes in with them. Writes into `out`/`curls` when given (the per-frame path reuses both). */
export function restingHands(t, out, curls = fingerCurl(t)) {
  const dst = out || { left: { curl: new Array(4) }, right: { curl: new Array(4) } };
  for (const side of ['left', 'right']) {
    const h = dst[side] || (dst[side] = {}), c = curls[side];
    if (!h.curl) h.curl = new Array(4);
    for (let i = 0; i < 4; i++) h.curl[i] = c[i];
    const closed = (c[1] - 1) / 0.22;                                         // -1…1: how far through its little squeeze
    const drift = 0.035 * Math.sin(t * 0.7 + (side === 'left' ? 0.3 : 1.6));   // the thumb never freezes either
    h.spread = HANDS.relaxed.spread - 0.08 * closed;
    h.thumb = 1 + 0.1 * closed + drift;
  }
  return dst;
}

/** One hand `w` (0…1) of the way from `a` to `b`. Writes into `out` when given; both old hands and optional
 *  per-joint arrays are blended. */
export function mixHand(a, b, w, out = { curl: new Array(4), spread: 0, thumb: 0 }) {
  const m = (x, y) => x + (y - x) * w;
  if (!out.curl) out.curl = new Array(4);
  for (let i = 0; i < 4; i++) out.curl[i] = m(a.curl[i], b.curl[i]);
  out.spread = m(a.spread, b.spread);
  out.thumb = m(a.thumb, b.thumb);
  if ((a.joints && w < 1) || (b.joints && w > 0)) {
    const aj = a.joints, bj = b.joints;
    if (!out.joints) out.joints = new Array(12);
    for (let k = 0; k < 12; k++) {
      const f = Math.floor(k / 3);
      out.joints[k] = m(aj ? aj[k] : a.curl[f], bj ? bj[k] : b.curl[f]);
    }
  } else if (out.joints) delete out.joints;
  return out;
}

/** Her hands, from what she is doing. `layers` are [{ left?, right? }, weight] in order, each laid over the one
 *  before (a pose's hands, then a gesture's); `talk` (0…1) opens her fingers on the beats of her own voice, and
 *  `swing` (-1…1 per side, walking) keeps them loosely curled, a little more closed on the way back. `out` and `scratch` let the per-frame path reuse every hand and array. */
export function handPose(t, layers = [], { talk = 0, swing = null, drag = null, clear = null } = {}, out, scratch) {
  const dst = out || { left: { curl: new Array(4) }, right: { curl: new Array(4) } };
  const curls = scratch || { left: new Array(4), right: new Array(4) };
  fingerCurl(t, curls);
  restingHands(t, dst, curls);
  for (const side of ['left', 'right']) {
    const h = dst[side];
    if (swing) {
      // walking, her fingers stay loosely curled the whole way (a flat open hand swinging forward reads as a robot
      // or a karate chop); a touch more closed on the way back, the pinky most
      const k = 1.32 + 0.12 * swing[side];
      for (let i = 0; i < 4; i++) h.curl[i] *= k * (1 + 0.06 * i);
      h.spread *= 0.62;
      h.thumb += 0.12;
    }
    if (talk > 0) {                                                          // each hand on its own beat, like talkMotion
      const beat = 0.5 + 0.5 * Math.sin(t * (side === 'left' ? 3.3 : 2.9) + (side === 'left' ? -0.4 : 0.6));
      for (let i = 0; i < 4; i++) h.curl[i] *= 1 - 0.45 * talk * beat;
      h.spread += 0.35 * talk * beat; h.thumb -= 0.3 * talk * beat;
    }
    if (drag) {                                                              // a fast arm opens the fingers a little
      const d = drag[side];
      if (d > 0) {
        for (let i = 0; i < 4; i++) h.curl[i] *= 1 - 0.12 * d;
        h.spread += 0.15 * d; h.thumb -= 0.05 * d;
      }
    }
    for (const [hands, weight] of layers) {
      if (hands?.[side] && weight > 0) mixHand(h, hands[side], Math.min(1, weight), h);
    }
    if (clear?.[side]) h.spread = Math.min(h.spread, 0.06);                  // near her face or chest: don't fan
  }
  return dst;
}

/** The skirt/coat's pull, [x, z]: it lags opposite the hips' turning and trails a little while she walks. `hipV`
 *  is the hips' sideways angular speed (radians a second), `speed` how much of a walk is under way, `side` its
 *  direction (-1…1). Small and clamped, so it sways rather than flares. */
export function clothSway(hipV, speed = 0, side = 0, out = [0, 0], carrySway = 0) {
  const baseX = Math.max(-0.07, Math.min(0.07, -0.04 * (hipV || 0) + 0.015 * (speed || 0) * (side || 0)));
  const baseZ = Math.max(0, Math.min(0.02, 0.008 * (speed || 0)));
  const carry = carrySway || 0;
  out[0] = carry ? Math.max(-0.22, Math.min(0.22, baseX + 0.24 * carry)) : baseX;
  out[1] = carry ? Math.max(0, Math.min(0.04, baseZ + 0.02 * Math.abs(carry))) : baseZ;
  return out;
}

/** The hair's pull at time t, [x, z]: the slow breeze, plus lag opposite her head/body turns, carry sway, and vertical
 *  landing impulse (`liftSpeed`), so even root-local strands (`bangs`, `top`, `hood`) feel body turns and hop landings.
 *  Clamped so a fast turn or drop cannot throw hair out stiffly. Writes into `out` when given. */
export function hairSway(breeze, headV, out = [0, 0], carrySway = 0, bodyYawV = 0, liftSpeed = 0) {
  const yawLag = Math.max(-0.10, Math.min(0.10, -0.026 * (bodyYawV || 0)));
  const baseX = Math.max(-0.18, Math.min(0.18, breeze[0] - 0.035 * headV + yawLag));
  const carry = carrySway || 0;
  const liftLag = Math.max(-0.07, Math.min(0.09, -0.040 * (liftSpeed || 0)));
  out[0] = carry ? Math.max(-0.34, Math.min(0.34, baseX + 0.34 * carry)) : baseX;
  out[1] = Math.max(-0.18, Math.min(0.18, breeze[1] + liftLag));
  return out;
}

// A smooth value noise for the air: deterministic, slow, and never a repeating sine. Two octaves at different
// speeds make a draft that comes and goes without a visible cycle.
const airHash = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
const airNoise = (x, seed = 0) => {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const a = airHash(i + seed * 17.17), b = airHash(i + 1 + seed * 17.17);
  return (a + (b - a) * u) * 2 - 1;
};

/** A breath of air on her hair at time t, [x, z] (small: a share of how hard gravity pulls). A light room draft,
 *  noise-based and never quite still, plus the tiny lift of her breathing; it is much weaker than her own moves. */
export function breeze(t, out = [0, 0]) {
  const gust = 0.35 + 0.65 * (0.5 + 0.5 * airNoise(t * 0.09, 2.1));   // a slight pull even at the stillest
  out[0] = 0.065 * gust * airNoise(t * 0.55, 4.3) + 0.008 * Math.sin(t * 0.85);
  out[1] = 0.05 * gust * airNoise(t * 0.41, 8.7);
  return out;
}

const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
/** Rises over `rise` s from `start`, holds, and falls over `fall` s from `end` (0…1 at time `t`). */
const envelope = (t, start, rise, end, fall) => smooth((t - start) / rise) * (1 - smooth((t - end) / fall));
// The curves that make a movement look alive instead of mechanical:
/** 0 to 1 that starts gently, goes a little past 1 (8%) and settles back. It eases in: a curve that leaves at
 *  full speed makes a limb snap, which is what made the first wave look wrong. */
const overshoot = x => x <= 0 ? 0 : x >= 1 ? 1 : x < 0.7 ? 1.08 * smooth(x / 0.7) : 1 + 0.08 * (1 - smooth((x - 0.7) / 0.3));
/** The same, but it first dips a little the other way (winding up). */
const windUp = x => x <= 0 ? 0 : x < 0.15 ? -0.06 * Math.sin(Math.PI * x / 0.15) : overshoot((x - 0.15) / 0.85);

// ── walking ──

/** How she walks: `speed` in model units a second, `stepsPerS`, and `leg` (hip to ankle, measured on her model).
 *  The stride is worked out from them so a foot moves as far as her body does in a step: feet that swing further
 *  than she moves look like they are skating, which is what made the first walk look wrong. */
// a relaxed stroll: ~0.48 heights/s, 1.5 steps/s (~31 cm per step). Close to the walk clip's own step (~37 cm at her
// size, 1.71 steps/s): squeezing its stride to 22.5 cm while keeping its swing made her throw her feet forward.
export const WALK = { speed: 0.46, stepsPerS: 1.5, leg: 0.44 };
const STRIDE = Math.asin(WALK.speed / WALK.stepsPerS / (2 * WALK.leg));     // thigh swing each way, radians

/** How much of her standing idle motion to keep while she walks `amount` (0…1): her legs and hips give way to the
 *  walk, her arms to the swing, and only a little of the breath stays on top; at 0 nothing changes. */
export function walkingIdleScale(name, amount) {
  const a = Math.max(0, Math.min(1, amount || 0));
  if (!a) return 1;
  if (/Leg|Foot|hips/.test(name)) return 1 - 0.85 * a;
  if (/Arm|Shoulder|Hand/.test(name)) return 1 - 0.55 * a;
  return 1 - 0.25 * a;
}

/** Push a point just outside a body capsule (a sphere `center` + `radius`), as [x, y, z]. Outside: zero. Used for
 *  the hands near her head/chest/hips; the avatar only applies it where the pose isn't an intentional touch. */
export function capsulePush(point, center, radius, out = [0, 0, 0]) {
  const dx = point[0] - center[0], dy = point[1] - center[1], dz = point[2] - center[2];
  const d = Math.hypot(dx, dy, dz);
  out[0] = out[1] = out[2] = 0;
  if (d >= radius) return out;
  if (d < 1e-6) { out[0] = radius; return out; }
  const k = (radius - d + 0.008) / d;                  // a little margin outside
  out[0] = dx * k; out[1] = dy * k; out[2] = dz * k;
  return out;
}

/** One foot of a settle step `u` (0…1) of the way from where it stopped to its resting spot, as [x, y, z]. It
 *  lifts on a small arc (up to 3.5 cm, less for a short move) and comes down exactly on the spot. */
export function settleStep(from, to, u, out = [0, 0, 0]) {
  const f = smooth(Math.max(0, Math.min(1, u)));
  const dx = to[0] - from[0], dz = to[2] - from[2];
  const lift = 0.035 * Math.min(1, Math.hypot(dx, dz) / 0.08) * Math.sin(Math.PI * f);
  out[0] = from[0] + dx * f;
  out[1] = from[1] + (to[1] - from[1]) * f + lift;
  out[2] = from[2] + dz * f;
  return out;
}

/** The anticipation as she starts a walk: for the first 0.24 s her weight shifts onto the standing/pivot leg, her
 *  hips tilt and dip softly (~6 mm), and her chest counter-tilts before the first step lifts. Writes into `out`. */
export function walkStart(t, side = 1, out = { bones: { hips: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0] }, lift: 0, hipShift: 0 }) {
  const h = out.bones.hips, c = out.bones.chest, d = out.bones.head;
  h[2] = c[2] = d[2] = 0; out.lift = 0; out.hipShift = 0;
  if (t > 0 && t < 0.24) {
    const u = t / 0.24, w = Math.sin(Math.PI * u);
    h[2] = 0.038 * side * w;
    c[2] = -0.022 * side * w;
    d[2] = 0.008 * side * w;
    out.lift = -0.006 * w;
    out.hipShift = -0.014 * side * w;
  }
  return out;
}

/** The small breath in as she starts to speak: her chest and shoulders lift gently and her head steadies for the
 *  first 0.34 s, then the words take over. Writes into `out` when given. */
export function speechOnset(t, out = { bones: { chest: [0, 0, 0], head: [0, 0, 0], leftShoulder: [0, 0, 0], rightShoulder: [0, 0, 0] }, lift: 0 }) {
  const c = out.bones.chest, h = out.bones.head;
  const ls = out.bones.leftShoulder || (out.bones.leftShoulder = [0, 0, 0]);
  const rs = out.bones.rightShoulder || (out.bones.rightShoulder = [0, 0, 0]);
  c[0] = h[0] = ls[2] = rs[2] = 0; out.lift = 0;
  if (t > 0 && t < 0.34) {
    const w = Math.sin(Math.PI * t / 0.34);
    c[0] = -0.018 * w;
    h[0] = -0.009 * w;
    ls[2] = 0.016 * w;
    rs[2] = -0.015 * w;
    out.lift = 0.0025 * w;
  }
  return out;
}

/** Quintic smoothstep (zero velocity and zero acceleration at 0 and 1): keeps toe-off and heel-strike slide-free. */
const smoother = u => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * x * (10 + x * (-15 + 6 * x));
};
const lerpAngle = (a, b, u) => a + ((((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI) * u;

const TWO_PI = 2 * Math.PI;
const STANCE_START = Math.PI / 2 - 0.10;           // just before max reach: brief double support (~7.6% of cycle)
const STANCE_END = 3 * Math.PI / 2 + 0.14;
const STANCE_SPAN = STANCE_END - STANCE_START;     // ~53.8% stance
const SWING_SPAN = TWO_PI - STANCE_SPAN;           // ~46.2% swing

/** One foot's gait phase at walk `phase` (side = 'left' | 'right'): whether it is planted on the floor, normalized
 *  progress through stance/swing, ankle lift above flat floor (metres), small forward roll over the ball of the boot
 *  during heel rise, and ground-relative sole pitch (radians: negative = toes up / heel strike, 0 = flat, positive =
 *  toes down / toe-off). */
export function walkFootPose(phase, side = 'left') {
  const p = (((phase + (side === 'right' ? Math.PI : 0)) % TWO_PI) + TWO_PI) % TWO_PI;
  if (p >= STANCE_START && p <= STANCE_END) {
    const s = (p - STANCE_START) / STANCE_SPAN;
    let pitch = 0, ankleLift = 0, ballFwd = 0;
    if (s < 0.26) {                                 // soft heel strike -> foot flat: the toes lower, never slap
      const u = smooth(s / 0.26);
      pitch = -0.15 * (1 - u);
      ankleLift = 0.003 * (1 - u);
    } else if (s > 0.72) {                          // heel rise -> toe-off
      const u = smooth((s - 0.72) / 0.28);
      pitch = 0.38 * u;
      ankleLift = 0.024 * u;
      ballFwd = 0.005 * u;
    }
    return { planted: true, stanceU: s, swingU: 0, ankleLift, ballFwd, pitch };
  }
  const dp = p > STANCE_END ? p - STANCE_END : p + TWO_PI - STANCE_END;
  const u = Math.max(0, Math.min(1, dp / SWING_SPAN));
  const su = smooth(u);
  // a light step skims the floor: just enough arc to clear it (a high lift reads as marching / stomping)
  const ankleLift = 0.022 * (1 - su) + 0.003 * su + 0.020 * Math.sin(Math.PI * Math.pow(u, 0.85)) ** 1.35;
  const ballFwd = u < 0.25 ? 0.005 * (1 - smooth(u / 0.25)) : 0;
  let pitch;
  if (u < 0.35) {                                   // early swing: toes trail softly as the knee folds
    const k = smooth(u / 0.35);
    pitch = 0.38 * (1 - k) + 0.06 * k;
  } else if (u < 0.72) {                            // mid swing: sole levels cleanly to clear the floor
    const k = smooth((u - 0.35) / 0.37);
    pitch = 0.06 * (1 - k) - 0.08 * k;
  } else {                                          // terminal swing: dorsiflexes for a clean heel strike
    const k = smooth((u - 0.72) / 0.28);
    pitch = -0.08 * (1 - k) - 0.15 * k;
  }
  return { planted: false, stanceU: 0, swingU: u, ankleLift, ballFwd, pitch };
}

/** Grounded knee flexion through walk `phase` for `side`: crisp 0.12 rad extension at heel strike and mid-stance
 *  passing, quick loading-response cushion peaking at Down (`stanceU ≈ 0.16`), push-off break into swing, and
 *  early-swing knee whip (`u ≈ 0.35`) so the boot clears the floor cleanly. */
function walkKneeAngle(phase, side) {
  const fp = walkFootPose(phase, side);
  if (fp.planted) {
    // Loading cushion peaks right around Richard Williams' "Down" pose (~16% of stance), then recovers into Passing
    const load = fp.stanceU < 0.46 ? Math.sin(Math.PI * smooth(fp.stanceU / 0.46)) ** 1.15 : 0;
    const prePush = fp.stanceU > 0.68 ? smooth((fp.stanceU - 0.68) / 0.32) : 0;
    return 0.17 + 0.09 * load + 0.09 * prePush;
  }
  const u = fp.swingU;
  // Peak knee fold around u ≈ 0.35 so toes clear the floor early, then extend smoothly toward heel strike
  const up = smooth(u / 0.35), down = smooth((u - 0.35) / 0.65);
  return 0.17 + 0.03 * (1 - down) + 0.46 * up * (1 - down);
}

/** One moment of a walk, added on top of her pose: `phase` runs 2π per two steps. Built around Richard Williams'
 *  Contact → Down → Passing → Up keyframes: third-harmonic stride flattening eliminates pure-sine skating during stance,
 *  pelvis drops lowest at Down and rises highest at Up while shifting over the standing foot with pelvic list, chest
 *  and both shoulders counter-rotate with cascading spine lag, feet roll heel-to-toe with full shin compensation, and
 *  arms swing smoothly opposite the legs with trailing forearms and wrists. */
export function walkCycle(phase) {
  const s = Math.sin(phase);
  // Linearized stance sweep: matches constant root ground speed across stance instead of pure-sine slowing/skating,
  // while preserving exact odd-harmonic symmetry (`leftUpperLeg + rightUpperLeg === 0`) and peak `STRIDE` at π/2.
  const strideWave = (Math.sin(phase) - 0.10 * Math.sin(3 * phase)) / 1.10;
  const a = STRIDE;
  // calm arms: this coded cycle now shows mostly while she starts and stops (the walk clip has the stride), and a big
  // swing with bent elbows there read as getting ready to run
  const armA = 0.21;
  // Quarter-step lag aligns double-bounce lowest with Down (~π/2 + 0.41) and highest with Up (~3π/2 - 0.41)
  const hipBob = Math.cos(2 * phase - 0.82);
  const hipZ = -0.052 * Math.cos(phase - 0.18);
  const lThighX = -a * strideWave, rThighX = a * strideWave;
  const lKneeX = walkKneeAngle(phase, 'left'), rKneeX = walkKneeAngle(phase, 'right');
  const lPose = walkFootPose(phase, 'left'), rPose = walkFootPose(phase, 'right');
  // Compensate thigh + knee pitch so target ground-relative sole pitch holds flat in stance and level in swing
  const lFootX = lPose.pitch - (lThighX + lKneeX);
  const rFootX = rPose.pitch - (rThighX + rKneeX);
  // Subtle natural asymmetry between left & right arm swing so the walk feels organic rather than mirrored
  // No two steps alike: the upper body's swing breathes slowly in size (periods of ~4 and ~9 steps, never in step
  // with each other), so the walk never repeats like a machine. The legs stay exact (planted feet must not skate).
  const vary = 1 + 0.10 * Math.sin(0.23 * phase + 0.7) + 0.06 * Math.sin(0.53 * phase + 2.1);
  const varyR = 1 + 0.08 * Math.sin(0.29 * phase + 2.4) + 0.05 * Math.sin(0.47 * phase + 0.3);   // her other arm drifts on its own
  const sL = Math.sin(phase) * vary, sR = Math.sin(phase - 0.05) * varyR;
  // elbows: always softly bent while walking, folding further on the forward swing (a smooth wave, not a half-wave
  // pulse that snaps the arm straight for half of every step)
  const fL = (0.5 - 0.5 * Math.sin(phase - 0.55)) ** 1.3, fR = (0.5 + 0.5 * Math.sin(phase - 0.60)) ** 1.3;
  const armCurveL = 0.022 * Math.max(0, -sL);
  const armCurveR = 0.022 * Math.max(0, sR);
  return {
    lift: 0.0085 * (1 + hipBob),
    // walks a little lower than she stands (soft knees, never stilts) and barely sinks on each footfall: a big
    // drop right after heel strike is what reads as stomping
    hipOffset: [-0.012 * Math.cos(phase - 0.15), -0.012 + 0.005 * hipBob, 0],
    swing: { left: Math.sin(phase - 0.85), right: -Math.sin(phase - 0.85) },     // for her fingers: they trail each arm
    bones: {
      leftUpperLeg: [lThighX, 0, 0], rightUpperLeg: [rThighX, 0, 0],
      leftLowerLeg: [lKneeX, 0, 0], rightLowerLeg: [rKneeX, 0, 0],
      leftFoot: [lFootX, 0, 0], rightFoot: [rFootX, 0, 0],
      // relaxed arms swing opposite legs on a subtle figure-8 arc; both shoulders counter-rotate & heave softly
      leftShoulder: [0.030 * s * vary, 0.050 * s * vary, 0.030 * Math.cos(phase - 0.35)],
      rightShoulder: [-0.030 * s * vary, 0.050 * s * vary, -0.030 * Math.cos(phase - 0.35)],
      leftUpperArm: [armA * sL, 0.055 * fL, -0.024 + 0.016 * Math.cos(phase - 0.3), 0.06 * fL],
      rightUpperArm: [-armA * 0.96 * sR, -0.055 * fR, 0.024 - 0.016 * Math.cos(phase - 0.3), 0.06 * fR],
      // (with her standing elbow under it, ~20-30°: as the walk clip has it, so nothing changes when it takes over)
      leftLowerArm: [0, -0.06 - 0.14 * fL, 0],
      rightLowerArm: [0, 0.08 + 0.13 * fR, 0],
      leftHand: [0.045 * Math.sin(phase - 1.15), 0.08 * Math.sin(phase - 1.25), -0.045 + 0.020 * sL],
      rightHand: [-0.045 * Math.sin(phase - 1.20), -0.08 * Math.sin(phase - 1.30), 0.045 - 0.020 * sR],
      // left leg forward (s > 0) pulls left hip forward (-y yaw); passing leg drops its hip (pelvic list in z);
      // spine & chest counter-rotate and counter-tilt with cascading lag; neck & head stabilize forward gaze
      hips: [0.012 * Math.cos(2 * phase - 0.9), -0.085 * strideWave, hipZ],
      spine: [0.042 + 0.008 * Math.cos(2 * phase - 1.0), 0.058 * Math.sin(phase - 0.25) * vary, 0.032 * Math.cos(phase - 0.32)],
      chest: [0.014 - 0.009 * Math.cos(2 * phase - 1.1), 0.095 * Math.sin(phase - 0.45) * vary, 0.036 * Math.cos(phase - 0.50)],
      neck: [-0.018 - 0.009 * Math.cos(2 * phase - 1.2), -0.034 * Math.sin(phase - 0.60), -0.010 * Math.cos(phase - 0.62)],
      // the head rides the hip sway a beat late (a soft tilt, never locked level like a camera on a gimbal)
      head: [-0.022 - 0.012 * Math.cos(2 * phase - 1.4), -0.024 * Math.sin(phase - 0.75), -0.022 * Math.cos(phase - 0.95)],
    },
  };
}

/** Contra-body axial counter-rotation, pelvic list, and hoodie-pocket arm clearance layered onto walking (`amount` 0…1,
 *  `clipW` 0…1). Drives VRM 1.0's `upperChest` (which retargeted clips leave at rest) in both coded and clip walks, and
 *  reinforces pelvic yaw/list vs lumbar/thoracic/clavicle counter-swing when `walk.fbx` is active so her upper body
 *  reads fluidly through the oversized black hoodie instead of moving as a stiff block. */
export function walkTorsoPolish(phase, amount = 0, clipW = 0) {
  const amt = Math.max(0, Math.min(1, +amount || 0));
  if (amt <= 1e-4) return null;
  const cw = Math.max(0, Math.min(1, +clipW || 0)) * amt;
  const s = (Math.sin(phase) - 0.10 * Math.sin(3 * phase)) / 1.10;
  return {
    upperChest: [
      -0.008 * Math.cos(2 * phase - 1.15) * amt,
      0.072 * Math.sin(phase - 0.42) * amt,
      0.026 * Math.cos(phase - 0.48) * amt,
      0,
    ],
    hips: [0, -0.048 * s * cw, -0.032 * Math.cos(phase - 0.18) * cw],
    spine: [0, 0.026 * Math.sin(phase - 0.25) * cw, 0.018 * Math.cos(phase - 0.30) * cw],
    chest: [0, 0.038 * Math.sin(phase - 0.40) * cw, 0.020 * Math.cos(phase - 0.45) * cw],
    leftShoulder: [0.018 * Math.sin(phase) * cw, 0.034 * Math.sin(phase - 0.40) * cw, 0.020 * Math.cos(phase - 0.35) * cw],
    rightShoulder: [-0.018 * Math.sin(phase) * cw, 0.034 * Math.sin(phase - 0.40) * cw, -0.020 * Math.cos(phase - 0.35) * cw],
    leftUpperArm: [0, 0, 0.034 * cw],
    rightUpperArm: [0, 0, -0.034 * cw],
  };
}

/** A foot's local angle through the walk cycle (for fallback FK without foot IK): heel strike (toes up), flat mid-stance,
 *  and clear toe-off push behind her. */
function footRoll(phase) {
  return walkFootPose(phase, 'left').pitch;
}

/** Stride warping (as game engines do it, e.g. Unreal's Stride Warping): a walk clip's feet are placed for the clip's
 *  own step length, which is not hers, so its planted foot slides. Each foot's offset from her hips is split along the
 *  way she FACES (the clip's forward and sideways), the forward part scaled by `k` (her step length / the clip's) and
 *  laid along the way she TRAVELS, the sideways part kept across it: a stance foot then moves back under her exactly as
 *  fast as she moves forward, and her feet keep their own sides of the line she walks. (Scaling only along the travel
 *  line left part of the clip's stride, swinging sideways whenever she faces a little off it, and her feet crossed.)
 *  `foot`, `hips`: world [x, y, z]; `dir`: travel direction [x, z] (unit); `facing`: the way she faces [x, z] (unit;
 *  her left is [facing.z, -facing.x]); `side`: 'left' | 'right' keeps that foot at least `apart` (m) on its own side;
 *  `floorY`: the lowest an ankle may go (her standing ankle height). `lift` scales how high the foot comes off the
 *  floor (a shorter step lifts the foot less: kept at full height, a foot on a short step kicked up behind her and the
 *  knee folded too far). */
export function strideWarp(foot, hips, dir, k, floorY = -Infinity, out = [0, 0, 0], facing = dir, side = null, apart = 0.03,
                           lift = 1) {
  const dx = foot[0] - hips[0], dz = foot[2] - hips[2];
  const fwd = dx * facing[0] + dz * facing[1];
  let lat = dx * facing[1] - dz * facing[0];
  if (side === 'left') lat = Math.max(lat, apart);
  else if (side === 'right') lat = Math.min(lat, -apart);
  out[0] = hips[0] + dir[0] * fwd * k + dir[1] * lat;
  out[1] = Number.isFinite(floorY) ? floorY + Math.max(0, foot[1] - floorY) * lift : foot[1];
  out[2] = hips[2] + dir[1] * fwd * k - dir[0] * lat;
  return out;
}

/** Foot locking (the other half of what games layer on a walk clip): once a foot touches down it stays exactly where
 *  it landed until its heel lifts, then eases back to the clip's own path over `release` seconds, so what is left of
 *  the clip's slide (its hips don't move at an even speed, her window does) never shows. Touching down is the foot
 *  within `down` of the floor, lifting is `up` above it (hysteresis, so it doesn't flicker). While held, only where
 *  it stands is pinned: the ankle still rises with the clip as the heel comes up. A lock also lets go once the foot is
 *  further than `reach` from her hips (`hips` [x, z]), as when a walk starts with that foot still under her: a leg
 *  can't stretch that far, and a held foot would only drag her leg straight. `state` per foot:
 *  { locked, at: [x, y, z], fade }; `target` is where the clip (warped) has the foot now; returns where to put it. */
export function footLockStep(state, target, floorY, dt, { down = 0.005, up = 0.03, release = 0.12, reach = 0.24, hips = null,
                             settled = 0.35, canLock = true, forceRelease = false } = {}, out = [0, 0, 0]) {
  const h = target[1] - floorY;
  // landed means low AND nearly still (`settled` m/s along the floor): a foot skimming the floor at the end of its
  // swing isn't down yet, and catching it there stops it dead
  const speed = state.prev && dt > 0 ? Math.hypot(target[0] - state.prev[0], target[2] - state.prev[2]) / dt : 0;
  state.prev = [target[0], target[1], target[2]];
  const far = hips && state.locked && Math.hypot(state.at[0] - hips[0], state.at[2] - hips[1]) > reach;
  if (!state.locked && canLock && h < down && !state.far && speed < settled) {
    state.locked = true;
    state.fade = 0;
    state.at = [target[0], Math.max(floorY, target[1]), target[2]];
  } else if (state.locked && (h > up || far || forceRelease)) {
    state.far = !!far;                                // (not again until this foot has lifted)
    state.locked = false;
    state.fade = 1;                                   // ease out of the lock from where she was planted
  }
  if (state.far && h > down * 2) state.far = false;
  if (state.locked) {
    out[0] = state.at[0]; out[1] = Math.max(floorY, target[1]); out[2] = state.at[2];
    return out;
  }
  if (state.fade > 0 && state.at) {
    state.fade = Math.max(0, state.fade - dt / release);
    const w = state.fade * state.fade * (3 - 2 * state.fade);
    out[0] = target[0] + (state.at[0] - target[0]) * w;
    out[1] = target[1];
    out[2] = target[2] + (state.at[2] - target[2]) * w;
    return out;
  }
  out[0] = target[0]; out[1] = target[1]; out[2] = target[2];
  return out;
}

/** Where an ankle can actually go: a foot further from the hip joint than `most` (a little under the leg's full
 *  length) has its ankle raised until it fits, which is a heel coming up at toe-off (or the toes up at heel strike),
 *  rather than the whole foot being dragged toward her as a too-short leg would. Only too far: nearer is left alone.
 *  `target`, `hip`: world [x, y, z]. */
export function reachableAnkle(target, hip, most, out = [0, 0, 0]) {
  const dx = target[0] - hip[0], dz = target[2] - hip[2], flat = Math.hypot(dx, dz);
  out[0] = target[0]; out[2] = target[2]; out[1] = target[1];
  if (Math.hypot(flat, target[1] - hip[1]) <= most || flat >= most) return out;
  out[1] = hip[1] - Math.sqrt(most * most - flat * flat);
  return out;
}

/** k for strideWarp: her step (WALK) over the clip's (the distance between its feet at contact), kept in a sane
 *  range so a clip measured oddly can't fold or overstretch her legs. */
export const strideScale = clipStep => clipStep > 0.01
  ? Math.max(0.5, Math.min(1.5, (WALK.speed / WALK.stepsPerS) / clipStep)) : 1;

/** Persistent state for world-space foot planting during walks and turns (pure, mutated in place by walkFeetStep). */
export function createWalkFeet() {
  const mk = () => ({
    anchor: [0, 0, 0], yaw: 0,
    from: [0, 0, 0], fromYaw: 0,
    to: [0, 0, 0], toYaw: 0,
    outPos: [0, 0, 0], outYaw: 0, outPitch: 0,
    prevPlanted: true, locked: false, swingStartU: 0,
  });
  return {
    active: false,
    mode: 'idle',
    turnStepIdx: -1,
    turnFirst: 'left',
    hipSway: 0,
    hipDrop: 0,
    left: mk(),
    right: mk(),
  };
}

/** World position of a foot resting relative to `root` at heading `yaw`, scaled laterally by `trackScale` and shifted
 *  forward by `fwdOff` (metres). */
function footSpotWorld(root, restFoot, yaw, trackScale = 1, fwdOff = 0, out = [0, 0, 0]) {
  const lx = restFoot[0] * trackScale;
  const lz = restFoot[2] + fwdOff;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  out[0] = root.x + lx * cy + lz * sy;
  out[1] = root.y + restFoot[1];
  out[2] = root.z - lx * sy + lz * cy;
  return out;
}

/** The walk clip has just handed her feet back to her coded steps (`walkFeetStep`): the coded planner takes over
 *  from where her feet really are (`feet`: { left, right } world [x, y, z], where the clip's foot lock left them),
 *  not from its own spots a few cm away, which made both feet jump in one frame as a walk came to a stop. */
export function rebaseWalkFeet(state, feet) {
  if (!state?.active) return;
  for (const side of ['left', 'right']) {
    const s = state[side], p = feet?.[side];
    if (!s || !p || !p.every(Number.isFinite)) continue;
    for (const v of [s.anchor, s.from, s.to, s.outPos]) { v[0] = p[0]; v[2] = p[2]; }
    s.outPos[1] = p[1];
  }
}

/** Steps the world-space foot-planting solver one frame while walking, turning, or peeking.
 *  - Straight walking: feet track strictly along her actual travel path (`travelYaw`) so 3/4 body yaw never drifts
 *    her stance sideways; planted stance feet stay locked in world space (0 mm/f slide), with heel-strike -> foot-flat
 *    -> toe-off pitch and landing points frozen in the last 38% of swing so touchdown is slide-free too.
 *  - Turning (72° = 2 steps, 180° = 4 nimble steps): picks any unweighted/trailing foot first so boots never cross,
 *    keeping the pivot boot 100% planted while the other lifts and steps round to the new heading.
 *  Returns `{ left: { pos, yaw, pitch }, right: { pos, yaw, pitch }, hipSway, hipDrop }`. */
export function walkFeetStep(state, { going, root, restFeet, curFeet, dt = 1 / 60 }) {
  if (!going || !restFeet?.left || !restFeet?.right) {
    state.active = false;
    state.mode = 'idle';
    state.turnStepIdx = -1;
    return null;
  }
  const floorY = root.y + 0.5 * (restFeet.left[1] + restFeet.right[1]);
  if (!state.active) {
    state.active = true;
    state.mode = 'idle';
    state.turnStepIdx = -1;
    state.hipSway = 0;
    state.hipDrop = 0;
    for (const side of ['left', 'right']) {
      const s = state[side];
      const sign = side === 'left' ? 1 : -1;
      const p = curFeet?.[side] || footSpotWorld(root, restFeet[side], root.yaw, 1, 0);
      s.anchor[0] = s.from[0] = s.to[0] = s.outPos[0] = p[0];
      s.anchor[1] = s.from[1] = s.to[1] = s.outPos[1] = floorY;
      s.anchor[2] = s.from[2] = s.to[2] = s.outPos[2] = p[2];
      s.yaw = s.fromYaw = s.toYaw = s.outYaw = root.yaw + sign * 0.03;
      s.outPitch = 0;
      s.prevPlanted = true;
      s.locked = false;
      s.swingStartU = 0;
    }
  }

  const mode = going.turnDir ? 'turn' : (going.peek > 0.001 || going.speed < 0.001) ? 'pause' : 'walk';
  const modeChanged = mode !== state.mode;
  if (modeChanged) {
    const prevMode = state.mode;
    state.mode = mode;
    state.turnStepIdx = -1;
    if (mode === 'turn') {
      // Pick which foot steps first: any foot still in the air goes first, else the foot further from the turned rest
      // spot (or the natural turn-side foot when both are evenly placed), so boots never cross or get left behind.
      const lAir = state.left.outPos[1] - floorY;
      const rAir = state.right.outPos[1] - floorY;
      if (lAir > rAir + 0.006) state.turnFirst = 'left';
      else if (rAir > lAir + 0.006) state.turnFirst = 'right';
      else {
        const goalL = footSpotWorld(root, restFeet.left, going.turnToYaw, 1, 0);
        const goalR = footSpotWorld(root, restFeet.right, going.turnToYaw, 1, 0);
        const dL = Math.hypot(state.left.outPos[0] - goalL[0], state.left.outPos[2] - goalL[2]);
        const dR = Math.hypot(state.right.outPos[0] - goalR[0], state.right.outPos[2] - goalR[2]);
        if (Math.abs(dL - dR) > 0.03) state.turnFirst = dL > dR ? 'left' : 'right';
        else state.turnFirst = going.turnDir > 0 ? 'left' : 'right';
      }
    }
    for (const side of ['left', 'right']) {
      const s = state[side];
      s.anchor[0] = s.outPos[0]; s.anchor[1] = floorY; s.anchor[2] = s.outPos[2];
      s.yaw = s.outYaw;
      s.from[0] = s.outPos[0]; s.from[1] = s.outPos[1]; s.from[2] = s.outPos[2];
      s.fromYaw = s.outYaw;
      s.to[0] = s.outPos[0]; s.to[1] = floorY; s.to[2] = s.outPos[2];
      s.toYaw = s.outYaw;
      s.locked = false;
      if (mode === 'walk') {
        const fp = walkFootPose(going.phase, side);
        s.prevPlanted = fp.planted;
        s.swingStartU = fp.planted ? 0 : fp.swingU;
      } else {
        s.prevPlanted = true;
        s.swingStartU = 0;
        // If entering a pause while a foot was mid-air, land it smoothly onto its current spot.
        if (prevMode === 'walk' && mode === 'pause') s.outPos[1] = floorY;
      }
    }
  }

  let wantSway = 0, wantDrop = -0.002;
  if (mode === 'turn') {
    const steps = going.turnSteps || 2;
    const u0 = steps >= 4 ? 0.04 : 0.06, u1 = 0.96, span = (u1 - u0) / steps;
    const u = Math.max(0, Math.min(1, going.turnU || 0));
    const first = state.turnFirst;
    const second = first === 'left' ? 'right' : 'left';
    if (u < u0) {
      // Anticipation before the first step lifts: weight shifts gently onto the pivot foot while both boots stay planted.
      const w = smooth(u / u0);
      wantSway = (second === 'left' ? 1 : -1) * 0.011 * w;
      wantDrop = -0.006 * w;
      for (const side of ['left', 'right']) {
        const s = state[side];
        s.outPos[0] = s.anchor[0]; s.outPos[1] += (floorY - s.outPos[1]) * 0.45; s.outPos[2] = s.anchor[2];
        s.outYaw = s.yaw; s.outPitch = 0;
      }
    } else if (u >= u1) {
      // Turn complete: both boots planted cleanly at their landed anchors.
      if (state.turnStepIdx >= 0 && state.turnStepIdx < steps) {
        const prevMover = state.turnStepIdx % 2 === 0 ? first : second;
        const pm = state[prevMover];
        pm.anchor[0] = pm.to[0]; pm.anchor[1] = floorY; pm.anchor[2] = pm.to[2];
        pm.yaw = pm.toYaw;
        state.turnStepIdx = steps;
      }
      for (const side of ['left', 'right']) {
        const s = state[side];
        s.outPos[0] = s.anchor[0]; s.outPos[1] = floorY; s.outPos[2] = s.anchor[2];
        s.outYaw = s.yaw; s.outPitch = 0;
      }
      wantSway = 0; wantDrop = -0.003;
    } else {
      const k = Math.min(steps - 1, Math.floor((u - u0) / span));
      const localU = Math.max(0, Math.min(1, (u - u0 - k * span) / span));
      const mover = k % 2 === 0 ? first : second;
      const pivot = mover === 'left' ? 'right' : 'left';
      if (k !== state.turnStepIdx) {
        if (state.turnStepIdx >= 0) {
          const prevMover = state.turnStepIdx % 2 === 0 ? first : second;
          const pm = state[prevMover];
          pm.anchor[0] = pm.to[0]; pm.anchor[1] = floorY; pm.anchor[2] = pm.to[2];
          pm.yaw = pm.toYaw;
        }
        state.turnStepIdx = k;
        const m = state[mover];
        const mSign = mover === 'left' ? 1 : -1;
        m.from[0] = m.outPos[0]; m.from[1] = m.outPos[1]; m.from[2] = m.outPos[2];
        m.fromYaw = m.outYaw;
        const frac = steps === 4 ? [0.36, 0.72, 1.0, 1.0][k]
                   : steps === 3 ? [0.45, 0.92, 1.0][k]
                   : 1.0;
        const stepYaw = going.turnFromYaw + (going.turnToYaw - going.turnFromYaw) * frac;
        // On the final turn to face front (turnToYaw === 0), the second foot lands ~3.0 cm trailing open
        // so the post-walk settle step brings her boots cleanly together; when turning side-on to walk off,
        // compensate back-set heel origins (`restFeet.z < 0`) so her arches land directly under her pelvis.
        const centerFwd = !going.finalFront ? Math.max(0, -restFeet[mover][2]) + (k === steps - 1 ? 0.012 : -0.006) : 0;
        const trailOff = going.finalFront && k === steps - 1 ? -0.030 : centerFwd;
        footSpotWorld(root, restFeet[mover], stepYaw, 1.0, trailOff, m.to);
        m.to[1] = floorY;
        m.toYaw = stepYaw + mSign * 0.03;
      }
      // Stepping foot lifts in a crisp arc (with a slight outward curve away from the pivot boot so boots never clip)
      // and completes horizontal travel by localU = 0.88 so it descends vertically onto its anchor with zero slide.
      const m = state[mover];
      const f = smoother(Math.min(1, localU / 0.88));
      const liftH = steps >= 3 ? 0.038 : 0.034;
      const midYaw = lerpAngle(m.fromYaw, m.toYaw, 0.5);
      const outSign = mover === 'left' ? 1 : -1;
      const outArc = 0.022 * Math.sin(Math.PI * Math.min(1, localU / 0.88));
      m.outPos[0] = m.from[0] + (m.to[0] - m.from[0]) * f + Math.cos(midYaw) * outSign * outArc;
      m.outPos[1] = m.from[1] + (floorY - m.from[1]) * smoother(localU) + liftH * Math.sin(Math.PI * localU) ** 1.1;
      m.outPos[2] = m.from[2] + (m.to[2] - m.from[2]) * f - Math.sin(midYaw) * outSign * outArc;
      m.outYaw = lerpAngle(m.fromYaw, m.toYaw, f);
      m.outPitch = -0.09 * Math.sin(Math.PI * localU);
      // Pivot foot stays 100% locked on the floor (0 mm horizontal slide).
      const p = state[pivot];
      p.outPos[0] = p.anchor[0]; p.outPos[1] += (floorY - p.outPos[1]) * 0.5; p.outPos[2] = p.anchor[2];
      p.outYaw = p.yaw;
      p.outPitch = 0;
      // Weight shifts smoothly onto the planted pivot foot while the other lifts.
      const liftW = Math.sin(Math.PI * localU);
      wantSway = (pivot === 'left' ? 1 : -1) * 0.010 * (0.4 + 0.6 * liftW);
      wantDrop = -0.005 - 0.004 * liftW;
    }
  } else if (mode === 'pause') {
    for (const side of ['left', 'right']) {
      const s = state[side];
      s.outPos[0] = s.anchor[0]; s.outPos[1] += (floorY - s.outPos[1]) * 0.4; s.outPos[2] = s.anchor[2];
      s.outYaw = s.yaw; s.outPitch *= 0.65;
    }
    wantSway = 0; wantDrop = -0.002;
  } else {
    // Straight walking: align boot tracks to her actual travel direction (pure +/-X) so 3/4 body yaw never drifts
    // her stance sideways; planted feet stay locked in world space (0 mm/f slide) and swing targets freeze before landing.
    const halfStride = 0.5 * (WALK.speed / WALK.stepsPerS);
    const spd = Math.max(0, Math.min(1, going.speed || 0));
    const amt = Math.max(0, Math.min(1, going.amount || 0));
    const rollAmt = smooth(Math.min(1, amt / 0.35));   // eases heel/toe roll smoothly in from turn and out at stop
    const trackScale = 1 - 0.16 * spd;                 // light feminine narrowing (~75-80 mm sep, never crossing)
    const omega = Math.PI * WALK.stepsPerS * Math.max(0.35, spd);
    const moveSpd = Math.hypot(root.vx || 0, root.vz || 0);
    const travelYaw = moveSpd > 0.03 ? Math.atan2(root.vx, root.vz) : (going.yaw >= 0 ? Math.PI / 2 : -Math.PI / 2);
    const bootYaw = lerpAngle(root.yaw, travelYaw, 0.55);
    for (const side of ['left', 'right']) {
      const s = state[side];
      const sign = side === 'left' ? 1 : -1;
      const fp = walkFootPose(going.phase, side);
      if (fp.planted) {
        if (!s.prevPlanted) {
          s.anchor[0] = s.outPos[0]; s.anchor[1] = floorY; s.anchor[2] = s.outPos[2];
          s.yaw = s.outYaw;
          s.swingStartU = 0;
        }
        // Safety reach clamp only if root teleported far away (> 0.22 m); never triggers in normal walking.
        const dx = s.anchor[0] - root.x, dz = s.anchor[2] - root.z;
        const r = Math.hypot(dx, dz);
        if (r > 0.22) {
          const k = 0.22 / r;
          s.anchor[0] = root.x + dx * k; s.anchor[2] = root.z + dz * k;
        }
        s.outPos[0] = s.anchor[0] + Math.sin(s.yaw) * fp.ballFwd * rollAmt;
        s.outPos[1] = floorY + fp.ankleLift * rollAmt;
        s.outPos[2] = s.anchor[2] + Math.cos(s.yaw) * fp.ballFwd * rollAmt;
        s.outYaw = s.yaw;
        s.outPitch = fp.pitch * rollAmt;
      } else {
        if (s.prevPlanted) {
          s.from[0] = s.outPos[0]; s.from[1] = s.outPos[1]; s.from[2] = s.outPos[2];
          s.fromYaw = s.outYaw;
          s.locked = false;
          s.swingStartU = 0;
        }
        const uEff = Math.max(0, Math.min(1, (fp.swingU - s.swingStartU) / Math.max(0.08, 1 - s.swingStartU)));
        if (!s.locked) {
          const remS = Math.min(0.28, (1 - fp.swingU) * SWING_SPAN / omega);
          const predRoot = { x: root.x + (root.vx || 0) * remS, y: root.y, z: root.z + (root.vz || 0) * remS };
          const openStep = s.swingStartU > 0.05 && (going.accel || 0) >= -0.02
            ? 0.48 * smooth(Math.min(1, (spd + 0.08) / 0.30)) : 0;
          const landSpd = Math.max(openStep, Math.min(1, spd + (going.accel || 0) * remS * 0.72));
          const soleCenter = Math.max(0, -restFeet[side][2]) * smooth(Math.min(1, (spd + openStep) / 0.25));
          const fwdOff = halfStride * landSpd + soleCenter;
          footSpotWorld(predRoot, restFeet[side], travelYaw, trackScale, fwdOff, s.to);
          s.to[1] = floorY;
          s.toYaw = bootYaw + sign * 0.03;
          if (uEff >= 0.62) s.locked = true;           // freeze landing spot before heel strike -> 0 mm/f touchdown slide
        }
        // Finish horizontal swing right into heel strike (`uEff = 0.96`) so the foot lands cleanly under its stride arc.
        const f = smoother(Math.min(1, uEff / 0.96));
        const liftScale = s.swingStartU > 0.05 ? Math.sin(Math.PI * uEff) : (0.35 + 0.65 * rollAmt);
        const arcLift = s.swingStartU > 0.05 ? 0.036 * liftScale : fp.ankleLift * liftScale;
        s.outPos[0] = s.from[0] + (s.to[0] - s.from[0]) * f;
        s.outPos[1] = floorY + arcLift;
        s.outPos[2] = s.from[2] + (s.to[2] - s.from[2]) * f;
        s.outYaw = lerpAngle(s.fromYaw, s.toYaw, f);
        s.outPitch = fp.pitch * rollAmt;
      }
      s.prevPlanted = fp.planted;
    }
    const hc = walkCycle(going.phase).hipOffset;
    wantSway = hc[0] * amt;
    wantDrop = hc[1] * amt - 0.002 * (1 - amt);
  }

  // Fast follow (`0.02 s`) prevents phase lag from shifting Down-pose knee cushion into tall mid-stance passing.
  // Turning on the spot and pausing, the target jumps (the anticipation ramp, the other foot taking its step): a
  // short real ease there, or her hips popped 5-8 mm in one frame as a turn started and between its steps.
  const kHip = 1 - Math.exp(-Math.max(0, dt) / (mode === 'walk' ? 0.02 : 0.08));
  state.hipSway += (wantSway - state.hipSway) * kHip;
  state.hipDrop += (wantDrop - state.hipDrop) * kHip;

  return {
    left: { pos: state.left.outPos, yaw: state.left.outYaw, pitch: state.left.outPitch },
    right: { pos: state.right.outPos, yaw: state.right.outYaw, pitch: state.right.outPitch },
    hipSway: state.hipSway,
    hipDrop: state.hipDrop,
  };
}

const TURN_S = 0.45, WALK_SPEED = WALK.speed, STEPS_PER_S = WALK.stepsPerS, SIDE_ON = 1.25;    // seconds, units/s, steps/s, radians
const RAMP_S = 0.4;                     // she takes this long to get up to walking speed, and to come to a stop
/** A leg starts and ends with her standing still this long: she turns only standing, settles, then walks off, and
 *  comes to a stop before she turns again (a turn flowing straight into the first steps looked like turning while
 *  walking). */
const HOLD_S = 0.2;

/** How long one leg of a stroll (`reach` one way) takes: she stands a moment, gets up to speed, walks, slows to a
 *  stop and stands a moment. */
export const legLength = reach => reach / WALK_SPEED + RAMP_S + 2 * HOLD_S;
/** How far into one leg she is after `u` seconds, in seconds' worth of walking at full speed. Her speed rises
 *  and falls on a smooth curve, so she never starts or stops moving at full speed. */
function legDistance(u, leg, ramp = RAMP_S) {
  const L = Math.max(0, leg - 2 * HOLD_S), w = Math.max(0, Math.min(L, u - HOLD_S));
  ramp = Math.min(ramp, L / 2);
  if (ramp <= 0) return 0;
  const start = x => { const X = Math.max(0, Math.min(1, x / ramp)); return ramp * (X ** 3 - X ** 4 / 2); };
  if (w <= ramp) return start(w);
  if (w < L - ramp) return ramp / 2 + (w - ramp);
  return (L - ramp) - start(L - w);
}
/** Her steps get going slightly ahead of her body so she steps off promptly with short first steps (her stride grows
 *  with her speed) without cycling 2.5x faster than root travel during start/stop ramps. */
const STEP_RAMP_S = 0.15;
const stepDistance = (u, leg) => legDistance(u, leg, Math.min(STEP_RAMP_S, leg / 2));
/** 0…1: how fast she is going along a leg, as a share of walking speed. */
const legSpeed = (u, leg) => {
  const L = leg - 2 * HOLD_S, w = u - HOLD_S;
  return w <= 0 || w >= L ? 0 : smooth(w / RAMP_S) * smooth((L - w) / RAMP_S);
};

/** Walking a leg of `leg` seconds, `u` seconds in: sets out.speed, out.amount and out.accel, and returns how far
 *  she has got (in seconds' worth of walking at full speed). */
function alongLeg(u, leg, out) {
  const e = 0.005;
  out.speed = out.amount = legSpeed(u, leg);
  out.accel = (legSpeed(u + e, leg) - legSpeed(u - e, leg)) / (2 * e);
  return legDistance(u, leg);
}

const PEEK_S = 2.2;                      // a pause at the far end: she looks out past the edge, then glances back

/** How long a stroll that goes `reach` to one side and back takes (longer when she pauses at the edge). */
export function strollLength(reach, peek = false) {
  return reach > 0.02 ? 4 * TURN_S + 2 * legLength(reach) + (peek ? PEEK_S : 0) : 0;
}

/** A short walk: she turns to one side (side = 1 or -1), walks `reach` that way, maybe pauses there (`peek`),
 *  turns round, walks back and faces front again. At `t` seconds in, or null when it is over (or there is no room):
 *    x, yaw     where she is and which way she faces (her body turns smoothly, never snaps)
 *    amount     how much of the walk cycle shows, 0…1;  phase  of the walk cycle, following the distance covered
 *    speed      0…1 of walking speed;  accel  how fast that changes (per second): negative while she slows down
 *    ahead      how far her body still has to turn: her head gets there first
 *    turnDir, turnU, turnSteps, turnFromYaw, turnToYaw, finalFront  for stepping round cleanly on turns
 *    peek       0…1 while she stands at the edge looking out;  glance  0…1 as she looks back at you before turning */
export function stroll(t, reach, side = 1, peek = false) {
  const total = strollLength(reach, peek);
  if (!total || t < 0 || t >= total) return null;
  const leg = legLength(reach), full = legDistance(leg, leg), fullP = stepDistance(leg, leg), P = peek ? PEEK_S : 0;
  const marks = [TURN_S, TURN_S + leg, TURN_S + leg + P, 3 * TURN_S + leg + P, 3 * TURN_S + 2 * leg + P];
  const out = { amount: 0, speed: 0, accel: 0, ahead: 0, peek: 0, glance: 0,
                turnDir: 0, turnU: 0, turnSteps: 0, turnFromYaw: 0, turnToYaw: 0, finalFront: false };
  const along = u => alongLeg(u, leg, out);
  // Each turn advances phase smoothly to land on exact mid-stance (0 mod π) where both boots start under her hips.
  const turnAmt = u => {
    const c = Math.max(0, Math.min(1, (u - 0.02) / 0.94));
    out.amount = c > 0 && c < 1 ? 0.40 * Math.sin(Math.PI * c) : 0;
    return smooth(c);
  };
  const phaseEndOut = Math.PI + Math.PI * STEPS_PER_S * fullP;
  const targetBack = Math.ceil((phaseEndOut + 1.5 * Math.PI) / Math.PI) * Math.PI;
  const backTurnDelta = targetBack - phaseEndOut;
  let x, yaw, walked, step = 0, stepped = 0;           // (stepped: the step distance the phase follows)
  if (t < marks[0]) {                                   // turning to the side
    const u = t / TURN_S;
    yaw = SIDE_ON * smooth(u);
    [x, walked, out.ahead] = [0, 0, (SIDE_ON - yaw) * smooth(u / 0.35)];
    step = Math.PI * turnAmt(u);
    out.turnDir = side; out.turnU = u; out.turnSteps = 2; out.turnFromYaw = 0; out.turnToYaw = side * SIDE_ON;
  } else if (t < marks[1]) {                            // out
    walked = along(t - marks[0]);
    stepped = stepDistance(t - marks[0], leg);
    [x, yaw, step] = [WALK_SPEED * walked, SIDE_ON, Math.PI];
  } else if (t < marks[2]) {                            // at the edge: looking out past it, then back at you
    const u = t - marks[1];
    [x, yaw, walked, step, stepped] = [reach, SIDE_ON, full, Math.PI, fullP];
    out.peek = smooth(u / 0.5) * smooth((P - u) / 0.5);
    out.glance = smooth((u - 0.55 * P) / 0.35) * smooth((P - u) / 0.3);
  } else if (t < marks[3]) {                            // turning round (180°), through facing the viewer
    const u = (t - marks[2]) / (2 * TURN_S);
    yaw = SIDE_ON * (1 - 2 * smooth(u));
    [x, walked, stepped, out.ahead] = [reach, full, fullP, 0.65 * (-SIDE_ON - yaw) * smooth(u / 0.35)];
    step = Math.PI + backTurnDelta * turnAmt(u);
    out.turnDir = -side; out.turnU = u; out.turnSteps = 4;
    out.turnFromYaw = side * SIDE_ON; out.turnToYaw = -side * SIDE_ON;
  } else if (t < marks[4]) {                            // back
    const d = along(t - marks[3]);
    [x, yaw, walked, step] = [reach - WALK_SPEED * d, -SIDE_ON, full + d, Math.PI + backTurnDelta];
    stepped = fullP + stepDistance(t - marks[3], leg);
  } else {                                              // facing front again
    const u = (t - marks[4]) / TURN_S;
    yaw = -SIDE_ON * (1 - smooth(u));
    [x, walked, stepped, out.ahead] = [0, 2 * full, 2 * fullP, -yaw * smooth(u / 0.35)];
    step = Math.PI + backTurnDelta + Math.PI * turnAmt(u);
    out.turnDir = side; out.turnU = u; out.turnSteps = 2;
    out.turnFromYaw = -side * SIDE_ON; out.turnToYaw = 0; out.finalFront = true;
  }
  return { ...out, x: side * x, yaw: side * yaw, ahead: side * out.ahead, phase: Math.PI * STEPS_PER_S * stepped + step };
}

// ── walking across the screen ──
// With the overlay telling her how much screen there is on each side, a stroll is a trip: she walks somewhere
// else on the screen and stays there (the overlay's window travels with her steps). Without it (or with no room),
// she strolls inside her box and back.

/** The shortest trip, and her distance from the screen's edge at which she counts as there (units). */
export const TRIP = { min: 0.35, max: 1.4 };     // units: about 600 px at most, a few seconds of walking

/** How long a trip with a leg of `leg` seconds takes: turn, walk, maybe look out over the edge, face you again. */
export function tripLength(leg, peek = false) {
  return leg > 0 ? 2 * TURN_S + leg + (peek ? PEEK_S : 0) : 0;
}

/** Where a trip goes, from how far she can go each way ({ left, right }, units) and two random numbers 0…1:
 *  { side, leg (seconds), peek }, or null when there is no room either way. The side with more room is the
 *  likelier one, so she drifts back toward the middle; about one trip in three goes all the way to the edge, and
 *  there she pauses and looks out past it. */
export function planTrip(room, r1, r2) {
  const sides = [[-1, Math.max(0, room?.left || 0)], [1, Math.max(0, room?.right || 0)]].filter(([, r]) => r >= TRIP.min);
  // (a far edge is out of reach for one walk: she goes part of the way, and the edge itself only when it is near)
  if (!sides.length) return null;
  const total = sides.reduce((sum, [, r]) => sum + r, 0);
  const [side, r] = sides.length === 2 && r1 * total >= sides[0][1] ? sides[1] : sides[0];
  const toEdge = r2 < 0.35 && r <= TRIP.max;
  const reach = Math.min(r, TRIP.max);
  const dist = toEdge ? r : TRIP.min + (reach - TRIP.min) * 0.9 * Math.max(0, r2 - 0.35) / 0.65;
  return { side, leg: legLength(dist), peek: toEdge };
}

/** A trip `t` seconds in: she turns toward `side`, walks a leg of `leg` seconds, maybe pauses looking out past the
 *  edge (`peek`, glancing back at you at the end), and turns to face you again where she is. The same fields as
 *  stroll(), with x how far she has gone (signed); null once it is over. */
export function trip(t, leg, side = 1, peek = false) {
  const total = tripLength(leg, peek);
  if (!total || t < 0 || t >= total) return null;
  const full = legDistance(leg, leg), fullP = stepDistance(leg, leg), P = peek ? PEEK_S : 0;
  const marks = [TURN_S, TURN_S + leg, TURN_S + leg + P];
  const out = { amount: 0, speed: 0, accel: 0, ahead: 0, peek: 0, glance: 0,
                turnDir: 0, turnU: 0, turnSteps: 0, turnFromYaw: 0, turnToYaw: 0, finalFront: false };
  let yaw, walked, step = 0, stepped = 0;             // (stepped: the step distance the phase follows)
  const turnAmt = u => {
    const c = Math.max(0, Math.min(1, (u - 0.02) / 0.94));
    out.amount = c > 0 && c < 1 ? 0.40 * Math.sin(Math.PI * c) : 0;
    return smooth(c);
  };
  if (t < marks[0]) {                                   // turning to the side
    const u = t / TURN_S;
    yaw = SIDE_ON * smooth(u);
    [walked, out.ahead] = [0, (SIDE_ON - yaw) * smooth(u / 0.35)];
    step = Math.PI * turnAmt(u);
    out.turnDir = side; out.turnU = u; out.turnSteps = 2; out.turnFromYaw = 0; out.turnToYaw = side * SIDE_ON;
  } else if (t < marks[1]) {                            // walking
    step = Math.PI;
    [walked, yaw, stepped] = [alongLeg(t - marks[0], leg, out), SIDE_ON, stepDistance(t - marks[0], leg)];
  } else if (t < marks[2]) {                            // at the edge: looking out past it, then back at you
    const u = t - marks[1];
    [walked, yaw, step, stepped] = [full, SIDE_ON, Math.PI, fullP];
    out.peek = smooth(u / 0.5) * smooth((P - u) / 0.5);
    out.glance = smooth((u - 0.55 * P) / 0.35) * smooth((P - u) / 0.3);
  } else {                                              // facing you again
    const u = (t - marks[2]) / TURN_S;
    yaw = SIDE_ON * (1 - smooth(u));
    [walked, stepped, out.ahead] = [full, fullP, -yaw * smooth(u / 0.35)];
    step = Math.PI + Math.PI * turnAmt(u);
    out.turnDir = -side; out.turnU = u; out.turnSteps = 2;
    out.turnFromYaw = side * SIDE_ON; out.turnToYaw = 0; out.finalFront = true;
  }
  return { ...out, x: side * WALK_SPEED * walked, yaw: side * yaw, ahead: side * out.ahead,
    phase: Math.PI * STEPS_PER_S * stepped + step };
}

/** Something happened `u` seconds into a trip with a leg of `leg` seconds: the shorter leg that has her slow down
 *  from right where she is, with no jump in where she is or how fast she goes (unchanged once she is already
 *  slowing down or has arrived). */
export function cutLeg(leg, u) {
  const w = u - TURN_S - HOLD_S, L = leg - 2 * HOLD_S;        // (how far into the walking itself, and its length)
  if (w >= L - RAMP_S) return leg;
  return Math.max(2 * RAMP_S, w + RAMP_S) + 2 * HOLD_S;
}

// ── springs and wandering eyes ──

/** One step of a damped spring pulling `x` (moving at `v`) toward `target`: [x, v]. `freq` is how quickly it
 *  swings (Hz) and `zeta` how damped it is: below 1 it overshoots a little and settles (follow-through, the lean
 *  as she stops), 1 gets there as fast as it can without overshooting. */
export function springStep(x, v, target, dt, freq = 2, zeta = 0.5, out = [0, 0]) {
  const w = 2 * Math.PI * freq, n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
  for (let i = 0; i < n; i++) {                         // small steps: stable whatever the frame rate
    // implicit in the spring: unconditionally stable, and with zeta 1 it never overshoots
    const vNext = (v - h * w * w * (x - target)) / (1 + 2 * zeta * w * h + h * h * w * w);
    x += h * vNext;
    v = vNext;
  }
  out[0] = x; out[1] = v;
  return out;
}

export function spring(x, v, target, dt, freq = 2, zeta = 0.5) {
  return springStep(x, v, target, dt, freq, zeta, [0, 0]);
}

const _aimPair = [0, 0];
/** Persistent 3-stage procedural aim state (`head` leads `neck`, `neck` leads `torso`). */
export function createAimChain() {
  return {
    head: [0, 0], headV: [0, 0],
    neck: [0, 0], neckV: [0, 0],
    torso: [0, 0], torsoV: [0, 0],
  };
}

/** Step the coupled procedural aim chain one frame (zero allocations):
 *  - `head` (`headHz`, `zeta = 0.62`): arrives after the eyes with subtle organic overshoot & settle
 *  - `neck` (`0.86 * headHz`, `zeta = 0.74`): bridges skull and upper ribcage smoothly
 *  - `torso` (`0.62 * headHz`, `zeta = 0.88`): upperChest/chest/spine trail ~100 ms behind without wobble. */
export function aimChainStep(chain, lookX, lookY, dt, headHz = 1.15) {
  const d = Math.max(0, +dt || 0);
  const hz = Math.max(0.25, +headHz || 1.15);
  for (let i = 0; i < 2; i++) {
    const goal = i === 0 ? (+lookX || 0) : (+lookY || 0);
    springStep(chain.head[i], chain.headV[i], goal, d, hz, 0.62, _aimPair);
    chain.head[i] = _aimPair[0]; chain.headV[i] = _aimPair[1];
    springStep(chain.neck[i], chain.neckV[i], goal, d, hz * 0.86, 0.74, _aimPair);
    chain.neck[i] = _aimPair[0]; chain.neckV[i] = _aimPair[1];
    springStep(chain.torso[i], chain.torsoV[i], goal, d, hz * 0.62, 0.88, _aimPair);
    chain.torso[i] = _aimPair[0]; chain.torsoV[i] = _aimPair[1];
  }
  return chain;
}

const _cfPair = [0, 0];
/** Critically-damped C1-continuous clip crossfade weight stepper (`state = { w, v }`): zero velocity kink at
 *  onset, mid-transition reversal, or completion (unlike exponential ease() which jumps in slope at frame 1),
 *  and zero overshoot outside [0, 1]. */
export function crossfadeStep(state, target, dt, riseS = 0.35, fallS = 0.25) {
  const goal = Math.max(0, Math.min(1, +target || 0));
  const cur = state.w ?? 0;
  const dur = Math.max(0.04, goal >= cur ? (+riseS || 0.35) : (+fallS || 0.25));
  springStep(cur, state.v ?? 0, goal, Math.max(0, +dt || 0), 0.78 / dur, 1.0, _cfPair);
  let w = _cfPair[0], v = _cfPair[1];
  if (w <= 1e-4 && goal === 0) { w = 0; v = 0; }
  else if (w >= 1 - 1e-4 && goal === 1) { w = 1; v = 0; }
  state.w = Math.max(0, Math.min(1, w));
  state.v = v;
  return state.w;
}

// ── follow-through: her arms carry on a moment after they are told to stop ──
// Every joint used to follow what it is told through the same short smoothing, so a whole arm started and stopped
// as one piece. Real limbs have weight: the upper arm lags a little, the forearm more, the hand most, and each
// carries on past where it stops and settles back (overlapping action, follow-through). These joints follow on a
// spring instead: [how quickly it swings (Hz), damping (below 1 it overshoots a little)].
export const LOOSE = {
  leftShoulder: [4.2, 0.88], rightShoulder: [4.2, 0.88],
  leftUpperArm: [4.5, 0.88], rightUpperArm: [4.5, 0.88],         // (looser, a waving arm hung out sideways on the way down)
  leftLowerArm: [3.5, 0.72], rightLowerArm: [3.5, 0.72],         // proximal-to-distal cascade: forearm trails upper arm
  leftHand: [3.0, 0.56], rightHand: [3.0, 0.56],                 // wrist trails forearm with soft settle
};

// quaternions as [x, y, z, w] (as three.js' toArray), so this needs no 3D library
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
                        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qInv = q => [-q[0], -q[1], -q[2], q[3]];
/** The rotation `q` as a vector: its axis times its angle (the short way round). */
function qLog(q) {
  const s = q[3] < 0 ? -1 : 1, v = [s * q[0], s * q[1], s * q[2]], n = Math.hypot(...v);
  if (n < 1e-9) return [0, 0, 0];
  const angle = 2 * Math.atan2(n, s * q[3]);
  return v.map(c => c / n * angle);
}
function qExp(r) {
  const angle = Math.hypot(...r);
  if (angle < 1e-9) return [0, 0, 0, 1];
  const k = Math.sin(angle / 2) / angle;
  return [r[0] * k, r[1] * k, r[2] * k, Math.cos(angle / 2)];
}
function qSlerp(a, b, u) {
  return qMul(qExp(qLog(qMul(b, qInv(a))).map(c => c * u)), a);
}

/** Where joint `name` is this frame, as a quaternion, when it is told to be at `target`. `memory` (a Map the rig
 *  keeps) holds where each joint was and how fast it turned. Loose joints (LOOSE) follow on a spring when `dt` is
 *  given; the rest close `follow` of the gap each frame (1: at once, and a loose joint then stops dead too).
 *  Optional `maxSpeed` (rad/s) smoothly caps angular velocity so an abrupt switch or IK handoff can never pop. */
export function followJoint(memory, name, target, dt, follow = 1, maxSpeed = Infinity) {
  const was = memory.get(name);
  let q = target, v = [0, 0, 0];
  if (was && follow < 1) {
    const loose = dt > 0 && LOOSE[name];
    if (loose) {
      // how far she is from where she is told, as a rotation, springs back to nothing; its speed carries on
      const off = qLog(qMul(was.q, qInv(target)));
      v = was.v ? [...was.v] : [0, 0, 0];
      for (let i = 0; i < 3; i++) [off[i], v[i]] = spring(off[i], v[i], 0, dt, loose[0], loose[1]);
      q = qMul(qExp(off), target);
    } else {
      q = qSlerp(was.q, target, follow);
    }
    if (dt > 0 && Number.isFinite(maxSpeed) && maxSpeed > 0) {
      const cap = maxSpeed * dt;
      const step = qLog(qMul(q, qInv(was.q)));
      const ang = Math.hypot(step[0], step[1], step[2]);
      if (ang > cap) {
        const s = cap / ang;
        q = qSlerp(was.q, q, s);
        for (let i = 0; i < 3; i++) v[i] *= s;
      }
    }
  }
  // keep it a unit quaternion: blends of slightly-off inputs drift, and three.js turns a short one into a shrunk bone
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  if (n > 1e-9 && Math.abs(n - 1) > 1e-6) q = q.map(c => c / n);
  memory.set(name, { q, v });
  return q;
}

// places on the screen her eyes wander to when nobody is moving the mouse: the corners, the edges, something just
// below the middle, and now and then you (0, 0). In the same -1…1 as the mouse.
const GAZE = [[0, 0], [0.85, 0.65], [-0.85, 0.65], [0.85, -0.55], [-0.85, -0.55], [0.45, 0.8], [-0.45, 0.8],
              [0.3, -0.15], [-0.35, -0.1], [0, 0.5], [0.7, 0.1], [-0.7, 0.1]];
const hash = n => { const v = Math.sin(n * 91.345 + 47.853) * 43758.5453; return v - Math.floor(v); };

/** Where her eyes wander at time t, [x, y]: one place held for a few seconds (not always as long), then another. */
export function gazeWander(t, out = [0, 0]) {
  const k = Math.floor(t / 2.8 + 0.5 * Math.sin(t * 0.23));
  const [x, y] = GAZE[Math.floor(hash(k) * GAZE.length) % GAZE.length];
  out[0] = x + 0.08 * (hash(k + 0.3) * 2 - 1);
  out[1] = y + 0.06 * (hash(k + 0.7) * 2 - 1);
  return out;
}

// ── sitting down ──

/** Her legs, measured on her model: hip height, thigh and shin length (model units). */
export const LEG = { hip: 0.512, thigh: 0.207, shin: 0.234 };
// thighs well up and shins slanting forward, feet in front of her: that brings her bottom down onto the floor
// (with her shins upright she hovered in a squat)
const SIT_THIGH = -2.4, SIT_KNEE = 2.0;
const SIT_FOOT = -(SIT_THIGH + SIT_KNEE);       // her shins slant forward: her feet turn so the soles are on the floor
const SIT = {                                    // on the floor, knees up, hands resting beside/on her knees
  hips: [0, 0, 0], spine: [0.20, 0.015, 0], chest: [0.07, -0.015, 0.015], neck: [-0.04, 0, -0.01], head: [-0.11, 0, -0.02],
  leftUpperLeg: [SIT_THIGH, 0.015, -0.105], rightUpperLeg: [SIT_THIGH, -0.025, 0.095], leftLowerLeg: [SIT_KNEE, 0, 0], rightLowerLeg: [SIT_KNEE, 0, 0],
  // Fitted on aria_new.vrm to match Sitting_Idle_Loop's hands-on-knees resting pose: fading the clip in/out
  // when sitting down or standing up no longer drags her forearms through her thighs.
  leftUpperArm: [-0.18, -0.10, -1.14, 0.52], leftLowerArm: [0, -1.05, 0, 0.15], leftHand: [0.18, 0.08, -0.15, 0],
  rightUpperArm: [-0.18, 0.10, 1.14, 0.52], rightLowerArm: [0, 1.05, 0, 0.15], rightHand: [0.18, -0.08, 0.15, 0],
  leftFoot: [SIT_FOOT, 0, 0.02], rightFoot: [SIT_FOOT, 0, -0.03],
};
/** Her hands sitting on the floor: softly curled and draped over her kneecaps, slightly asymmetric left vs right. */
export const SIT_HANDS = { left: HANDS.kneeRest, right: HANDS.kneeRestRight };
// The dress model cannot hug its knees without folding a full ruffled skirt under it, and Lala doesn't want her
// kneeling. She sits on the floor with her legs stretched out in front, knees a little bent, ankles near each
// other, hands in her lap: the skirt lies over her legs. The old model keeps the knees-to-chest pose. Chosen by the
// outfit (many skirt/coat springs), not by the file name.
const DRESS_THIGH = -1.62, DRESS_KNEE = 0.28;     // thighs flat on the floor (her hips only just above her ankles)
const DRESS_FOOT = 0.25;                         // soles facing forward, toes relaxed a little
const SIT_DRESS_LIFT = 0;
const SIT_DRESS = {
  hips: [0, 0, 0], spine: [0.05, 0.015, 0.01], chest: [0.03, -0.015, -0.01], neck: [-0.02, 0, 0.015], head: [-0.04, 0, 0.025],
  leftUpperLeg: [DRESS_THIGH, 0.02, -0.035], rightUpperLeg: [DRESS_THIGH + 0.03, -0.03, 0.045],
  leftLowerLeg: [DRESS_KNEE, 0, 0], rightLowerLeg: [DRESS_KNEE + 0.06, 0, 0],
  leftUpperArm: [-0.30, -0.10, -0.60, 0.22], leftLowerArm: [0, -0.82, 0, 0], leftHand: [-0.06, 0.04, -0.14, 0],
  rightUpperArm: [-0.32, 0.10, 0.62, 0.22], rightLowerArm: [0, 0.85, 0, 0], rightHand: [0.06, -0.04, 0.14, 0],
  leftFoot: [DRESS_FOOT + 0.03, 0, 0.06], rightFoot: [DRESS_FOOT - 0.03, 0, -0.05],
};
/** Her hands resting softly on her thighs in the dress sit (gentle progressive curl, slightly asymmetric). */
export const SIT_DRESS_HANDS = { left: HANDS.kneeRest, right: HANDS.kneeRestRight };

/** In a full dress she doesn't sit on the floor (Lala: edges only): a floor sit becomes sitting on a window's edge
 *  when there is one to sit on, otherwise nothing (she stays standing). */
export function floorSitInDress(canPerch) {
  return canPerch ? { perch: true } : {};
}

/** The dress sit is for a full skirt: the model has many skirt/coat spring chains (the old short skirt has few). */
export function dressSitFor(skirtChains) {
  return skirtChains >= 20;
}
const SIT_DOWN_S = 2.3, STAND_UP_S = 2.0, TURN_SIT_S = 0.55;   // seconds; the turn comes first (and last)

/** `base` (a pose, standing by default) folded `w` (0…1) of the way into sitting. */
export function sitPose(w, base = poseFor('idle'), dress = false) {
  const target = dress ? SIT_DRESS : SIT;
  const bones = {};
  for (const name of BONES) {
    const from = base.bones[name], to = target[name] ? four(target[name]) : from;
    bones[name] = from.map((a, i) => a + (to[i] - a) * w);
  }
  return { bones, expressions: { ...base.expressions } };
}

/** Where her ankle is from her hip, [down, forward], with her legs folded `w` of the way. */
function ankleFrom(w, sitThigh = SIT_THIGH, sitKnee = SIT_KNEE) {
  const thigh = sitThigh * w, shin = thigh + sitKnee * w;
  return [LEG.thigh * Math.cos(thigh) + LEG.shin * Math.cos(shin), -LEG.thigh * Math.sin(thigh) - LEG.shin * Math.sin(shin)];
}

/** Sitting down `t` seconds after she began, standing up again from `standAt` (or null while she stays down):
 *  { w (how far folded, 0…1), turn (0…1 of the way to side-on), lift and back (how far her body drops and moves
 *  back), lean (forward, to get up) },
 *  or null once she is standing again. Her body drops and moves back exactly as far as her folding legs need,
 *  so her feet stay planted. `fold` forces w (for checking). */
export function sitting(t, standAt, fold, dress = false) {
  // She turns side-on first and only then folds her legs; getting up, she unfolds and then turns back to you.
  // (Folding her knees up facing the viewer, her skirt rides up.)
  const down = u => smooth((u - TURN_SIT_S) / (SIT_DOWN_S - TURN_SIT_S)), turned = u => smooth(u / (TURN_SIT_S * 0.85));
  let w, lean = 0, turn, stepAmount = 0, stepPhase = 0;
  if (standAt != null && t >= standAt) {
    const unfold = STAND_UP_S - TURN_SIT_S, u = t - standAt;
    if (u >= STAND_UP_S) return null;
    const from = down(Math.min(standAt, SIT_DOWN_S));            // from however far down she got
    // anticipation: lean forward over her feet slightly before pushing up; follow-through: small upright settle
    const riseU = Math.max(0, Math.min(1, (u - 0.10) / Math.max(0.2, unfold - 0.10)));
    w = from * (1 - smooth(riseU));
    const push = Math.sin(Math.PI * Math.min(1, u / (unfold * 0.92)));
    const settle = smooth((u - unfold * 0.85) / 0.22) * (1 - smooth((u - unfold * 1.08) / 0.30));
    lean = from * (0.40 * push - 0.035 * settle);
    const turnU = Math.max(0, Math.min(1, (u - unfold - 0.05) / (TURN_SIT_S * 0.85)));
    const turnFrom = turned(Math.min(standAt, SIT_DOWN_S));
    turn = turnFrom * (1 - smooth(turnU));
    if (turnFrom > 0.1 && turnU > 0 && turnU < 1) {
      stepAmount = 0.42 * turnFrom * Math.sin(Math.PI * turnU);
      stepPhase = Math.PI * (1 + smooth(turnU));
    }
  } else {
    [w, turn] = [down(t), turned(t)];
    // anticipation lean as she prepares to lower, plus a soft settle exhale right after her hips touch down
    const lowerU = Math.min(1, Math.max(0, (t - (TURN_SIT_S - 0.12)) / (SIT_DOWN_S - TURN_SIT_S + 0.12)));
    const touchSettle = smooth((t - (SIT_DOWN_S - 0.15)) / 0.25) * (1 - smooth((t - SIT_DOWN_S - 0.15) / 0.45));
    lean = 0.23 * Math.sin(Math.PI * lowerU) + 0.045 * touchSettle;
    const turnU = Math.max(0, Math.min(1, t / (TURN_SIT_S * 0.85)));
    if (turnU > 0 && turnU < 1) {
      stepAmount = 0.42 * Math.sin(Math.PI * turnU);
      stepPhase = Math.PI * smooth(turnU);
    }
  }
  if (fold != null) [w, stepAmount] = [fold, 0];
  const thigh = dress ? DRESS_THIGH : SIT_THIGH, knee = dress ? DRESS_KNEE : SIT_KNEE;
  const [drop, forward] = ankleFrom(w, thigh, knee), [drop0, forward0] = ankleFrom(0, thigh, knee);
  return { w, lean, turn, stepAmount, stepPhase, lift: drop - drop0 + (dress ? SIT_DRESS_LIFT * w : 0), back: -(forward - forward0) };
}

// ── sitting on top of a window ──

/** How high the underside of her thighs is when she sits on an edge (units above her feet when standing): the
 *  window's top edge goes there. */
export const LEDGE_Y = 0.47;
/** How far above that edge she reaches, sitting there (her head and its ribbons; measured on her model): the
 *  room a window needs above it for her to sit on it. */
export const PERCH_HEADROOM = 0.48;
const LEDGE = {                                  // on the edge facing you: thighs out over it, legs hanging down
  spine: [0.078, 0.012, 0.01], chest: [0.030, -0.012, -0.008], neck: [-0.030, 0, 0.01], head: [-0.062, 0, 0.018],
  // Subtle natural asymmetry in thigh splay and shin hang so even paused legs never look mirror-stamped
  leftUpperLeg: [-1.50, 0.02, -0.078], rightUpperLeg: [-1.48, -0.018, 0.064], leftLowerLeg: [1.41, 0, 0], rightLowerLeg: [1.37, 0, 0],
  // Primary rest ("brace"): relaxed shoulders settled down so her palms reach LEDGE_Y cleanly
  // with soft slightly-bent elbows and fingers curling over the front edge
  leftShoulder: [0, 0, -0.056], rightShoulder: [0, 0, 0.060],
  leftUpperArm: [0.14, 0, -1.18, 0.45], leftLowerArm: [0, -0.38, 0, 0.95], leftHand: [-0.08, 0.06, 0.36, 0],
  rightUpperArm: [0.13, 0, 1.18, 0.45], rightLowerArm: [0, 0.40, 0, 0.95], rightHand: [-0.08, -0.06, -0.36, 0],
  leftFoot: [0.30, 0, 0.05], rightFoot: [0.37, 0, -0.05],     // feet hanging loose, toes down, not quite alike
};
// Alternate perched rest ("knees"): relaxed hands resting loosely on her mid-to-front thighs behind her knees
const LEDGE_KNEES = {
  // hands on her knees: she leans forward from the hips (her arms are short: upright, her palms hovered over the
  // kneecaps); neck and head tip back so her face stays toward you
  spine: [0.140, 0.010, 0.008], chest: [0.080, -0.010, -0.008], neck: [-0.060, 0, 0.010], head: [-0.110, 0, 0.018],
  leftShoulder: [0, 0, -0.032], rightShoulder: [0, 0, 0.036],
  leftUpperArm: [-0.16, 0, -1.24, 0.48], leftLowerArm: [0, -0.96, 0, 0.50], leftHand: [0.10, 0.06, -0.08, 0],
  rightUpperArm: [-0.18, 0, 1.24, 0.48], rightLowerArm: [0, 0.98, 0, 0.50], rightHand: [0.10, -0.06, 0.08, 0],
};
/** Her hands sitting on an edge: softly curled over the window edge (default brace rest, asymmetric left/right). */
export const LEDGE_HANDS = { left: HANDS.ledge, right: HANDS.ledgeRight };
/** Alternate perched hands: softly curled over her knees (asymmetric left/right). */
export const LEDGE_KNEE_HANDS = { left: HANDS.kneeRest, right: HANDS.kneeRestRight };
/** Duration of a smooth perched rest shift between bracing on the ledge and resting near her knees (seconds). */
export const PERCH_SHIFT_S = 1.6;
/** How far she turns from facing you while she sits on an edge (radians; her head and eyes turn back to you).
 *  Square on, her skirt flips up at the front with her thighs level; a little turned, her near thigh hides it. */
export const PERCH_YAW = 0.45;
const CROUCH = {                                 // knees bent to jump or to land (feet under her hips)
  spine: [0.3, 0, 0], head: [-0.15, 0, 0],
  leftUpperLeg: [-0.5, 0, 0], rightUpperLeg: [-0.5, 0, 0], leftLowerLeg: [1.0, 0, 0], rightLowerLeg: [1.0, 0, 0],
  leftUpperArm: [0.36, 0, -1.06, 0.16], rightUpperArm: [0.30, 0, 1.09, 0.20],     // arms out & back asymmetrically for balance
  leftLowerArm: [0, -0.58, 0], rightLowerArm: [0, 0.50, 0],
  leftFoot: [-0.5, 0, 0], rightFoot: [-0.5, 0, 0],                     // soles flat on the ground under slanting shins
};
// Mid-flight jump balance (only active while airborne, air > 0; strictly 0 when landed so LEDGE/LEDGE_KNEES stay untouched):
// elbows softly bent out & forward below shoulder height so forearms clear folding/unfolding thighs cleanly.
const JUMP_AIR = {
  leftShoulder: [0, 0, 0.06], rightShoulder: [0, 0, -0.05],
  leftUpperArm: [-0.26, 0, -0.88, -0.18], rightUpperArm: [-0.20, 0, 0.94, -0.14],
  leftLowerArm: [0, -0.96, 0, -0.18], rightLowerArm: [0, 0.84, 0, -0.15],
  leftHand: [-0.08, 0.06, -0.12], rightHand: [-0.06, -0.06, 0.12],
};
const CROUCH_DROP = (LEG.thigh + LEG.shin) * (1 - Math.cos(0.5));      // how far her body drops in that crouch

// Staggered part order for shifting perched arms: shoulder -> upper arm -> elbow -> wrist -> fingers
const PERCH_PART_TIMING = {
  Shoulder: [0.00, 0.52], UpperArm: [0.08, 0.56], LowerArm: [0.18, 0.56], Hand: [0.28, 0.54], fingers: [0.40, 0.60],
};
function perchParts(u, from, to) {
  const out = {};
  for (const [part, [start, span]] of Object.entries(PERCH_PART_TIMING)) {
    const p = smooth((u - start) / span);
    out[part] = from + (to - from) * p;
  }
  return out;
}

/** Which perched rest pose she is in at `perchedFor` seconds on an edge: alternates between 0 (bracing on the
 *  ledge beside her hips) and 1 (hands resting loosely near her knees), with non-repeating bout lengths and a
 *  smooth staggered transition (shoulder -> upper arm -> elbow -> wrist -> fingers, one side leading by 0.18 s).
 *  On a window corner (`corner` nonzero), she spends more time braced while her legs swing, still shifting now
 *  and then. */
export function perchRest(perchedFor, { corner = 0 } = {}) {
  const zero = { Shoulder: 0, UpperArm: 0, LowerArm: 0, Hand: 0, fingers: 0 };
  if (!(perchedFor > 0)) return { pose: 'brace', value: 0, spine: 0, shifting: false, left: { ...zero }, right: { ...zero } };
  let elapsed = perchedFor;
  for (let bout = 0; bout < 200; bout++) {
    const from = bout % 2;
    const to = 1 - from;
    const hold = corner
      ? (from === 0 ? 20 + 6 * hash(bout * 3.1 + 1.2) : 10 + 4 * hash(bout * 3.1 + 4.7))
      : (from === 0 ? 15 + 7 * hash(bout * 3.1 + 1.2) : 13 + 6 * hash(bout * 3.1 + 4.7));
    if (elapsed < hold) {
      const flat = { Shoulder: from, UpperArm: from, LowerArm: from, Hand: from, fingers: from };
      return { pose: from === 0 ? 'brace' : 'knees', value: from, spine: from, shifting: false, left: { ...flat }, right: { ...flat } };
    }
    elapsed -= hold;
    const lag = 0.18, total = PERCH_SHIFT_S + lag;
    if (elapsed < total) {
      const rightLeads = bout % 2 === 0;
      const uL = Math.max(0, Math.min(1, (elapsed - (rightLeads ? lag : 0)) / PERCH_SHIFT_S));
      const uR = Math.max(0, Math.min(1, (elapsed - (rightLeads ? 0 : lag)) / PERCH_SHIFT_S));
      const uMid = Math.max(0, Math.min(1, elapsed / total));
      const spine = from + (to - from) * smooth(uMid / 0.72);
      const value = from + (to - from) * smooth(uMid);
      return {
        pose: value < 0.5 ? 'brace' : 'knees', value, spine, shifting: true,
        left: perchParts(uL, from, to), right: perchParts(uR, from, to),
      };
    }
    elapsed -= total;
  }
  return { pose: 'brace', value: 0, spine: 0, shifting: false, left: { ...zero }, right: { ...zero } };
}

/** Her perched hand shapes for `rest` (from `perchRest`), blending smoothly between curled-over-the-ledge fingers
 *  and relaxed knee-rest fingers per side. Writes into `out` when given (zero per-frame allocations). */
export function perchHands(rest = null, out = null) {
  const dst = out || { left: { curl: new Array(4), joints: new Array(12), spread: 0, thumb: 1 },
                       right: { curl: new Array(4), joints: new Array(12), spread: 0, thumb: 1 } };
  for (const side of ['left', 'right']) {
    const w = typeof rest === 'number' ? rest : (rest?.[side]?.fingers ?? 0);
    mixHand(LEDGE_HANDS[side], LEDGE_KNEE_HANDS[side], Math.max(0, Math.min(1, w)), dst[side]);
  }
  return dst;
}

/** Per-side weight (0…1) for the perched hand IK given `ledgeW`, an active gesture `act`, and optional speaking
 *  `phrase` (from `phraseGesture`): any arm claimed by a gesture or speaking phrase yields early on that side only
 *  so the hand lifts cleanly without fighting the ledge IK, while the other hand stays anchored. */
export function perchArmWeights(ledgeW, act = null, phrase = null) {
  const base = Math.max(0, Math.min(1, ledgeW || 0));
  const out = { left: base, right: base };
  if (base <= 0) return out;
  for (const side of ['left', 'right']) {
    let busy = 0;
    if (act) {
      const usesBone = !!(act.bones?.[`${side}UpperArm`] || act.bones?.[`${side}LowerArm`] || act.bones?.[`${side}Hand`]);
      const usesIk = !!(act.ik && (act.ik.hand === side || act.ik.sleeve === side));
      if (usesBone) {
        const ws = [`${side}UpperArm`, `${side}LowerArm`, `${side}Hand`].filter(k => k in act.bones);
        const hasWeights = act.weights && ws.some(k => k in act.weights);
        busy = hasWeights ? Math.max(...ws.map(k => act.weights[k] ?? act.weight ?? 0)) : (act.weight || 0);
      }
      if (usesIk) busy = Math.max(busy, act.ik.weight || 0);
      // Release the ledge hand ahead of the arm lift so IK never drags the wrist across her thigh/chest
      if (busy > 0) busy = smooth(Math.min(1, busy) / 0.35);
    }
    if (phrase?.bones) {
      const la = phrase.bones[`${side}LowerArm`], ua = phrase.bones[`${side}UpperArm`];
      const mag = Math.max(la ? Math.abs(la[1] || 0) : 0, ua ? Math.abs(ua[0] || 0) * 3 : 0);
      // Only release the active gesturing arm (not the tiny 0.25 counter-bend on the supporting arm)
      if (mag > 0.30) busy = Math.max(busy, smooth((mag - 0.30) / 0.28));
    }
    out[side] = base * (1 - Math.max(0, Math.min(1, busy)));
  }
  return out;
}

/** How calm her dangling legs should be for `rest` (number 0…1 or result of `perchRest`): 0 while braced on the
 *  ledge, ramping smoothly to 1 in the first 35% of shifting toward her knees so her legs settle before her hands
 *  land on her thighs, staying 1 throughout the knee rest, and only releasing in the final 35% once her hands have
 *  lifted back toward the ledge. */
export function perchSwingCalm(rest) {
  if (!rest) return 0;
  const v = typeof rest === 'number' ? rest : (rest.value ?? 0);
  return smooth(Math.max(0, Math.min(1, v)) / 0.35);
}

/** Subtle organic breathing, asymmetric weight shifts and tiny ankle micro-life while seated on the floor or
 *  perched on a window edge. Keeps planted floor legs still and never tilts her head permanently down. */
export function seatedIdle(t, { perched = false, dress = false } = {}) {
  const wave = (period, late = 0) => Math.sin(2 * Math.PI * (t - late) / period);
  const shift = late => 0.60 * weightShift((t - late) * 0.72 + 1.3) + 0.24 * wave(8.9, late) + 0.14 * wave(13.7, late + 2.1);
  const s0 = shift(0), s1 = shift(0.18), s2 = shift(0.38), s3 = shift(0.58);
  const breath = late => breathAt(t, late);
  const drift = 0.025 * wave(10.7) + 0.012 * wave(5.3, 1.4) + 0.009 * wave(16.9, 2.7);
  const scale = perched ? 1.0 : dress ? 0.92 : 0.88;
  const out = {
    hips: [0, 0.010 * scale * s0, 0.014 * scale * s0],
    spine: [0.014 * scale * breath(0.28), -0.016 * scale * s0, -0.038 * scale * s0],
    chest: [0.028 * scale * breath(0.04), -0.022 * scale * s1, -0.032 * scale * s1],
    neck: [-0.008 * scale * breath(0.45), 0.35 * drift, 0.018 * scale * s2],
    head: [0.010 * scale * breath(0.65), 0.65 * drift, 0.028 * scale * s3],
    leftShoulder: [0, 0, -0.026 * scale * breath(0.16) - 0.022 * scale * s1 + 0.007 * scale],
    rightShoulder: [0, 0, 0.026 * scale * breath(0.16) - 0.022 * scale * s1 + 0.005 * scale],
  };
  if (perched) {
    // Whisper of relaxed ankle drift even when her leg swing is paused (tiny, asymmetric, never moves knees)
    out.leftFoot = [0.018 * wave(9.3, 0.4), 0, 0.010 * wave(12.7, 1.1)];
    out.rightFoot = [0.016 * wave(11.1, 2.8), 0, -0.010 * wave(14.3, 0.6)];
  }
  return out;
}

/** `base` with `ledge` (0…1) of sitting on an edge and `crouch` (0…1) of a crouch blended in: a pose and the lift
 *  (negative: lower) that keeps her feet on the ground while crouching. Optional `rest` (number 0…1 or result of
 *  `perchRest`) blends between bracing beside her hips (0) and resting loosely near her knees (1) in staggered
 *  shoulder -> upper arm -> elbow -> wrist order. */
export function perchPose(ledge, crouch, base = poseFor('idle'), rest = null, air = 0) {
  const bones = {};
  const restW = name => {
    if (!rest) return 0;
    if (typeof rest === 'number') return Math.max(0, Math.min(1, rest));
    const side = name.startsWith('left') ? 'left' : name.startsWith('right') ? 'right' : null;
    if (side) {
      const part = name.slice(side.length);
      if (part in (rest[side] || {})) return rest[side][part];
    }
    return rest.spine ?? rest.value ?? 0;
  };
  const airW = Math.max(0, Math.min(1, air || 0));
  for (const name of BONES) {
    let b = base.bones[name];
    if (LEDGE[name]) {
      let target = four(LEDGE[name]);
      if (LEDGE_KNEES[name]) {
        const kw = restW(name);
        if (kw > 0) {
          const alt = four(LEDGE_KNEES[name]);
          target = target.map((v, i) => v + (alt[i] - v) * kw);
        }
      }
      b = b.map((a, i) => a + (target[i] - a) * ledge);
    }
    if (CROUCH[name]) b = b.map((a, i) => a + (four(CROUCH[name])[i] - a) * crouch);
    if (airW > 0 && JUMP_AIR[name]) b = b.map((a, i) => a + (four(JUMP_AIR[name])[i] - a) * airW);
    bones[name] = b;
  }
  return { bones, expressions: { ...base.expressions }, lift: -CROUCH_DROP * crouch };
}

/** How often she sits right on a window's top corner when the stretch she goes to ends at one (0…1). */
export const CORNER_CHANCE = 0.6;
/** Her legs swinging while she sits on a window's top corner: a slow, lazy, weighty pendulum swing with dreamy
 *  lulls where her legs hang calm, and subtle phase drift so the two legs never lock into a mechanical metronome.
 *  The thigh leads softly on the forward swing, the shin trails the thigh, and the foot trails the shin. */
function cornerSwing(t, scale = 1) {
  const lull = smooth((Math.sin(t * 0.24 + 0.5) * Math.sin(t * 0.15 + 1.2) + 0.35) / 0.85);
  const now = lull * scale;
  // ~0.40 Hz (~2.5 s per swing), with slow phase drift so left and right alternate lazily without rigid lockstep
  const pL = 2.48 * t + 0.45 * Math.sin(t * 0.21);
  const pR = 2.58 * t + Math.PI + 0.62 * Math.sin(t * 0.17 + 1.1);
  const kick = 0.25 * now;
  const shinL = Math.sin(pL), shinR = Math.sin(pR);
  const thighL = Math.max(0, -Math.sin(pL + 0.45)), thighR = Math.max(0, -Math.sin(pR + 0.45));
  const footL = Math.sin(pL - 0.95), footR = Math.sin(pR - 0.95);
  const rock = 0.5 * (shinL + shinR);
  return {
    leftUpperLeg: [-0.040 * now * thighL, 0, 0], rightUpperLeg: [-0.040 * now * thighR, 0, 0],
    leftLowerLeg: [kick * shinL, 0, 0], rightLowerLeg: [kick * shinR, 0, 0],
    leftFoot: [0.58 * kick * footL, 0, 0], rightFoot: [0.58 * kick * footR, 0, 0],
    spine: [-0.014 * now * rock, 0, 0], head: [0.009 * now * rock, 0, 0],
  };
}

/** Her legs swinging while she sits on an edge: slow, lazy, weighty swings separated by long calm pauses where
 *  her legs hang still; thigh leads slightly, shin trails thigh, foot trails shin, and the two legs drift on
 *  different slow periods (never in lockstep). On a window's corner (`corner`, ±1) a fuller lazy swing
 *  (`cornerSwing`). Optional `rest` (from `perchRest`) smoothly calms all swing to zero before her hands rest
 *  near her knees and keeps her legs still until her hands lift back to the ledge. */
export function dangle(t, corner = 0, rest = null) {
  const scale = 1 - perchSwingCalm(rest);
  if (corner) return cornerSwing(t, scale);
  // Long calm pauses (~60% still) punctuated by slow dreamy bouts
  const raw = Math.sin(t * 0.29 + 0.2) * Math.sin(t * 0.17 + 1.1);
  const bout = smooth((raw - 0.26) / 0.54) * scale;
  const kick = 0.18 * bout;
  // Two incommensurate slow frequencies (~0.22 Hz left, ~0.25 Hz right) so legs never lock in step
  const pL = 1.38 * t + 0.35 * Math.sin(t * 0.19);
  const pR = 1.56 * t + 2.1 + 0.42 * Math.sin(t * 0.15 + 0.8);
  return {
    leftUpperLeg: [-0.026 * bout * Math.max(0, -Math.sin(pL + 0.45)), 0, 0],
    rightUpperLeg: [-0.026 * bout * Math.max(0, -Math.sin(pR + 0.45)), 0, 0],
    leftLowerLeg: [kick * Math.sin(pL), 0, 0], rightLowerLeg: [kick * Math.sin(pR), 0, 0],
    leftFoot: [0.62 * kick * Math.sin(pL - 0.95), 0, 0], rightFoot: [0.62 * kick * Math.sin(pR - 0.95), 0, 0],
    spine: [-0.008 * bout * (Math.sin(pL) + Math.sin(pR)), 0, 0],
  };
}

export const JUMP_PREP = 0.34, JUMP_LAND = 0.56;
const jumpFlight = dy => dy > 0 ? 0.52 + 0.22 * Math.sqrt(dy) : 0.44 + 0.26 * Math.sqrt(-dy);

/** How long a jump `dy` units up (onto an edge) or down (off it, to the floor) takes. */
export function jumpLength(dy) { return JUMP_PREP + jumpFlight(dy) + JUMP_LAND; }

/** A jump `t` seconds in: up onto an edge (dy > 0, from standing: crouch, spring up, legs tucking under her as she
 *  rises, land sitting with a small bounce) or down from one (dy < 0: lean and push off, drop, land in a crouch with
 *  impact absorption and stand up). { y (how far up she is, units), ledge, crouch (pose weights), lean (forward) },
 *  or null once over. Her height follows one parabola, as a body in the air does. */
export function jump(t, dy) {
  const T = jumpFlight(dy), up = dy > 0;
  if (t < 0 || t >= JUMP_PREP + T + JUMP_LAND) return null;
  if (t < JUMP_PREP) {
    const p = smooth(t / JUMP_PREP);
    return up ? { y: 0, ledge: 0, crouch: p, lean: 0.08 * p, air: 0 } : { y: 0, ledge: 1, crouch: 0, lean: 0.26 * p, air: 0.42 * p };
  }
  if (t < JUMP_PREP + T) {
    // up: an arc that comes over the edge and down onto it; down: a fall from rest after a tiny push off (it
    // speeds up all the way, as falling does)
    const u = (t - JUMP_PREP) / T, hump = up ? 0.1 + 0.08 * dy : -dy / 4 + 0.05;
    const y = dy * u + hump * 4 * u * (1 - u);
    const flightAir = Math.sin(Math.PI * u) ** 0.75;
    if (up) return { y, ledge: smooth((u - 0.15) / 0.72), crouch: 1 - smooth(u / 0.42), lean: 0.08 * (1 - u), air: 0.90 * flightAir };
    // down: legs uncurl smoothly over most of the fall, arms lift gently out for balance clearing her thighs
    const fallAir = 0.42 * (1 - u) + 0.72 * Math.sin(Math.PI * Math.min(1, u * 0.95));
    return { y, ledge: 1 - smooth(u / 0.68), crouch: 0.65 * smooth((u - 0.45) / 0.55), lean: 0.26 * (1 - smooth(u / 0.45)), air: Math.min(1, fallAir) };
  }
  const l = (t - JUMP_PREP - T) / JUMP_LAND;
  if (up) return { y: dy - 0.014 * Math.sin(Math.PI * l) * (1 - 0.25 * l), ledge: 1, crouch: 0, lean: 0.075 * Math.sin(Math.PI * l), air: 0 };
  // landing follow-through: knees absorb impact from 0.65 -> 1.0, then push smoothly upright with a slight torso settle
  const absorb = l < 0.24 ? 0.65 + 0.35 * smooth(l / 0.24) : 1 - smooth((l - 0.24) / 0.76);
  const landLean = 0.12 * Math.sin(Math.PI * Math.min(1, l / 0.75));
  return { y: dy, ledge: 0, crouch: absorb, lean: landLean, air: 0 };
}

/** How much of the mocap jump clip (its legs and hips) she takes from a moment of `jump(...)`: only while she is
 *  really in the air, and only as far as her legs are not folded over an edge. So the crouch before a jump and the
 *  landing keep their fitted poses, her legs tuck under her as she comes down onto a window (instead of hanging
 *  straight and snapping into the seat after the landing), and coming down off one they unfold into the clip. */
export function jumpClipWeight(air) {
  if (!air) return 0;
  return Math.max(0, Math.min(1, (air.air || 0) * (1 - (air.ledge || 0))));
}

/** How much she squashes or stretches at `t` seconds into a jump `dy`, as [side, up] scale (1 is normal; side is the
 *  same both ways, so she keeps her volume): the crouch before a jump squashes her, the push stretches her, the fall
 *  is a touch long, and a landing squashes and settles with one small overshoot. null once the jump is over. */
export function jumpSquash(t, dy) {
  const T = jumpFlight(dy), total = JUMP_PREP + T + JUMP_LAND;
  if (t < 0 || t >= total) return null;
  const up = dy > 0;
  if (t < JUMP_PREP) {
    const p = smooth(t / JUMP_PREP);
    return up ? { side: 1 + 0.035 * p, up: 1 - 0.06 * p } : { side: 1 + 0.01 * p, up: 1 + 0.01 * p };
  }
  if (t < JUMP_PREP + T) {
    if (!up) return { side: 1.012, up: 1.012 };                 // falling: a touch long
    // the push, from the bottom of the crouch out to a stretch, and a slow settle back while she rises
    const from = t - JUMP_PREP, push = smooth(from / 0.1), settle = smooth((from - 0.12) / 0.35);
    return { side: 1.035 - 0.065 * push + 0.03 * push * settle, up: 0.94 + 0.12 * push - 0.06 * push * settle };
  }
  const l = (t - JUMP_PREP - T) / JUMP_LAND;
  const impact = smooth(l / 0.12) * (1 - smooth((l - 0.24) / 0.26));   // the hit, then the give-back
  const rebound = smooth((l - 0.32) / 0.25) * Math.sin(Math.PI * l);
  return { side: 1 + 0.04 * impact - 0.01 * rebound, up: 1 - 0.08 * impact + 0.02 * rebound };
}

/** Which seat to go to: `seats` are [{ x, half, y }] in pixels from the middle of the bottom of her box (x: the
 *  middle of a free stretch of a window's top edge, half: half its width, y: the edge, negative above). The
 *  nearest is likelier; on it, the spot nearest to her (keeping clear of the stretch's ends). `r` (0…1) picks.
 *  When the stretch ends at the window's own corner (`corners`: -1 left, 1 right) and `rc` (0…1) is below
 *  CORNER_CHANCE, she sits on that corner instead (the nearer one), just in from it: { dx, y, corner }.
 *  { dx, y } in pixels, or null when there is none. */
export function planPerch(seats, r, margin = 60, rc = 1, minUp = 0) {
  // (a seat below her feet, `low`: the bottom panel's top edge; she sits down onto it where she stands)
  const ok = (seats || []).filter(s => s.half > margin && (s.y < -minUp || s.low));
  if (!ok.length) return null;
  const weights = ok.map(s => 1 / (1 + Math.abs(s.x) / 300));
  let left = r * weights.reduce((a, b) => a + b, 0), pick = ok.at(-1);
  for (let i = 0; i < ok.length; i++) if ((left -= weights[i]) < 0) { pick = ok[i]; break; }
  const corners = (pick.corners || []).filter(c => c === -1 || c === 1);
  if (!pick.low && corners.length && rc < CORNER_CHANCE) {
    // the nearer corner (her side of the stretch's middle, or the only one)
    const corner = corners.length > 1 ? (pick.x > 0 ? -1 : 1) : corners[0];
    return { dx: pick.x + corner * (pick.half - margin), y: pick.y, corner, ...(pick.id != null && { id: pick.id }) };
  }
  const dx = Math.max(pick.x - pick.half + margin, Math.min(pick.x + pick.half - margin, 0));
  return { dx, y: pick.y, ...(pick.id != null && { id: pick.id }) };   // (`id`: the window, for the companion's visit)
}

/** Re-check a target seat after walking under it: if live seats are present and the ledge moved or vanished,
 *  return its updated rise (or null when gone / too low to jump up onto). */
export function resolveWalkJump(plannedRise, seatId, seats, pxPerUnit, seatOffset) {
  if (seatId == null || !Array.isArray(seats) || seats.length === 0) return plannedRise;
  const live = seats.find(s => s.id === seatId);
  if (!live || !(pxPerUnit > 0)) return null;
  const rise = -live.y / pxPerUnit - seatOffset;
  return rise > 0.05 ? rise : null;
}

// ── carried: someone drags her window ──
// Picked up, her feet leave the floor: her legs hang loose, toes down, and her arms lift a little for balance. Moved
// sideways, she swings like something held from above: her legs trail behind the movement and her upper body
// leans back the other way to stay upright, her head last. Change direction and she swings through; stop and she
// swings past once or twice and settles. Put down, her knees give and she straightens up with a small overshoot.

/** How she swings when carried: `hz` and `zeta` of the swing (below 1: it swings past and settles), how far a
 *  push of 1 unit/s² tips her (`gain`, radians), the most she tips (`max`), how fast her speed and push are read
 *  (`smooth`, seconds), and how far a fast throw may carry her speed (`fast`, units/s). */
export const CARRY = { hz: 1.4, zeta: 0.5, gain: 0.012, max: 0.32, smooth: 0.05, fast: 8 };

/** Her window's position `x`, `y` (units, x to the viewer's right, y up) at `t` seconds, read into how fast it
 *  goes and how hard it is pushed: { x, y, t, vx, vy, ax, ay }. Smoothed, so one jumpy reading doesn't jolt her. */
export function carryInput(prev, x, y, t) {
  if (!prev || !(t > prev.t)) return { x, y, t, vx: 0, vy: 0, ax: 0, ay: 0 };
  const dt = Math.min(0.1, t - prev.t), k = 1 - Math.exp(-dt / CARRY.smooth);
  const clip = v => Math.max(-CARRY.fast, Math.min(CARRY.fast, v));
  const vx = prev.vx + (clip((x - prev.x) / dt) - prev.vx) * k, vy = prev.vy + (clip((y - prev.y) / dt) - prev.vy) * k;
  return { x, y, t, vx, vy, ax: prev.ax + ((vx - prev.vx) / dt - prev.ax) * k, ay: prev.ay + ((vy - prev.vy) / dt - prev.ay) * k };
}

/** One step of her swing: `sway` { a, v } (radians, a hanging leg's sideways angle: positive swings her feet toward
 *  her own left, the viewer's right), pushed sideways by `ax` (units/s², to the viewer's right). Her feet trail the
 *  push: pushed right, they swing left. */
export function carrySwing(sway, ax, dt) {
  const target = Math.max(-CARRY.max, Math.min(CARRY.max, -ax * CARRY.gain));
  const [a, v] = spring(sway?.a || 0, sway?.v || 0, target, dt, CARRY.hz, CARRY.zeta);
  return { a: Math.max(-1.5 * CARRY.max, Math.min(1.5 * CARRY.max, a)), v };
}

/** Her body while held (`held` 0…1: picked up) swinging by `a` (carrySwing): bones added to her pose. Her legs
 *  swing from the hips with the knees following, her spine and chest lean back against them, her head stays
 *  nearly level (it is what she balances with). */
export function carryPose(held, a) {
  const k = held, mag = Math.abs(a);
  return {
    // legs hang loose & asymmetric: knees gently bent, toes pointing down, shins and feet trailing the sideways swing
    leftUpperLeg: [-0.12 * k, 0, a], rightUpperLeg: [-0.06 * k, 0, a * 0.94],
    leftLowerLeg: [0.24 * k + 0.14 * mag, 0, 0.34 * a], rightLowerLeg: [0.36 * k + 0.10 * mag, 0, 0.28 * a],
    leftFoot: [0.46 * k, 0, 0.12 * a], rightFoot: [0.38 * k, 0, 0.10 * a],
    hips: [0, 0, 0.35 * a], spine: [0, 0, -0.45 * a], chest: [0.025 * k, 0, -0.32 * a],
    neck: [0, 0, -0.15 * a], head: [-0.03 * k, 0, -0.10 * a],
    // arms lift asymmetrically with soft bent elbows & loose wrists, counter-swinging slightly for balance
    leftShoulder: [0, 0, 0.05 * k - 0.08 * a], rightShoulder: [0, 0, -0.04 * k - 0.08 * a],
    leftUpperArm: [-0.10 * k - 0.16 * a, 0, 0.28 * k - 0.32 * a, 0.22 * k],
    rightUpperArm: [-0.16 * k + 0.16 * a, 0, -0.22 * k - 0.32 * a, 0.28 * k],
    leftLowerArm: [0, -0.48 * k - 0.24 * mag, 0], rightLowerArm: [0, 0.60 * k + 0.24 * mag, 0],
    leftHand: [0.08 * k, 0.05 * k, -0.12 * k - 0.28 * a], rightHand: [0.12 * k, -0.05 * k, 0.10 * k - 0.28 * a],
  };
}

/** Put down `t` seconds ago: how far her knees give (a crouch weight, 0…1; perchPose keeps her feet down). Quick
 *  in, then up again, easing off (never past straight: a knee can't). */
export const LAND_S = 1.05;
export function setDown(t) {
  if (t < 0 || t >= LAND_S) return 0;
  if (t < 0.14) return 0.35 * smooth(t / 0.14);
  const u = (t - 0.14) / (LAND_S - 0.14);
  return Math.max(0, 0.35 * Math.exp(-3.4 * u) * (Math.cos(Math.PI * 1.1 * u) + 0.25) / 1.25) * (1 - smooth((u - 0.75) / 0.25));
}

// ── peeking out from behind an app ──
// She walks behind a window (the overlay cuts her picture where it covers her) until her middle is `inset` behind
// its side edge, faces you, and peeks out: a small side step toward the edge and a lean that bends her up from the
// hips, so her head and a shoulder come out past it; then she leans back in.

export const PEEK = { inset: 0.1, length: 4.2, step: 0.07 };
// how far each joint bends sideways at full lean (radians; her hips tip the other way), and the height of each
// joint above the floor on her model, for working out where her head ends up
const PEEK_LEAN = { hips: -0.06, spine: 0.15, chest: 0.17, neck: 0.15, head: 0.2 };
const PEEK_AT = { hips: 0.512, spine: 0.57, chest: 0.63, neck: 0.756, head: 0.798, top: 0.868 };

/** Which edge to peek out from: `edges` [{ id, x (units from her middle), out (-1 left edge, 1 right edge) }]; the
 *  nearer is likelier; `r` (0…1) picks. { id, dx (where her middle stops: just behind the edge), out } or null. */
export function planHide(edges, r) {
  const ok = (edges || []).filter(e => Number.isFinite(e?.x) && (e.out === 1 || e.out === -1));
  if (!ok.length) return null;
  const weights = ok.map(e => 1 / (1 + Math.abs(e.x)));
  let left = r * weights.reduce((a, b) => a + b, 0), pick = ok.at(-1);
  for (let i = 0; i < ok.length; i++) if ((left -= weights[i]) < 0) { pick = ok[i]; break; }
  return { id: pick.id, dx: pick.x - pick.out * PEEK.inset, out: pick.out };
}

/** How far her head moves toward the edge at full lean, side step included (units). */
export function headPastEdge(out = 1) {
  const names = ['hips', 'spine', 'chest', 'neck', 'head'], up = [...names.slice(1), 'top'];
  let bend = 0, x = PEEK.step;
  names.forEach((n, i) => { bend += PEEK_LEAN[n]; x += Math.sin(bend) * (PEEK_AT[up[i]] - PEEK_AT[n]); });
  return out * x;
}

/** The peek `t` seconds in, toward `out`: { bones (sideways bends, added to her pose), shift (units toward the
 *  edge), look, face, wave (true in about half the peeks, decided by `r`) } or null once it is over. */
export function peekOut(t, out = 1, r = 0) {
  if (t < 0 || t >= PEEK.length) return null;
  const w = smooth(t / 0.6) * smooth((PEEK.length - t) / 0.7);
  const bones = {};
  // (a positive sideways angle tips her toward her own right, the viewer's left: so toward `out` is -out)
  for (const [name, a] of Object.entries(PEEK_LEAN)) bones[name] = [0, 0, -out * a * w];
  bones.head = [0.05 * w, -0.25 * out * w, -out * PEEK_LEAN.head * w];     // her face turned back toward you
  // Natural balance arms while leaning sideways so neither forearm hangs straight into her tilted thigh/hip
  const near = out === 1 ? 'left' : 'right', far = out === 1 ? 'right' : 'left';
  const nSign = near === 'left' ? 1 : -1;
  bones[near + 'Shoulder'] = [0, 0, nSign * 0.04 * w];
  bones[near + 'UpperArm'] = [-0.14 * w, 0, nSign * 0.24 * w];
  bones[near + 'LowerArm'] = [0, -nSign * 0.42 * w, 0];
  bones[far + 'Shoulder'] = [0, 0, -nSign * 0.05 * w];
  bones[far + 'UpperArm'] = [0.08 * w, 0, -nSign * 0.22 * w];
  bones[far + 'LowerArm'] = [0, nSign * 0.34 * w, 0];
  return { bones, shift: out * PEEK.step * w, look: [0, 0], face: { happy: 0.38 * smooth((t - 0.9) / 0.5) * w },
           wave: r < 0.5 };
}

/** How long sitting down onto an edge below her (dy < 0, units) or getting up from it (dy > 0) takes. */
export function edgeSitLength(dy) { return 0.35 + 1.15 + 0.30 + 0 * dy; }

/** Sitting down onto an edge just below her feet (dy < 0: the top of the bottom panel), `t` seconds in: her knees
 *  bend, she lowers herself smoothly over the edge as her legs come forward, and settles; or getting up from it
 *  (dy > 0): she leans forward and pushes herself up to stand. { y (units, how far she has gone), ledge, crouch,
 *  lean } or null once it is over. */
export function edgeSit(t, dy) {
  const n = edgeSitLength(dy);
  if (t < 0 || t >= n) return null;
  const u = Math.min(1, Math.max(0, (t - 0.35) / 1.15)), p = smooth(t / 0.35), done = t >= 1.50;
  if (dy < 0) {
    if (t < 0.35) return { y: 0, ledge: 0, crouch: 0.48 * p, lean: 0.16 * p };
    if (!done) return { y: dy * smooth(u), ledge: smooth(u), crouch: 0.48 * (1 - smooth(u / 0.55)), lean: 0.16 * (1 - u) };
    return { y: dy, ledge: 1, crouch: 0, lean: 0.045 * Math.sin(Math.PI * (t - 1.50) / 0.30) };
  }
  if (t < 0.35) return { y: 0, ledge: 1, crouch: 0, lean: 0.26 * p };
  if (!done) return { y: dy * smooth(u), ledge: 1 - smooth(u), crouch: 0.42 * Math.sin(Math.PI * u), lean: 0.26 * (1 - smooth(u)) };
  return { y: dy, ledge: 0, crouch: 0, lean: 0 };
}

// ── while she talks ──

/** Small movements of her whole upper body in time with her own voice (`level` 0…1), added to the speaking pose.
 *  Most of it is in her head, chest and shoulders: she leans into the louder moments, tilts and nods. Her hands
 *  only make small beats down by her sides; big forearm swings read as pumping her arms, not as talking.
 *  All of it is zero in silence. */
export function talkMotion(t, level, arms = 1) {
  const a = Math.max(0, Math.min(1, level)), m = a * arms;   // `arms`: less when her phrases move her arms already
  const beat = (speed, late = 0) => 0.5 + 0.5 * Math.sin(t * speed + late);
  return {
    leftLowerArm: [0, -0.1 * m * beat(3.3), 0, -0.06 * m * beat(3.3, -0.35)],
    rightLowerArm: [0, 0.14 * m * beat(2.9, 1), 0, -0.07 * m * beat(2.9, 0.65)],
    leftUpperArm: [-0.02 * m, 0, 0.03 * m * Math.sin(t * 1.6)], rightUpperArm: [-0.03 * m, 0, 0.03 * m * Math.sin(t * 1.4 + 2)],
    leftHand: [0.05 * m * Math.sin(t * 3.3 - 0.9), 0.025 * m * Math.sin(t * 2.1 - 0.4), -0.02 * m * beat(3.3, -0.5)],
    rightHand: [0.06 * m * Math.sin(t * 2.9 + 0.1), -0.025 * m * Math.sin(t * 1.9 + 0.8), 0.02 * m * beat(2.9, 0.5)],
    leftShoulder: [-0.008 * a * beat(2.6), -0.012 * a * beat(2.6), -0.04 * a * beat(2.6)],
    rightShoulder: [-0.008 * a * beat(2.2, 2), 0.012 * a * beat(2.2, 2), 0.04 * a * beat(2.2, 2)],
    chest: [0.03 * a * beat(3.1), 0.03 * a * Math.sin(t * 1.3), 0],
    spine: [0.015 * a * beat(3.1, -0.5), 0.014 * a * Math.sin(t * 1.3 + 0.3), 0],
    neck: [0.014 * a * Math.sin(t * 6.3 + 0.35), 0.012 * a * Math.sin(t * 1.9 + 0.25), 0.03 * a * Math.sin(t * 1.7 - 0.4)],
    head: [0.035 * a * Math.sin(t * 6.3), 0.03 * a * Math.sin(t * 1.9), 0.06 * a * Math.sin(t * 1.7 - 0.8)],
  };
}

const VOWELS = [['aa', 3.1, 0], ['ih', 4.3, 1.3], ['ou', 2.3, 2.1], ['ee', 5.2, 0.4], ['oh', 3.7, 4.0]];

/** Which mouth shapes she makes while her mouth is `open` (0…1): the five vowel shapes take turns, one leading at
 *  a time, so she looks like she is forming words and not flapping one shape. All zero when her mouth is shut. */
export function visemes(t, open) {
  const o = Math.max(0, Math.min(1, open));
  const raw = VOWELS.map(([name, speed, late]) => [name, Math.max(0, Math.sin(t * speed + late)) ** 2 + (name === 'aa' ? 0.15 : 0)]);
  const top = Math.max(...raw.map(([, v]) => v));
  return Object.fromEntries(raw.map(([name, v]) => [name, o * (v / top) ** 2]));
}

// ── her mouth from what she says (Engines/LipSync.py sends the timeline of the sounds) ──

/** The mouth shapes at `at` seconds into a timeline of segments [start, end, shape (null: lips shut), open,
 *  stress]: { aa, ih, ou, ee, oh }, or null once the timeline is over (before it starts, the mouth is shut). Lips
 *  start toward the next sound in the last 60 ms of this one (coarticulation): a mouth that changes shape exactly on
 *  each sound looks like a puppet's. */
export function speechShapes(segments, at) {
  if (!segments?.length || at >= segments.at(-1)[1]) return null;
  const shapes = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  const i = segments.findIndex(s => at >= s[0] && at < s[1]);
  if (i < 0) return shapes;
  const [a, b, shape, open] = segments[i], next = segments[i + 1], prev = segments[i - 1];
  const lead = Math.min(0.06, (b - a) * 0.5);
  const u = next && Math.abs(next[0] - b) < 1e-6 ? smooth((at - (b - lead)) / lead) : 0;
  const onset = (!prev || !prev[2]) && shape ? smooth((at - a) / Math.min(0.025, (b - a) * 0.35)) : 1;
  if (shape) shapes[shape] += open * onset * (1 - u);
  if (u > 0 && next[2]) shapes[next[2]] += next[3] * u;
  return shapes;
}

/** How much the stressed syllables around `at` move her (0…1): each stressed vowel gives a beat that peaks about
 *  0.12 s after it starts and fades over a third of a second. Her head and chest dip on it, as people's do on the
 *  words they stress. */
export function speechBeat(segments, at) {
  let beat = 0;
  for (const [start, , , , stress] of segments || []) {
    const u = at - start;
    if (!stress || u < 0 || u > 0.6) continue;
    beat = Math.max(beat, stress * (u < 0.12 ? smooth(u / 0.12) : Math.exp(-(u - 0.12) / 0.15)));
  }
  return beat;
}

/** Only explicit laugh syllables from the playing audio drive these bounces.
 * Eyes lead the head; each shoulder pulse follows its ha, then settles. */
export function laughMotion(segments, at) {
  let bounce = 0, smile = 0, head = 0;
  for (const [start, end, , , , cue] of segments || []) {
    if (cue !== 'laugh') continue;
    const age = at - start, length = end - start;
    if (age < 0 || age > length + 0.22) continue;
    smile = Math.max(smile, smooth(age / 0.06) * (1 - smooth((age - length) / 0.22)));
    head = Math.max(head, smooth(age / 0.11) * (1 - smooth((age - length) / 0.20)));
    bounce = Math.max(bounce, smooth(age / 0.065) * (1 - smooth((age - 0.075) / 0.16)));
  }
  return { eyes: 0.65 * smile, happy: 0.8 * smile,
    bones: { leftShoulder: [0, 0, 0.105 * bounce], rightShoulder: [0, 0, -0.095 * bounce],
      chest: [-0.045 * bounce, 0, 0], neck: [-0.025 * head, 0, 0], head: [-0.10 * head, 0, 0.025 * head] } };
}

// ── a gesture for a whole thought ──

/** A silence at least `gap` s long ends a phrase (lips closing on "m" or "p" don't); a phrase shorter than `min` s
 *  gets no gesture; gestures come at least `every` s apart; the arm gets ready `prep` s before the stressed vowel
 *  and lets go over `release` s once the phrase is over. */
export const PHRASE = { gap: 0.18, min: 0.8, every: 1.7, prep: 0.25, release: 0.75 };   // (2.4 s left long stiff gaps)

/** What her arms do while she says `segments` (her voice's timeline: [start, end, shape, open, stress]): at most one
 *  gesture per phrase, around one stressed vowel. [{ start, peak, end, side }] in seconds on the speech's clock:
 *  the arm starts at `start`, makes its point at `peak` (the stressed vowel), holds through the rest of the phrase
 *  and lets go at `end`. `side`: 1 her right hand, -1 her left; mostly taking turns, now and then the same hand
 *  twice. Decided once for the whole timeline, from the sounds only (never from what the words mean). */
export function phrasePlan(segments) {
  const phrases = [];
  let cur = null;
  for (const [a, b, shape] of segments || []) {
    const quiet = !shape && b - a >= PHRASE.gap, gapBefore = cur && a - cur.end >= PHRASE.gap;
    if (quiet || gapBefore) { if (cur) phrases.push(cur); cur = null; }
    if (quiet) continue;
    if (!cur) cur = { start: a, end: b, vowels: [] };
    cur.end = b;
  }
  if (cur) phrases.push(cur);
  // the stressed vowels in each phrase
  for (const p of phrases)
    p.vowels = (segments || []).filter(([a, , shape, , stress]) => shape && stress >= 1 && a >= p.start && a < p.end).map(sg => sg[0]);
  const plan = [];
  let lastPeak = -Infinity, side = 1;
  phrases.forEach(p => {
    if (p.end - p.start < PHRASE.min || !p.vowels.length) return;
    // the first stressed vowel with time to get ready for it, else the first one (the arm comes up in what time
    // there is); never in the last fifth of the phrase: no point made as she finishes
    const latest = p.end - 0.2 * (p.end - p.start);
    const peak = p.vowels.find(v => v - p.start >= 0.3 && v <= latest) ?? p.vowels.find(v => v <= latest);
    if (peak == null || peak - lastPeak < PHRASE.every) return;
    const next = plan.length % 3 === 2 ? side : -side;   // taking turns, every third gesture the same hand again
    const start = Math.max(p.start - 0.1, peak - PHRASE.prep);
    // the same hand only once it has let go of its last point (the other hand may come up while it does)
    const last = plan.findLast(g => g.side === next);
    if (last && start < last.end + PHRASE.release) return;
    side = next;
    plan.push({ start, peak, end: p.end, side });
    lastPeak = peak;
  });
  return plan;
}

/** Her arms at `at` s into what she says, from phrasePlan: angles added to her pose ({} with no gesture going on).
 *  The upper arm comes forward first and the elbow follows it a moment later; at the stressed vowel the forearm
 *  makes the point (a small beat down and back) and the chest goes with it; she holds it, settling a little, to
 *  the end of the phrase; then the upper arm lowers with the elbow still bent, the forearm follows and the wrist
 *  last. Her hand stays below her chest. */
export function phraseGesture(plan, at, stopAt = Infinity, { perched = false } = {}) {
  // (one hand may still be letting go while the other comes up: both count)
  const out = {}, hands = {};
  for (const p of plan || []) {
    if (p.start >= stopAt) continue;
    // she stopped speaking (`stopAt`, on the same clock): a point not yet over is let go of from there
    const g = stopAt < p.end ? { ...p, end: Math.max(p.start, stopAt) } : p;
    if (at < g.start || at >= g.end + PHRASE.release) continue;
    const side = g.side === 1 ? 'right' : 'left', release = armRelease(at - g.end, PHRASE.release);
    // Graceful soft open hand during a speaking phrase (proportional opening keeps progressive index->pinky curl)
    hands[side] = { curl: HANDS.relaxed.curl.map((v, i) => v - 0.62 * (v - 0.12) *
      smooth((Math.min(at, g.end) - g.start - 0.08 - i * 0.035) / 0.22) * release.fingers),
      spread: 0.14 + 0.14 * smooth((Math.min(at, g.end) - g.start) / 0.3) * release.fingers,
      thumb: 1 - 0.42 * smooth((Math.min(at, g.end) - g.start) / 0.3) * release.fingers };
    for (const [bone, v] of Object.entries(oneGesture(g, at, perched))) out[bone] = (out[bone] || [0, 0, 0, 0]).map((x, i) => x + (v[i] || 0));
  }
  return Object.keys(out).length ? { bones: out, hands } : {};
}

function oneGesture(g, at, perched = false) {
  const ready = Math.max(0.12, g.peak - g.start);
  const heldAt = Math.min(at, g.end);
  const up = smooth((heldAt - g.start) / ready), elbow = smooth((heldAt - g.start - 0.06) / ready);
  const beat = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (heldAt - g.peak) / 0.20))));   // the point itself
  const beatWrist = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (heldAt - g.peak - 0.07) / 0.22)))); // wrist trails forearm
  const settle = 0.08 * smooth((at - g.peak - 0.20) / 0.4);           // the hold relaxes a touch
  const release = armRelease(at - g.end, PHRASE.release);
  const off = x => release[x];
  const arm = up * off('UpperArm') * (1 - settle), fore = elbow * off('LowerArm') * (1 - settle), wrist = smooth((heldAt - g.start - 0.12) / ready) * off('Hand');
  // Outward curved arc on rise & release so the hand travels on a soft loop instead of a straight line
  const arc = Math.sin(Math.PI * up) * off('UpperArm') + 0.65 * Math.sin(Math.PI * off('UpperArm')) * (at > g.end ? 1 : 0);
  // Wrist lead/trail: drags softly downward during lift, floats lightly on release instead of moving like a rigid plank
  const liftDrag = Math.sin(Math.PI * up) * (at <= g.end ? 1 : 0);
  const dropFloat = Math.sin(Math.PI * off('LowerArm')) * (at > g.end ? 1 : 0);
  const sign = g.side, name = g.side === 1 ? 'right' : 'left', other = g.side === 1 ? 'left' : 'right';
  // Perched on a window edge, LEDGE starts with the upper arm slightly back (+0.14) and forearm pronated (+0.95):
  // lift the speaking upper arm clearly forward & outward on a soft arc, unwinding pronation so her open palm clears
  // her hoodie and thighs cleanly while the other hand stays anchored on the ledge.
  if (perched) {
    return { [name + 'Shoulder']: [0, 0, -sign * 0.045 * arm],
             [name + 'UpperArm']: [-0.78 * arm, 0, -sign * (0.42 * arm + 0.18 * arc), 0.30 * fore],
             [name + 'LowerArm']: [0, sign * (0.92 * fore - 0.14 * beat * release.LowerArm), 0, -1.85 * fore - 0.10 * beat * release.LowerArm],
             [name + 'Hand']: [0.06 * beatWrist * release.Hand - 0.06 * wrist + 0.14 * liftDrag - 0.10 * dropFloat, sign * 0.1 * wrist, -sign * (0.22 * wrist + 0.08 * liftDrag)],
             chest: [0.022 * beat * release.UpperArm, sign * 0.032 * arm, 0],
             head: [0.018 * beat * release.UpperArm, 0, -sign * 0.020 * arm] };
  }
  // Open palm-up explaining arc in front of her belly, elbow near her side: upper arm sweeps softly outward on entry
  // then turns inward so the forearm angles across, forearm supinates warmly palm-up (-1.55 overcomes upper-arm twist),
  // wrist drags on lift & trails the beat, and the supporting shoulder/arm/wrist balance lightly.
  return { [name + 'Shoulder']: [0, 0, -sign * 0.022 * arm],
           [other + 'Shoulder']: [0, 0, sign * 0.012 * arm],
           [name + 'UpperArm']: [-0.22 * arm, -sign * 0.06 * arm, -sign * (0.14 * arm + 0.08 * arc), 0.62 * fore],
           [name + 'LowerArm']: [0, sign * (0.96 * fore - 0.14 * beat * release.LowerArm), 0, -1.55 * fore - 0.10 * beat * release.LowerArm],
           [name + 'Hand']: [-0.08 * wrist + 0.06 * beatWrist * release.Hand + 0.15 * liftDrag - 0.11 * dropFloat,
                             sign * (0.10 * wrist + 0.04 * beatWrist * release.Hand), -sign * (0.06 * wrist + 0.06 * liftDrag)],
           [other + 'UpperArm']: [-0.05 * arm, 0, sign * 0.03 * arm],
           [other + 'LowerArm']: [0, -sign * 0.22 * fore, 0, 0.06 * fore],
           [other + 'Hand']: [0.04 * fore, -sign * 0.04 * fore, sign * 0.04 * fore],
           chest: [0.022 * beat * release.UpperArm, sign * 0.032 * arm, 0],
           head: [0.018 * beat * release.UpperArm, 0, -sign * 0.018 * arm] };
}

/** A tiny jump of her eyes, [x, y], that holds for a moment and then jumps again: real eyes never rest still. */
export function saccade(t, out = [0, 0]) {
  const k = Math.floor(t / 0.85 + 0.4 * Math.sin(t * 0.37));
  const rand = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
  out[0] = 0.06 * rand(k);
  out[1] = 0.04 * rand(k + 0.5);
  return out;
}

/** Small darts of the eyes while she thinks (`on`), into `out` so no array is made per frame: they look up and
 *  aside, hold a moment, then move again. ±0.03…0.06 (about 2–3°), a new spot every 0.5–1.1 s; { 0, 0 } otherwise. */
export function thinkingDarts(t, on, out = [0, 0]) {
  if (!on) { out[0] = out[1] = 0; return out; }
  const k = Math.floor(t / 0.62 + 0.35 * Math.sin(t * 0.8));
  const rand = n => { const v = Math.sin(n * 97.31 + 251.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
  out[0] = 0.045 * rand(k) + 0.012;
  out[1] = 0.035 * rand(k + 0.5) + 0.02;              // (a little up: thinking looks up and aside)
  return out;
}

// ── gestures: one-off movements ──

export const GESTURES = { wave: 2.8, hop: 0.75, dance: 2.2, stretch: 2.8, lookAround: 3.2, lean: 3.6, rock: 3.2,
  neckEase: 4.8, quietGlance: 4.6, shoulderRoll: 2.8, tugJacket: 2.4, think: 3.8, smile: 2.6, sigh: 2.8, curious: 3.4,
  nod: 2.05, headShake: 2.15,
  yawn: 3.6, checkWrist: 3.4, shakeOut: 2.6, sideStretch: 3.8, showCard: 4.6, umbrella: 16, tuckHair: 3.0, doze: 5.0, almostSneeze: 3.6, crossAnkles: 7.2, brace: 1.9, brushSleeve: 3.6, fingerFan: 4.8, ankleEase: 5.2, thoughtRelease: 2.8, heelLift: 2.5,
  swayHum: 3.8, tailGlance: 4.2, hairPlay: 5.2, cozyClasp: 5.4, daydream: 5.8, pushBook: 2.2, pushWindow: 4.4, pokeIcon: 3.8, peerOver: 5.0 };   // seconds
/** When the real desktop moves in her desktop gestures (seconds into the gesture): `strain` is when the effort
 *  shows (a sweat drop), `fire` the shove or poke that moves the real window or icon. desktop_elements.mjs uses
 *  these, so the window moves on the frame her hands push it. */
export const DESKTOP_BEATS = { pushWindow: { strain: 1.35, fire: 2.25 }, pokeIcon: { fire: 1.85 } };
/** What she does now and then while idle, when nothing else is going on. */
export const FIDGETS = ['neckEase', 'quietGlance', 'stretch', 'lookAround', 'lean', 'rock', 'shoulderRoll', 'tugJacket', 'think',
  'smile', 'sigh', 'curious', 'nod', 'headShake', 'yawn', 'checkWrist', 'shakeOut', 'sideStretch', 'showCard', 'umbrella', 'tuckHair', 'doze', 'almostSneeze', 'crossAnkles', 'brushSleeve', 'fingerFan', 'ankleEase', 'thoughtRelease', 'heelLift',
  'swayHum', 'tailGlance', 'hairPlay', 'cozyClasp', 'daydream', 'pushBook', 'pushWindow', 'pokeIcon', 'peerOver'];
/** What she does while sitting on the floor (her legs are busy, her arms around her knees). */
export const SEATED_FIDGETS = ['neckEase', 'quietGlance', 'lookAround', 'curious', 'smile', 'sigh', 'nod', 'headShake', 'shoulderRoll', 'yawn', 'doze', 'standUp'];

/** Everything she may do of her own while idle, and how likely each is. `after`: only once she has been idle that
 *  many seconds (she sits down when she is bored). Standing up gets likelier the longer she sits. */
export const IDLE = {
  neckEase: { weight: 0, after: 10 }, quietGlance: { weight: 1.2 },
  windowVisit: { weight: 4, after: 12 },
  stroll: { weight: 4 }, stretch: { weight: 0 }, lookAround: { weight: 1.0 }, lean: { weight: 0 },
  rock: { weight: 0 }, shoulderRoll: { weight: 0 }, tugJacket: { weight: 0 },
  think: { weight: 0 }, smile: { weight: 1.0 }, sigh: { weight: 0 }, curious: { weight: 0 },
  nod: { weight: 0 }, headShake: { weight: 0 },
  yawn: { weight: 0.8, after: 30 }, checkWrist: { weight: 0 }, shakeOut: { weight: 0 }, sideStretch: { weight: 0 },   // (stretch, sideStretch: arms overhead; Lala didn't like them, 2026-11-22)
  tuckHair: { weight: 1.6 },
  hairPlay: { weight: 2.8, after: 8 },
  cozyClasp: { weight: 2.6, after: 10 },
  daydream: { weight: 2.8, after: 10 },
  swayHum: { weight: 0 },
  tailGlance: { weight: 2.2, after: 8 },
  pushBook: { weight: 0 },               // triggered when a real book/prop is beside her on the surface
  pushWindow: { weight: 0 },             // triggered against real OS windows beside her
  pokeIcon: { weight: 0 },               // triggered beside uncovered desktop icons
  peerOver: { weight: 2.2, after: 8 },   // perched chin-in-hands look down over a window's top edge
  // (weight 0: lean, rock, tugJacket, checkWrist, shakeOut, swayHum, fingerFan, heelLift, almostSneeze, brushSleeve looked
  // weird or crooked on film, 2026-11-26; their after/every stay for when one is fixed and turned back on. Since the
  // standing clip moves her (2026-11-26) she keeps only a few small moves that read clearly on top of it: quietGlance,
  // lookAround, tuckHair, smile, yawn (and a doze when tired); neckEase, shoulderRoll, think, sigh, curious, tailGlance
  // are off too. Each still plays when asked for by name.)
  fingerFan: { weight: 0, after: 25, every: 240 },
  heelLift: { weight: 0 },
  ankleEase: { weight: 1, after: 25, every: 180 },
  doze: { weight: 0 },                   // only late at night (tired), at most every 10 min: see chooseIdle
  almostSneeze: { weight: 0, after: 15, every: 600 },   // when on: rare, at most every 10 min (`every`, seconds)
  crossAnkles: { weight: 1.4 },
  brushSleeve: { weight: 0, after: 20, every: 480 },   // when on: rare (8 min at least), standing only: both arms are busy
  sit: { weight: 2.5, after: 45 }, standUp: { weight: 0 },
  perch: { weight: 3, after: 15 }, hopDown: { weight: 0 }, hide: { weight: 2.4, after: 10 },
  showCard: { weight: 3, after: 8 },     // only with a test to show (canCard): the overlay sends it, she keeps the hour
  umbrella: { weight: 4, after: 5 },     // only with rain coming (canUmbrella), every 20 min at most
};
/** She sits on a window at least this long (seconds) before she may hop down of her own. */
export const PERCH_MIN_S = 90;
/** What she does while sitting on top of a window. */
export const PERCHED_FIDGETS = ['neckEase', 'quietGlance', 'lookAround', 'curious', 'smile', 'sigh', 'nod', 'headShake', 'shoulderRoll', 'think', 'yawn', 'checkWrist', 'tuckHair', 'doze', 'almostSneeze', 'ankleEase', 'peerOver', 'hopDown'];

// ── tired late at night ──

/** How tired she is at `hour` (local time, 0…24 with fractions): 0 through the day, rising from 22:00 to its
 *  most at 1:00, staying there until 5:00 and gone by 8:00. Smooth all the way round, midnight included. */
export function tiredness(hour) {
  const h = ((hour % 24) + 24) % 24, x = h < 12 ? h + 24 : h;       // 12…36: the night in one piece
  return smooth((x - 22) / 3) * (1 - smooth((x - 29) / 3));
}
/** What tiredness does to her, at its most: upper lids that much down (0…1), blinks that much longer, her idle
 *  movement and breath that much slower. */
export const TIRED = { lids: 0.24, blinkSlow: 0.8, idleSlow: 0.3 };
/** She nods off at most once in this many seconds. */
export const DOZE_EVERY = 600;

/** What she does next while idle. `recent`: the names of what she did last (never repeated straight away;
 *  `since`: seconds since each, for the rare ones with `every`);
 *  `idleFor`: seconds with nothing going on; `seated`, `seatedFor`. Two random numbers 0…1 pick it. Returns
 *  { stroll: ±1, peek } | { gesture, side: ±1 } | { sit: true } | { stand: true } | { perch: true } | { hopDown: true }.
 *  `perched`: sitting on top of a window (for `perchedFor` s); `canPerch`: a window she could sit on is there;
 *  `canHide`: a window she could go behind and peek out from ({ hide: true }). */
export function chooseIdle({ recent = [], idleFor = 0, seated = false, seatedFor = 0, perched = false, perchedFor = 0,
                             canPerch = false, canHide = false, canVisit = false, canCard = false, canUmbrella = false,
                             tired = 0, sinceDoze = Infinity, since = {}, canCross = false }, r1, r2) {
  const weightOf = name => {
    if (name === 'ankleEase') return perched && canCross && perchedFor >= 25 && (since[name] ?? Infinity) >= IDLE[name].every ? IDLE[name].weight : 0;
    if (name === 'crossAnkles') return perched && canCross ? IDLE.crossAnkles.weight : 0;
    // (`since`: seconds since she last did each thing; one with `every` waits that long before it comes again)
    if (IDLE[name].every && (since[name] ?? Infinity) < IDLE[name].every) return 0;
    // late at night (`tired`, 0…1: tiredness) she yawns more, and now and then nods off for a moment (not twice
    // within DOZE_EVERY seconds, and only after a while with nothing going on)
    if (name === 'doze') return tired > 0.5 && sinceDoze > DOZE_EVERY && idleFor > 20 ? 2.5 * tired : 0;
    if (name === 'yawn' && tired > 0) return (perched || seated || idleFor >= IDLE.yawn.after) ? IDLE.yawn.weight * (1 + 3 * tired) : 0;
    if (name === 'windowVisit' && (!canVisit || seated || perched)) return 0;
    if (name === 'showCard' && !canCard) return 0;
    if (name === 'umbrella' && !canUmbrella) return 0;
    if (name === 'hopDown') return perched ? Math.min(3, Math.max(0, (perchedFor - PERCH_MIN_S) / 30)) : 0;
    if (perched) return PERCHED_FIDGETS.includes(name) ? IDLE[name].weight : 0;
    if (name === 'perch' && (!canPerch || seated)) return 0;
    if (name === 'hide' && (!canHide || seated)) return 0;
    if (name === 'standUp') return seated ? Math.min(4, Math.max(0, (seatedFor - 20) / 8)) : 0;
    if (seated) return SEATED_FIDGETS.includes(name) ? IDLE[name].weight : 0;
    return idleFor >= (IDLE[name].after || 0) ? IDLE[name].weight : 0;
  };
  let options = Object.keys(IDLE).map(name => [name, weightOf(name)]).filter(([, w]) => w > 0);
  const fresh = options.filter(([name]) => !recent.includes(name));
  if (fresh.length) options = fresh;
  const sum = options.reduce((a, [, w]) => a + w, 0);
  let pick = options.at(-1)[0];
  for (let left = r1 * sum, i = 0; i < options.length; i++) {
    left -= options[i][1];
    if (left < 0) { pick = options[i][0]; break; }
  }
  const frac = x => x - Math.floor(x);
  if (pick === 'stroll') return { stroll: r2 < 0.5 ? -1 : 1, peek: frac(r2 * 7) < 0.5 };
  if (pick === 'sit') return { sit: true, side: frac(r2 * 5) < 0.5 ? -1 : 1 };
  if (pick === 'standUp') return { stand: true };
  if (pick === 'perch') return { perch: true };
  if (pick === 'hopDown') return { hopDown: true };
  if (pick === 'hide') return { hide: true };
  if (pick === 'windowVisit') return { windowVisit: true };
  return { gesture: pick, side: frac(r2 * 3) < 0.5 ? -1 : 1 };
}

/** A one-off movement at `t` seconds after it began: { weight, bones, lift, face?, look?, weights?, adds?,
 *  ownBlinks? } or null once it is over. `bones` replace the pose by `weight` (0…1), or by `weights[bone]` for the
 *  bones that lead on their own; `adds` are angles added to whatever pose she is in (times `weight`); with
 *  `ownBlinks` her usual blinking waits until it is over (its `eyes` decide); `lift` raises her whole body (in metres of the model); `face` is
 *  expression weights; `look` is where on the screen she looks meanwhile. `side` (±1) mirrors the ones that have
 *  a side. */
/** The same pose for her other side: left and right bones swapped, and turns and tilts the other way. */
function mirrorSide(bones, side) {
  if (side !== -1) return bones;
  const out = {};
  for (const [k, v] of Object.entries(bones)) {
    const other = k.startsWith('left') ? 'right' + k.slice(4) : k.startsWith('right') ? 'left' + k.slice(5) : k;
    out[other] = [v[0], -v[1], -v[2], ...v.slice(3)];
  }
  return out;
}

const otherHands = (hands, side) => side === -1 ? { left: hands.right, right: hands.left } : hands;

/** Can she cross her ankles now (or keep them crossed)? Only sitting on an ordinary window edge: not in the air,
 *  not at a corner (her legs swing there), not on the bottom panel, not being carried. */
export function crossFits({ perched = null, jumping = false, carried = false } = {}) {
  return !!perched && !perched.low && !perched.corner && !jumping && !carried;
}

/** These quiet details give way to travel and occupied hands, including a seat transition requested mid-gesture. */
export function detailFits(name, { waiting = true, walk = false, sit = false, perched = null,
                                   jumping = false, hide = false, visit = false, carried = false } = {}) {
  if (!['fingerFan', 'ankleEase', 'thoughtRelease'].includes(name)) return true;
  if (!waiting || walk || sit || jumping || hide || visit || carried) return false;
  return name === 'ankleEase' ? crossFits({ perched }) : !perched;
}

/** Whether her feet are what holds her up just now: standing on the floor, with no seat under her, not in the air
 *  or carried, and not moving her whole body (a walk, the piano, the desk, a gesture that lifts her, the music's bob).
 *  Only then are her feet planted (legs.mjs); every other pose has its own fitted feet. */
export function feetOnFloor({ walking = false, seated = false, perched = false, jumping = false, carried = false,
                              hiding = false, visiting = false, atPiano = false, atDesk = false,
                              lifted = false, bobbing = false } = {}) {
  return !(walking || seated || perched || jumping || carried || hiding || visiting || atPiano || atDesk ||
           lifted || bobbing);
}

/** One frame of her planted feet: { w, wait, targets } (targets: where each foot is, world) in, the next state or
 *  null out. Standing, they settle for a moment before they lock (after a walk or a landing a foot can still be in
 *  the air), then come in over a fifth of a second; when something else takes over (a walk, a seat, a jump) they
 *  fade out over a moment, so the leg never pops from one pose to the other. */
export function footPlantStep(plant, { standing = false, dt = 1 / 60 } = {}) {
  if (!standing) {
    if (!plant) return null;
    const w = ease(plant.w, 0, dt, 0.06);
    return w < 0.01 ? null : { ...plant, w };
  }
  if (!plant) return { w: 0, targets: null, wait: 0.3 };
  if (plant.wait > 0) return { ...plant, wait: Math.max(0, plant.wait - dt) };
  return { ...plant, w: ease(plant.w, 1, dt, 0.18) };
}

/** After a long thought and its answer she takes a moment to let her concentration go. Only the first
 *  quiet frame can start it; a busy ending discards it, rather than saving a reaction for later. */
export function thoughtStep(old, { state, free }, dt) {
  const s = { previous: 'idle', thinking: 0, earned: false, age: 0, cooldown: 0, ...old, fire: false };
  s.cooldown = Math.max(0, s.cooldown - dt);
  if (state === 'thinking') {
    s.thinking = s.previous === 'thinking' ? s.thinking + dt : dt;
    s.earned = s.thinking >= 6;
    s.age = 0;
  } else {
    s.thinking = 0;
    s.age += dt;
    if (state === 'idle' && s.previous !== 'idle') {
      s.fire = s.earned && s.age <= 60 && s.cooldown === 0 && free;
      if (s.fire) s.cooldown = 60;
      s.earned = false;
    } else if (state !== 'speaking' || s.age > 60) s.earned = false;
  }
  s.previous = state;
  return s;
}

// She lowers the upper arm first, keeps the elbow folded until it is mostly down, then softens her hand.
export function armRelease(elapsed, duration) {
  const p = elapsed / duration;
  return { Shoulder: 1 - smooth(p / 0.6), UpperArm: 1 - smooth(p / 0.65),
    LowerArm: 1 - smooth((p - 0.38) / 0.47), Hand: 1 - smooth((p - 0.65) / 0.35),
    fingers: 1 - smooth((p - 0.75) / 0.25) };
}

// Entry runs forward: upper arm first, then elbow and wrist. Never reverse the release clock.
export function armEntry(elapsed, duration) {
  return Object.fromEntries(Object.entries(armRelease(elapsed, duration)).map(([part, w]) => [part, 1 - w]));
}

const ARM_ENTRIES = { tuckHair: [0.12, 0.75], brace: [0.05, 0.14], almostSneeze: [0.15, 0.7],
  checkWrist: [0, 0.7], brushSleeve: [0.25, 0.6], pushBook: [0.06, 0.36], pushWindow: [0.50, 0.50],
  pokeIcon: [0.72, 0.40], peerOver: [0.12, 0.55], yawn: [0.05, 0.75], think: [0.05, 0.72],
  tugJacket: [0.08, 0.45], shakeOut: [0.06, 0.42], showCard: [0.06, 0.54] };

const ARM_EXITS = { tuckHair: [1.75, 1.2], brace: [0.8, 1.05], almostSneeze: [2.05, 1.5],
  checkWrist: [2.6, 0.8], brushSleeve: [2.65, 0.9], pushBook: [1.35, 0.72], pushWindow: [3.05, 0.85],
  pokeIcon: [2.75, 0.80], peerOver: [3.85, 0.95], fingerFan: [3.4, 1.35], yawn: [2.45, 1.05], think: [2.75, 1.05],
  tugJacket: [1.76, 0.62], shakeOut: [1.85, 0.72], showCard: [3.85, 0.72] };

export function gesture(name, t, side = 1, hoodie = false) {
  const act = gesturePose(name, t, side, hoodie), exit = ARM_EXITS[name];
  const entry = ARM_ENTRIES[name];
  if (act && entry && t < exit[0]) {
    act.weights = { ...act.weights };
    for (const bone of Object.keys(act.bones)) {
      if (!bone.endsWith('LowerArm') && !bone.endsWith('Hand')) continue;
      const upper = bone.replace(/(LowerArm|Hand)$/, 'UpperArm');
      const delay = bone.endsWith('Hand') ? 0.24 : 0.12;
      act.weights[bone] = Math.min(act.weights?.[upper] ?? act.weight,
        smooth((t - entry[0] - delay) / entry[1]));
    }
  }
  if (act?.ik && name === 'brushSleeve' && t >= 2.05) {
    const held = gesturePose(name, 2.05, side), release = armRelease(t - 2.05, 0.9);
    act.ik = { ...held.ik, weights: release };
    act.hands = Object.fromEntries(Object.entries(held.hands).filter(([, hand]) => hand).map(([side, hand]) =>
      [side, mixHand(HANDS.relaxed, hand, release.fingers)]));
    act.handWeight = held.weight;
    const bendHang = Math.max(0, release.LowerArm - release.UpperArm);
    if (bendHang > 0.001) {
      const bSide = held.ik.hand, bSign = bSide === 'left' ? 1 : -1;
      act.adds = { ...act.adds, [bSide + 'UpperArm']: [-0.08 * bendHang, 0, bSign * 0.30 * bendHang] };
    }
  }
  if (!act || !exit || t < exit[0]) return act;
  const held = gesturePose(name, exit[0], side), release = armRelease(t - exit[0], exit[1]);
  act.weights = { ...act.weights };
  const bendHang = Math.max(0, release.LowerArm - release.UpperArm);
  for (const [bone, angles] of Object.entries(held.bones)) {
    const part = bone.replace(/^(left|right)/, '');
    if (!(part in release)) continue;
    act.bones[bone] = angles;
    act.weights[bone] = (held.weights?.[bone] ?? held.weight) * release[part];
    // While the upper arm lowers ahead of a still-bent elbow, arc slightly outward so the folded forearm clears her hip/thigh
    if (part === 'UpperArm' && bendHang > 0.001 && name !== 'fingerFan') {
      const sSign = bone.startsWith('left') ? 1 : -1;   // REST is -1.26 left / +1.26 right, so +left / -right abducts outward
      const prev = act.adds?.[bone] || [0, 0, 0];
      act.adds = { ...act.adds, [bone]: [prev[0] - 0.06 * bendHang, prev[1], prev[2] + sSign * 0.30 * bendHang] };
    }
  }
  if (name !== 'brushSleeve') act.hands = held.hands && Object.fromEntries(Object.entries(held.hands).filter(([, hand]) => hand).map(([side, hand]) =>
    [side, mixHand(HANDS.relaxed, hand, release.fingers)]));
  act.handWeight = held.handWeight ?? held.weight;
  return act;
}

function gesturePose(name, t, side = 1, hoodie = false) {
  const length = GESTURES[name];
  if (!length || t < 0 || t >= length) return null;
  if (name === 'pushBook') {                     // leans down/sideways with one hand to nudge a study book along the surface
    const on = smooth(t / 0.35) * smooth((length - t) / 0.55);
    const lean = smooth((t - 0.1) / 0.5) * (1 - smooth((t - (length - 0.85)) / 0.6));
    const push = smooth((t - 0.48) / 0.32) * (1 - smooth((t - (length - 0.95)) / 0.55));
    const arcOut = Math.sin(Math.PI * smooth(t / 0.50)) * (t < 0.55 ? 1 : 0);
    return { weight: on, lift: 0, crouch: -0.065 * lean,
             bones: mirrorSide({
               hips: [0, 0.12 * lean, -0.04 * lean],
               spine: [0.24 * lean, 0.10 * lean, 0.06 * lean],
               chest: [0.16 * lean, 0.08 * lean, 0.05 * lean],
               neck: [0.06 * lean, 0.05 * lean, 0],
               head: [0.14 * lean, 0.08 * lean, 0.05 * lean],
               leftShoulder: [0, 0, -0.04 + 0.04 * lean], rightShoulder: [0, 0, 0.05 - 0.02 * lean],
               leftUpperArm: [-0.56 * lean - 0.14 * push, 0.14 * push, -1.22 + 0.10 * push + 0.12 * arcOut, 0.30],
               leftLowerArm: [0, -0.58 + 0.22 * push, 0],
               leftHand: [-0.10 * push, 0.08 * push, -0.10],
               rightUpperArm: [0.10 * lean, 0, 1.24, 0.18], rightLowerArm: [0, 0.40 + 0.12 * lean, 0],
             }, side),
             hands: otherHands({ left: mixHand(HANDS.relaxed, HANDS.flat, push), right: HANDS.relaxed }, side),
             look: [0.45 * side * lean, -0.62 * lean],
             face: { happy: 0.38 * push, relaxed: 0.2 * on } };
  }
  if (name === 'pushWindow') {
    // Sizing the window up, a coil, palms on, a first shove, a breath, a harder shove, it gives (she lurches
    // and catches herself), then a proud little nod. Each part of her runs a few frames behind the part that drives
    // it (hips, then spine, chest, head; shoulder, upper arm, forearm, hand), so she moves as one body that bends.
    // The eyes lead everything. DESKTOP_BEATS.pushWindow.fire is when the real window moves.
    const L = length, F = DESKTOP_BEATS.pushWindow.fire;
    const E = tt => {
      const shove1 = envelope(tt, 1.10, 0.38, 1.55, 0.32), shove2 = envelope(tt, 1.80, 0.42, F, 0.24);
      const give = tt < F - 0.04 ? 0 : overshoot((tt - F + 0.04) / 0.30) * (1 - smooth((tt - F - 0.38) / 0.55));
      const coil = envelope(tt, 0.55, 0.32, 0.92, 0.28), breath = envelope(tt, 1.58, 0.18, 1.78, 0.22);
      return {
        turn: envelope(tt, 0.06, 0.48, L - 0.80, 0.60), eye: envelope(tt, 0, 0.28, 0.80, 0.35),
        reach: envelope(tt, 0.52, 0.52, 3.00, 0.62), coil, breath, shove1, shove2, give,
        proud: envelope(tt, 2.95, 0.40, 3.75, 0.45), nod: envelope(tt, 3.30, 0.14, 3.44, 0.22),
        lean: 0.55 * shove1 + 0.85 * shove2 + 1.15 * give - 0.40 * coil - 0.15 * breath,
        shove: 0.55 * shove1 + 0.80 * shove2 + 1.15 * give,
      };
    };
    const hp = E(t), sp = E(t - 0.04), ch = E(t - 0.08), nk = E(t - 0.12), hd = E(t - 0.17);
    const sh = E(t - 0.04), ua = E(t - 0.07), fa = E(t - 0.13), hn = E(t - 0.19), ey = E(t + 0.10);
    const on = smooth(t / 0.30) * smooth((L - t) / 0.50);
    return { weight: on, lift: 0,
             crouch: -0.030 * hp.reach - 0.022 * hp.coil - 0.012 * hp.shove2 - 0.038 * hp.give + 0.010 * hp.proud,
             bones: mirrorSide({
               hips: [0, 0.54 * hp.turn, -0.06 * hp.reach - 0.04 * hp.shove2 - 0.09 * hp.give],
               spine: [0.05 * sp.turn + 0.20 * sp.lean - 0.07 * sp.proud, 0.26 * sp.turn, 0.10 * sp.shove],
               chest: [0.03 * ch.turn + 0.12 * ch.lean - 0.06 * ch.proud + 0.03 * ch.breath, 0.18 * ch.turn, 0.07 * ch.shove],
               neck: [-0.04 * nk.eye + 0.03 * nk.lean, 0.06 * nk.turn, 0],
               head: [-0.06 * hd.eye + 0.08 * hd.shove2 - 0.14 * hd.give - 0.06 * hd.proud + 0.09 * hd.nod,
                      0.10 * hd.turn + 0.08 * hd.eye, -0.05 * hd.shove + 0.06 * hd.proud],
               leftShoulder: [0, -0.16 * sh.turn, 0.08 * sh.reach + 0.05 * sh.shove2 + 0.06 * sh.give - 0.04 * sh.breath],
               rightShoulder: [0, 0.12 * sh.turn, -0.04 * sh.reach - 0.02 * sh.shove2],
               leftUpperArm: [-0.98 * ua.reach - 0.18 * ua.shove + 0.20 * ua.eye, -0.22 * ua.reach,
                              -1.26 + 0.42 * ua.reach + 0.16 * ua.shove, 0.18 * ua.reach],
               leftLowerArm: [0, -1.28 * fa.reach + 0.76 * fa.shove, 0],
               // wrists bent back so the palms stand upright and press flat on the window (fingers up), not
               // lie flat as if holding a tray
               leftHand: [-0.08 * hn.give, -0.60 * hn.reach, 0.80 * hn.reach],
               rightUpperArm: [-1.02 * ua.reach - 0.16 * ua.shove + 0.12 * ua.proud, 0.68 * ua.reach,
                               1.26 - 0.22 * ua.reach - 0.18 * ua.shove, 0.10 * ua.reach],
               rightLowerArm: [0, 1.04 * fa.reach - 0.62 * fa.shove, 0],
               rightHand: [0.08 * hn.give, 0.60 * hn.reach, -0.80 * hn.reach],
             }, side),
             hands: otherHands({ left: mixHand(HANDS.relaxed, HANDS.flat, Math.max(hn.reach, hn.give * 0.7)),
                                 right: mixHand(HANDS.relaxed, HANDS.flat, Math.max(hn.reach * 0.9, hn.give * 0.6)) }, side),
             look: [0.60 * side * ey.turn, -0.05 * ey.eye + 0.06 * ey.give],
             eyes: 0.55 * hp.shove1 + 0.92 * hp.shove2,
             mouth: 0.6 * hp.give + 0.25 * hp.breath,
             face: { focused: 0.6 * ey.eye + 0.3 * ey.coil, effort: Math.max(0.75 * hp.shove1, 0.95 * hp.shove2),
                     shock: 0.95 * Math.min(1, hp.give), surprised: 0.85 * Math.min(1, hp.give),
                     happy: 0.85 * hp.proud, relaxed: 0.2 * hp.proud } };
  }
  if (name === 'pokeIcon') {
    // Something on the desktop catches her eye: eyes, then the head tilts, then she leans in. A finger creeps out,
    // one tiny test tap, a pause with the head tilted the other way, a firmer poke (the icon moves:
    // DESKTOP_BEATS.pokeIcon.fire), the hand snaps back to her chest and her shoulders come up, then a breath out
    // and a giggle. The head and hand trail the body by a few frames.
    const L = length, F = DESKTOP_BEATS.pokeIcon.fire;
    const E = tt => {
      const tap1 = envelope(tt, 1.12, 0.14, 1.30, 0.16), tap2 = envelope(tt, F - 0.18, 0.17, F + 0.02, 0.24);
      const recoil = tt < F ? 0 : overshoot((tt - F) / 0.27) * (1 - smooth((tt - F - 0.55) / 0.40));
      return {
        notice: envelope(tt, 0, 0.30, L - 0.60, 0.50), peer: envelope(tt, 0.12, 0.45, L - 0.60, 0.50),
        inspect: envelope(tt, 0.25, 0.50, F + 0.02, 0.22), finger: envelope(tt, 0.75, 0.40, F + 0.10, 0.55),
        hesitate: envelope(tt, 1.30, 0.22, F - 0.32, 0.26), tap1, tap2, tap: 0.45 * tap1 + tap2, recoil,
        delight: envelope(tt, F + 0.62, 0.30, L - 0.55, 0.40),
        giggle: Math.max(0, Math.sin(Math.PI * (tt - F - 0.80) / 0.22)) * envelope(tt, F + 0.80, 0.05, F + 1.30, 0.12),
      };
    };
    const hp = E(t), sp = E(t - 0.04), ch = E(t - 0.08), hd = E(t - 0.13), ey = E(t + 0.10);
    const sh = E(t - 0.03), ua = E(t - 0.06), fa = E(t - 0.11), hn = E(t - 0.17);
    const on = smooth(t / 0.28) * smooth((L - t) / 0.46);
    return { weight: on, lift: 0, crouch: -0.050 * hp.inspect - 0.016 * hp.tap + 0.010 * hp.recoil - 0.006 * hp.giggle,
             bones: mirrorSide({
               hips: [0, 0.28 * hp.peer, -0.03 * hp.peer + 0.05 * hp.recoil],
               spine: [0.22 * sp.inspect + 0.08 * sp.tap - 0.15 * sp.recoil + 0.03 * sp.giggle, 0.18 * sp.peer, 0.04 * sp.tap],
               chest: [0.14 * ch.inspect + 0.06 * ch.tap - 0.11 * ch.recoil + 0.04 * ch.giggle, 0.14 * ch.peer, 0.03 * ch.tap],
               neck: [0.05 * hd.inspect - 0.07 * hd.recoil, 0.06 * hd.peer, 0],
               head: [0.10 * hd.inspect - 0.13 * hd.recoil + 0.05 * hd.giggle, 0.08 * hd.peer,
                      0.24 * hd.notice * (1 - hd.hesitate) - 0.16 * hd.hesitate - 0.08 * hd.recoil + 0.12 * hd.delight],
               leftShoulder: [0, -0.08 * sh.peer, -0.02 + 0.05 * sh.peer - 0.10 * sh.recoil],
               rightShoulder: [0, 0, 0.05 + 0.10 * sh.recoil],
               leftUpperArm: [-0.88 * ua.finger - 0.24 * ua.tap + 0.30 * ua.recoil, -0.26 * ua.finger,
                              -1.26 + 0.30 * ua.finger + 0.16 * ua.tap - 0.14 * ua.recoil, 0.20 * ua.finger],
               leftLowerArm: [0, -0.86 * fa.finger - 0.24 * fa.inspect + 0.46 * fa.tap - 0.55 * fa.recoil, 0],
               leftHand: [-0.12 * hn.tap + 0.14 * hn.recoil, 0.06 * hn.tap, -0.08],
               rightUpperArm: [0.08 * ua.peer - 0.16 * ua.recoil, 0, 1.26 - 0.06 * ua.peer - 0.12 * ua.recoil, 0.18 * ua.peer],
               rightLowerArm: [0, 0.44 + 0.20 * fa.inspect + 0.30 * fa.recoil, 0],
             }, side),
             hands: otherHands({ left: mixHand(mixHand(HANDS.relaxed, HANDS.point, Math.max(hn.finger, hn.tap)), HANDS.softOpen, Math.min(1, hn.recoil)),
                                 right: mixHand(HANDS.relaxed, HANDS.softOpen, Math.min(1, hn.recoil)) }, side),
             look: [0.54 * side * ey.peer, -0.26 * ey.inspect + 0.08 * ey.recoil],
             mouth: 0.35 * Math.min(1, hd.recoil) + 0.25 * hd.giggle,
             face: { curious: 0.90 * Math.max(hd.inspect, 0.6 * hd.hesitate), surprised: 0.85 * Math.min(1, hd.recoil),
                     happy: 0.85 * hd.delight } };
  }
  if (name === 'peerOver') {
    // Perched on a window's top edge, she leans forward (hips, then spine, chest, head) and lets her chin sink into
    // her right hand, the left palm on the edge. Her head settles a touch past and back, then drifts: she
    // looks down one way, tilts her head over, looks the other way, breathes, and lets out a small sigh before
    // she sits up.
    const L = length;
    const E = tt => ({
      lean: envelope(tt, 0.12, 0.85, L - 0.95, 0.80),
      sink: tt < 0.70 ? 0 : overshoot((tt - 0.70) / 0.55) * (1 - smooth((tt - (L - 0.9)) / 0.6)),
      drift: smooth((tt - 2.0) / 1.2) * (1 - smooth((tt - (L - 1.2)) / 0.8)),
      sigh: envelope(tt, L - 1.55, 0.35, L - 1.05, 0.45),
    });
    const hp = E(t), sp = E(t - 0.06), ch = E(t - 0.11), hd = E(t - 0.18), ey = E(t + 0.12);
    const breath = Math.sin(2 * Math.PI * t / 3.4) * 0.018 * hp.lean;
    const gaze = (-1 + 2 * ey.drift) * ey.lean;               // looks down one way, then over to the other
    const on = smooth(t / 0.45) * smooth((L - t) / 0.65);
    return { weight: on, lift: 0, crouch: -0.024 * hp.lean,
             faceIk: { kind: 'chin', side: 'right', weight: on * hp.lean },
             bones: mirrorSide({
               hips: [0.04 * hp.lean, 0, 0],
               spine: [0.22 * sp.lean + breath - 0.04 * sp.sigh, 0.03 * gaze, 0],
               chest: [0.15 * ch.lean + breath - 0.03 * ch.sigh, 0.04 * gaze, 0],
               neck: [-0.08 * hd.lean + 0.03 * hd.sink, 0, 0],
               head: [-0.14 * hd.lean + 0.05 * hd.sink + 0.03 * hd.sigh, 0.10 * gaze * hd.lean,
                      (0.12 - 0.20 * hd.drift) * hd.lean],
               leftShoulder: [0, -0.06 * sp.lean, -0.04 + 0.03 * sp.sigh],
               rightShoulder: [0, 0.06 * sp.lean, 0.04 - 0.03 * sp.sigh],
               leftUpperArm: [-0.42 * sp.lean, -0.18 * sp.lean, -1.26 + 0.18 * sp.lean, 0.14 * sp.lean],
               leftLowerArm: [0, -1.05 * ch.lean, 0],
               leftHand: [-0.16 * hd.lean, 0, -0.08 * hd.lean],
               rightUpperArm: [-0.62 * sp.lean, 0.34 * sp.lean, 1.26 - 0.20 * sp.lean, 0.18 * sp.lean],
               rightLowerArm: [0, 2.24 * ch.lean, 0],
               rightHand: [-0.12 * hd.lean, 0.24 * hd.lean, 0.06],
             }, side),
             hands: { left: mixHand(HANDS.relaxed, HANDS.ledge, hd.lean), right: mixHand(HANDS.relaxed, HANDS.flat, hd.lean) },
             look: [0.35 * gaze, -0.45 * ey.lean],
             mouth: 0.18 * hd.sigh,
             face: { curious: 0.55 * hd.lean, relaxed: 0.40 * hd.lean + 0.3 * hd.sigh, happy: 0.25 * hd.lean } };
  }
  if (name === 'swayHum') {                      // content at home: gentle anime side-to-side sway with a happy hum
    const on = smooth(t / 0.55) * smooth((length - t) / 0.65);
    const sway = Math.sin(2 * Math.PI * t / 1.9);
    const bob = 0.5 + 0.5 * Math.cos(4 * Math.PI * t / 1.9);
    const arcOut = Math.sin(Math.PI * smooth(t / 0.6)) * (t < 0.65 ? 1 : 0)
                 + Math.sin(Math.PI * smooth((t - (length - 0.7)) / 0.7)) * (t >= length - 0.7 ? 1 : 0);
    return { weight: on, lift: 0.008 * on * bob,
             bones: mirrorSide({
               hips: [0, 0.03 * sway, -0.045 * sway],
               spine: [0.02 * bob, -0.02 * sway, 0.065 * sway],
               chest: [-0.035 * bob, -0.025 * sway, 0.045 * sway],
               neck: [0, 0.02 * sway, 0.04 * sway],
               head: [-0.03 * bob, 0.06 * sway, 0.12 * sway],
               leftShoulder: [0, 0, -0.05 + 0.025 * bob], rightShoulder: [0, 0, 0.05 - 0.025 * bob],
               leftUpperArm: [0.42, 0.04, -1.20 + 0.22 * arcOut, 0.45],
               rightUpperArm: [0.46, -0.05, 1.18 - 0.22 * arcOut, 0.50],
               leftLowerArm: [0, -1.05, 0], rightLowerArm: [0, 1.10, 0],
               leftHand: [0.05, 0.06, -0.08], rightHand: [0.04, -0.06, 0.08],
             }, side),
             hands: { left: HANDS.laced, right: HANDS.loose },
             face: { happy: 0.55 * on, relaxed: 0.25 * on } };
  }
  if (name === 'hairPlay') {                     // WuWa-style graceful hair-strand twirl & soft glance back at you
    const on = smooth(t / 0.45) * smooth((length - t) / 0.65);
    const body = envelope(t, 0.05, 0.72, 3.90, 1.10);
    const arm = envelope(t, 0.22, 0.78, 3.55, 1.15);
    const fore = envelope(t, 0.34, 0.72, 3.72, 1.05);
    const wrist = envelope(t, 0.44, 0.68, 3.85, 0.95);
    const twirl = Math.sin(2 * Math.PI * (t - 1.30) / 1.35) * envelope(t, 1.30, 0.38, 3.15, 0.45);
    const headTilt = envelope(t, 0.30, 0.75, 2.75, 0.85);
    const glanceBack = envelope(t, 2.55, 0.55, 4.05, 0.85);
    const arcOut = Math.sin(Math.PI * smooth((t - 0.22) / 0.78)) * (t < 1.05 ? 1 : 0)
                 + Math.sin(Math.PI * smooth((t - 3.55) / 1.15)) * (t >= 3.55 ? 1 : 0);
    const liftDrag = Math.sin(Math.PI * smooth((t - 0.22) / 0.78)) * (t < 1.05 ? 1 : 0);
    const dropFloat = Math.sin(Math.PI * smooth((t - 3.55) / 1.15)) * (t >= 3.55 ? 1 : 0);
    return { weight: on, lift: 0, shift: -side * 0.016 * body,
             bones: mirrorSide({
               hips: [0, -0.10 * body, -0.04 * body],
               spine: [0.02 * body, -0.06 * body, 0.045 * body],
               chest: [-0.025 * body, -0.08 * body, 0.03 * body],
               neck: [0.03 * headTilt, -0.06 * headTilt, 0.06 * headTilt],
               head: [0.07 * headTilt - 0.03 * glanceBack, -0.14 * headTilt + 0.05 * glanceBack,
                      0.15 * headTilt - 0.04 * glanceBack],
               rightShoulder: [0, -0.05 * arm, 0.06 - 0.07 * arm],
               rightUpperArm: [-0.38 * arm, 0.20 * arm, 1.26 - 0.26 * arm - 0.14 * arcOut, 0.28 * arm],
               rightLowerArm: [0, 0.28 + 1.78 * fore, 0, -0.95 * fore + 0.08 * twirl],
               rightHand: [-0.10 * wrist + 0.14 * twirl + 0.18 * liftDrag - 0.12 * dropFloat,
                           -0.16 * wrist + 0.12 * twirl, 0.14 * wrist + 0.08 * liftDrag],
               leftShoulder: [0, 0.02 * body, -0.06 + 0.025 * body],
               leftUpperArm: [-0.10 * body, 0, -1.22 + 0.08 * body, 0.24],
               leftLowerArm: [0, -0.34 - 0.34 * body, 0, 0.16 + 0.10 * body],
               leftHand: [0.05 + 0.04 * body, 0.05 + 0.03 * body, -0.10 - 0.03 * body],
               // grounded contrapposto: counter-rotate thighs to keep feet planted, soften unloaded right knee
               leftUpperLeg: [-0.02 * body, 0.10 * body, 0.04 * body],
               leftLowerLeg: [0.04 * body, 0, 0], leftFoot: [-0.02 * body, 0, 0],
               rightUpperLeg: [-0.07 * body, 0.10 * body, 0.04 * body],
               rightLowerLeg: [0.14 * body, 0, 0], rightFoot: [-0.07 * body, 0, 0],
             }, side),
             hands: otherHands({
               right: mixHand(HANDS.relaxed, HANDS.hairGrace, fore),
               left: mixHand(HANDS.relaxed, HANDS.softOpen, 0.35 * body),
             }, side),
             look: [side * (-0.36 * headTilt + 0.18 * glanceBack), -0.22 * headTilt + 0.06 * glanceBack],
             face: { relaxed: 0.35 * body, happy: 0.58 * glanceBack + 0.18 * headTilt } };
  }
  if (name === 'cozyClasp') {                    // WuWa-style cozy hands clasped softly at lower waist with gentle sway
    const on = smooth(t / 0.45) * smooth((length - t) / 0.65);
    const hold = envelope(t, 0.20, 0.90, 3.85, 1.15);
    const armL = envelope(t, 0.25, 0.85, 3.85, 1.05);
    const foreL = envelope(t, 0.38, 0.78, 4.00, 0.95);
    const armR = envelope(t, 0.39, 0.85, 3.70, 1.05);
    const foreR = envelope(t, 0.52, 0.78, 3.85, 0.95);
    const arcL = Math.sin(Math.PI * smooth((t - 0.25) / 0.85)) * (t < 1.15 ? 1 : 0)
               + Math.sin(Math.PI * smooth((t - 3.85) / 1.05)) * (t >= 3.85 ? 1 : 0);
    const arcR = Math.sin(Math.PI * smooth((t - 0.39) / 0.85)) * (t < 1.28 ? 1 : 0)
               + Math.sin(Math.PI * smooth((t - 3.70) / 1.05)) * (t >= 3.70 ? 1 : 0);
    const sway = Math.sin(2 * Math.PI * (t - 1.05) / 2.6) * envelope(t, 1.05, 0.55, 3.75, 0.75);
    const swayLag = Math.sin(2 * Math.PI * (t - 1.25) / 2.6) * envelope(t, 1.20, 0.55, 3.85, 0.75);
    const warm = envelope(t, 1.35, 0.55, 3.55, 0.80);
    return { weight: on, lift: 0.004 * warm, shift: side * 0.012 * sway,
             bones: mirrorSide({
               hips: [0, 0.05 * sway, -0.03 * sway],
               spine: [0.025 * hold, -0.03 * sway, 0.04 * sway],
               chest: [-0.02 * hold, -0.03 * sway, 0.035 * sway],
               neck: [0.02 * hold, 0.02 * swayLag, 0.04 * swayLag],
               head: [0.035 * hold, 0.05 * swayLag, 0.11 * swayLag + 0.06 * hold],
               leftShoulder: [0, -0.08 * armL, -0.05 + 0.03 * warm + 0.015 * sway],
               rightShoulder: [0, 0.08 * armR, 0.05 - 0.03 * warm + 0.015 * sway],
               leftUpperArm: [-0.12 * armL, -0.28 * armL, -1.24 + 0.05 * armL + 0.14 * arcL, 0.36 * armL],
               leftLowerArm: [0, -0.34 - 0.96 * foreL - 0.03 * sway, 0, -0.68 * foreL + 0.04 * sway],
               leftHand: [-0.04 * foreL + 0.12 * arcL + 0.03 * swayLag, 0.12 * foreL, -0.08 * foreL - 0.04 * swayLag],
               rightUpperArm: [-0.32 * armR, 0.28 * armR, 1.24 - 0.14 * armR - 0.14 * arcR, 0.46 * armR],
               rightLowerArm: [0, 0.28 + 1.06 * foreR + 0.03 * sway, 0, -0.10 * foreR + 0.04 * sway],
               rightHand: [-0.20 * foreR + 0.12 * arcR - 0.03 * swayLag, -0.14 * foreR, 0.14 * foreR + 0.04 * swayLag],
               // gentle weight transfer across both knees with flat-sole ankle compensation as she sways
               leftUpperLeg: [-0.05 * Math.max(0, -sway) - 0.02 * hold, -0.05 * sway, 0.03 * sway],
               leftLowerLeg: [0.10 * Math.max(0, -sway) + 0.04 * hold, 0, 0],
               leftFoot: [-0.05 * Math.max(0, -sway) - 0.02 * hold, 0, 0],
               rightUpperLeg: [-0.05 * Math.max(0, sway) - 0.02 * hold, -0.05 * sway, 0.03 * sway],
               rightLowerLeg: [0.10 * Math.max(0, sway) + 0.04 * hold, 0, 0],
               rightFoot: [-0.05 * Math.max(0, sway) - 0.02 * hold, 0, 0],
             }, side),
             hands: otherHands({
               left: mixHand(HANDS.relaxed, HANDS.laced, foreL),
               right: mixHand(HANDS.relaxed, HANDS.shy, 0.85 * foreR),
             }, side),
             look: [0.16 * side * swayLag, 0.04 * warm],
             eyes: 0.32 * warm,
             face: { happy: 0.58 * warm, relaxed: 0.48 * hold } };
  }
  if (name === 'daydream') {                     // WuWa-style poised stargaze / breeze-catch with open palm-up float
    const on = smooth(t / 0.48) * smooth((length - t) / 0.72);
    const turn = envelope(t, 0.08, 0.85, 4.30, 1.25);
    const open = envelope(t, 0.18, 0.85, 4.15, 1.20);
    const eyeUp = envelope(t, 0.05, 0.55, 3.75, 0.85);
    const gaze = envelope(t, 0.22, 0.80, 3.85, 1.05);
    const arm = envelope(t, 0.36, 0.90, 3.95, 1.20);
    // Elbow bends early on the lift so the arm never sticks out sideways like a straight plank
    const fore = envelope(t, 0.34, 0.86, 4.10, 1.12);
    const wrist = envelope(t, 0.56, 0.82, 4.22, 1.00);
    const floatWave = Math.sin(2 * Math.PI * (t - 1.40) / 2.2) * envelope(t, 1.40, 0.45, 3.75, 0.65);
    const warm = envelope(t, 2.35, 0.55, 4.35, 0.95);
    const arcOut = Math.sin(Math.PI * smooth((t - 0.36) / 0.90)) * (t < 1.30 ? 1 : 0)
                 + Math.sin(Math.PI * smooth((t - 3.95) / 1.20)) * (t >= 3.95 ? 1 : 0);
    const liftDrag = Math.sin(Math.PI * smooth((t - 0.36) / 0.90)) * (t < 1.30 ? 1 : 0);
    const dropFloat = Math.sin(Math.PI * smooth((t - 3.95) / 1.20)) * (t >= 3.95 ? 1 : 0);
    return { weight: on, lift: 0.005 * open, shift: side * 0.018 * turn,
             bones: mirrorSide({
               hips: [0, 0.16 * turn, -0.035 * turn],
               spine: [-0.03 * open, 0.10 * turn, 0.035 * turn],
               chest: [-0.055 * open, 0.12 * turn, 0.025 * turn],
               neck: [-0.07 * gaze, 0.12 * gaze, -0.04 * gaze],
               head: [-0.16 * gaze, 0.22 * gaze, -0.10 * gaze + 0.06 * warm],
               leftShoulder: [0, -0.06 * arm, -0.06 + 0.035 * arm],
               leftUpperArm: [-0.46 * arm, -0.34 * arm, -1.24 + 0.34 * arm + 0.06 * arcOut, 0.72 * fore],
               leftLowerArm: [0, -0.34 - 1.14 * fore + 0.08 * floatWave, 0, -1.65 * fore - 0.09 * floatWave],
               leftHand: [-0.14 * wrist + 0.10 * floatWave + 0.20 * liftDrag - 0.14 * dropFloat,
                          0.12 * wrist + 0.04 * floatWave, -0.08 * wrist - 0.08 * liftDrag],
               rightShoulder: [0, 0.03 * turn, 0.07 - 0.02 * turn],
               rightUpperArm: [-0.04 * turn, 0, 1.24 - 0.06 * turn, 0.24],
               rightLowerArm: [0, 0.28 + 0.44 * turn, 0, 0.18 - 0.08 * turn],
               rightHand: [0.05 + 0.04 * turn, -0.05 - 0.03 * turn, 0.12 + 0.03 * turn],
               // grounded contrapposto: weight settles into left leg, right knee softens with sole flat
               leftUpperLeg: [-0.02 * turn, -0.16 * turn, 0.035 * turn],
               leftLowerLeg: [0.04 * turn, 0, 0], leftFoot: [-0.02 * turn, 0, 0],
               rightUpperLeg: [-0.075 * turn, -0.16 * turn, 0.035 * turn],
               rightLowerLeg: [0.15 * turn, 0, 0], rightFoot: [-0.075 * turn, 0, 0],
             }, side),
             hands: otherHands({
               left: mixHand(HANDS.relaxed, HANDS.softOpen, fore),
               right: mixHand(HANDS.relaxed, HANDS.softOpen, 0.30 * turn),
             }, side),
             look: [side * (0.68 * eyeUp - 0.12 * warm), 0.56 * eyeUp],
             face: { curious: 0.40 * gaze * (1 - 0.6 * warm), relaxed: 0.36 * open, happy: 0.54 * warm } };
  }
  if (name === 'tailGlance') {                   // WuWa fox-girl idle: graceful 3/4 turn to admire her fox tail with a playful smile
    const on = smooth(t / 0.45) * smooth((length - t) / 0.65);
    const turn = envelope(t, 0.12, 0.72, 2.85, 1.05);
    const tilt = envelope(t, 0.55, 0.55, 2.95, 0.85);
    const arm = envelope(t, 0.28, 0.68, 2.75, 0.95);
    const liftDrag = Math.sin(Math.PI * smooth((t - 0.28) / 0.68)) * (t < 1.00 ? 1 : 0);
    return { weight: on, lift: 0, shift: side * 0.016 * turn,
             bones: mirrorSide({
               hips: [0, 0.24 * turn, -0.045 * turn],
               spine: [0.03 * turn, 0.18 * turn, 0.045 * turn],
               chest: [0.04 * turn, 0.22 * turn, 0.04 * turn],
               neck: [0.02 * turn, 0.18 * turn, 0.05 * tilt],
               head: [0.08 * turn, 0.40 * turn, 0.15 * tilt],
               leftShoulder: [0, -0.05 * arm, -0.05 + 0.03 * arm], rightShoulder: [0, 0.04 * turn, 0.06 + 0.02 * turn],
               leftUpperArm: [-0.14 * arm, -0.14 * arm, -1.20 + 0.10 * arm, 0.32 * arm],
               rightUpperArm: [0.14 * turn, 0, 1.18 - 0.06 * turn, 0.24],
               leftLowerArm: [0, -0.34 - 0.76 * arm, 0, -0.45 * arm], rightLowerArm: [0, 0.28 + 0.36 * turn, 0, 0.18],
               leftHand: [-0.06 * arm + 0.14 * liftDrag, 0.06 * arm, -0.08 * arm - 0.05 * liftDrag],
               rightHand: [0.05 * turn, -0.04 * turn, 0.12],
               // grounded 3/4 turn: thighs counter-rotate cleanly, unloaded knee softens with flat sole
               leftUpperLeg: [-0.02 * turn, -0.24 * turn, 0.045 * turn],
               leftLowerLeg: [0.04 * turn, 0, 0], leftFoot: [-0.02 * turn, 0, 0],
               rightUpperLeg: [-0.075 * turn, -0.24 * turn, 0.045 * turn],
               rightLowerLeg: [0.15 * turn, 0, 0], rightFoot: [-0.075 * turn, 0, 0],
             }, side),
             hands: otherHands({ left: mixHand(HANDS.relaxed, HANDS.softOpen, arm), right: HANDS.relaxed }, side),
             look: [0.85 * side * turn, -0.30 * turn],
             face: { happy: 0.62 * tilt, relaxed: 0.22 * on } };
  }
  if (name === 'fingerFan') {
    // She looks down, brings a loosely closed hand naturally in front of her upper chest with a soft straight wrist,
    // then unfolds her fingers one after another, stretches, and curls back in the same order; elbow down, wrist last.
    const part = (a, b, c, d) => envelope(t, a, b, c, d);
    const eyes = part(0, 0.25, 3.65, 0.65), head = part(0.12, 0.45, 3.8, 0.8);
    const shoulder = part(0.25, 0.5, 3.3, 0.65), arm = part(0.35, 0.6, 3.4, 0.8);
    const elbow = part(0.48, 0.6, 3.5, 0.8), wrist = part(0.7, 0.6, 3.7, 0.85);
    const fan = part(1.25, 0.6, 2.65, 0.65);
    const hand = { curl: HANDS.relaxed.curl.map((v, i) => v + (HANDS.splay.curl[i] - v) * part(1.25 + i * 0.09, 0.55, 2.65 + i * 0.09, 0.65)),
                   spread: 0.15 + 1.45 * fan, thumb: 1 - 0.85 * part(1.55, 0.55, 2.95, 0.65) };
    // Forearm supinates cleanly in front of her upper chest so her palm/fingers face her gaze with a graceful wrist
    const sl = side === 1 ? 'left' : 'right';
    return { weight: part(0, 0.25, 4.5, 0.3), lift: 0,
      weights: { [sl + 'Shoulder']: shoulder, [sl + 'UpperArm']: arm, [sl + 'LowerArm']: elbow, [sl + 'Hand']: wrist },
      bones: mirrorSide({ leftShoulder: [0, 0, -0.07], leftUpperArm: [-0.45, -0.15, -1.1],
        leftLowerArm: [0, -1.25, 0, -1.1], leftHand: [-0.7 + 0.12 * fan, -0.8, -0.8] }, side),
      adds: mirrorSide({ head: [0.16 * head, 0.12 * head, 0.03 * head], neck: [0.06 * head, 0.04 * head, 0],
        chest: [0.025 * part(0.3, 0.6, 3.5, 0.9), 0, 0] }, side),
      hands: otherHands({ left: hand }, side), look: [0.3 * side * eyes, -0.35 * eyes],
      face: { relaxed: 0.28 * part(2, 0.5, 3.8, 0.7) } };
  }
  if (name === 'ankleEase') {
    // On an ordinary ledge she stills her swing, lifts one shin clear, and rolls that ankle twice, the second
    // circle smaller. The toes soften before the shin drops and her ordinary swing returns. Her hips stay put.
    const part = (a, b, c, d) => envelope(t, a, b, c, d);
    const shin = part(0.4, 0.65, 3.85, 0.8), foot = part(0.95, 0.4, 3.5, 0.55);
    const phase = 4 * Math.PI * smooth((t - 1.1) / 2.4);
    const smaller = 1 - 0.38 * smooth((t - 2.3) / 1.2);
    const glance = part(0, 0.4, 2.8, 0.8);
    return { weight: part(0, 0.25, 4.85, 0.35), lift: 0, bones: {},
      calm: part(0, 0.4, 4.65, 0.55),
      adds: mirrorSide({ leftLowerLeg: [-0.26 * shin, 0, 0],
        leftFoot: [0.18 * foot * smaller * Math.cos(phase), 0, 0.12 * foot * smaller * Math.sin(phase)],
        chest: [-0.032 * part(0.15, 0.4, 3.9, 0.9), 0, 0],
        head: [0.13 * part(0.15, 0.45, 2.9, 0.8), 0.04 * glance, 0] }, side),
      look: [0.15 * side * glance, -0.55 * glance] };
  }
  if (name === 'heelLift') {
    // She looks down at one foot, shifts her weight visibly onto the standing leg, lifts that heel cleanly with a
    // subtle balance counter-shift in her shoulders/arms, holds a beat, then sets it softly down.
    const shift = smooth((t - 0.12) / 0.38) * (1 - smooth((t - 1.95) / 0.45));
    const lift = smooth((t - 0.32) / 0.42) * (1 - smooth((t - 1.82) / 0.48));
    const look = smooth(t / 0.3) * (1 - smooth((t - 1.9) / 0.4));
    const angle = 0.295 * lift, foot = side === 1 ? 'left' : 'right';
    return { weight: smooth(t / 0.2) * (1 - smooth((t - 2.2) / 0.3)), lift: 0, bones: {},
      heel: { side: foot, angle, plant: 0.12 * Math.sin(angle), shift: -side },
      adds: mirrorSide({ head: [0.14 * look, 0.05 * look, 0.05 * look], neck: [0.05 * look, 0, 0],
        chest: [0.03 * look, 0.03 * look, 0.042 * shift], hips: [0, 0, -0.055 * shift],
        leftShoulder: [0, 0, -0.025 * lift], rightShoulder: [0, 0, 0.03 * lift],
        leftUpperArm: [-0.04 * lift, 0, 0.06 * lift], rightUpperArm: [0.04 * lift, 0, -0.04 * lift] }, side),
      look: [0.14 * side * look, -0.58 * look],
      face: { relaxed: 0.25 * look } };
  }
  if (name === 'thoughtRelease') {
    // The answer is over: eyes close gently, chin dips in a last trace of concentration, then her chest and shoulders
    // soften cleanly with arms/elbows/wrists relaxing and fingers uncurling into a warm relief smile.
    const part = (a, b, c, d) => envelope(t, a, b, c, d);
    const dip = part(0.15, 0.4, 0.65, 0.65), soften = part(0.5, 0.55, 1.65, 0.9);
    const back = part(0.9, 0.5, 1.5, 0.9), wrist = part(0.7, 0.55, 1.9, 0.85);
    return { weight: part(0, 0.3, 2.45, 0.35), lift: 0, bones: {}, ownBlinks: true,
      eyes: 0.88 * part(0, 0.28, 0.65, 0.55),
      adds: { head: [0.095 * dip - 0.04 * back, 0, 0.05 * side * back], neck: [0.028 * dip, 0, 0],
        chest: [0.04 * soften, 0, 0], spine: [0.024 * soften, 0, 0],
        leftShoulder: [0, 0, -0.06 * soften], rightShoulder: [0, 0, 0.06 * soften],
        leftUpperArm: [0, 0, 0.042 * soften], rightUpperArm: [0, 0, -0.042 * soften],
        leftLowerArm: [0, 0.07 * soften, 0], rightLowerArm: [0, -0.07 * soften, 0],
        leftHand: [0.09 * wrist, 0, 0], rightHand: [0.09 * wrist, 0, 0] },
      hands: { left: mixHand(HANDS.relaxed, HANDS.softOpen, 0.38 * wrist), right: mixHand(HANDS.relaxed, HANDS.softOpen, 0.32 * wrist) },
      face: { relaxed: 0.48 * soften, happy: 0.30 * part(1.1, 0.5, 2.2, 0.6) } };
  }
  if (name === 'brushSleeve') {                  // a speck on her sleeve: she looks, lifts the arm, brushes it off twice
    // Eyes down on her forearm and her head after them; that arm comes up in front of her, elbow bent; the other
    // hand comes over, its elbow leading, and brushes along the sleeve toward the wrist: a long stroke, a little lift
    // back, a shorter one; the brushing arm goes down while she still looks; then the sleeve arm, and her head
    // comes up last. The brushing hand is put on the sleeve by IK (`ik`: which hand, how far along the other
    // forearm from elbow to wrist, how far above it, and its weight), so it fits her own arms.
    const L = GESTURES.brushSleeve, sl = side === 1 ? 'left' : 'right';
    const look = smooth(t / 0.35) * (1 - smooth((t - 2.9) / 0.6));
    const lift = smooth((t - 0.25) / 0.6) * (1 - smooth((t - 2.65) / 0.85));
    const reach = smooth((t - 0.7) / 0.55) * (1 - smooth((t - 2.05) / 0.6));
    // along the sleeve: in to the elbow, a stroke out, back a little (lifting), a shorter stroke out
    const stroke1 = smooth((t - 1.25) / 0.3), back = smooth((t - 1.55) / 0.25), stroke2 = smooth((t - 1.8) / 0.25);
    const along = 0.22 + 0.60 * stroke1 - 0.45 * back + 0.42 * stroke2;
    const above = 0.008 + 0.022 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 1.55) / 0.25))) + 0.020 * (1 - smooth((t - 0.95) / 0.3));
    return { weight: smooth(t / 0.2) * smooth((L - t) / 0.4), lift: 0,
             // (the sleeve arm and her head each keep their own time; her head turns toward that arm, as in checkWrist)
             weights: { [sl + 'Shoulder']: lift, [sl + 'UpperArm']: lift, [sl + 'LowerArm']: lift, [sl + 'Hand']: lift,
                        head: look, neck: look, chest: look, spine: look },
             bones: mirrorSide({ leftUpperArm: [-0.35, -0.35, -1.25], leftLowerArm: [0, -1.35, 0], leftHand: [0.04, -0.25, -0.10],
                                 spine: [0.03, 0, 0], chest: [0.04, 0.06, 0], neck: [0.1, 0.08, 0], head: [0.24, 0.16, 0.05] }, side),
             ik: { hand: sl === 'left' ? 'right' : 'left', sleeve: sl, along, above, weight: reach, weights: armEntry(t - 0.7, 0.55) },
             hands: otherHands({ right: mixHand(HANDS.relaxed, HANDS.flat, reach) }, side),
             look: [0.35 * side * look, -0.55 * look],
             face: { relaxed: 0.25 * smooth((t - 2.2) / 0.4) * smooth((L - t) / 0.5) } };
  }
  if (name === 'brace') {                        // a window came up right beside her: she flinches away, then looks
    // `side` is her side the window is on (1: her right). Eyes there first, with a blink; her near shoulder comes up
    // and her chest pulls back and away; the near arm draws in quickly to guard her upper chest, the open hand a
    // moment behind, while her far shoulder/arm counter-flinch subtly; then she relaxes with an "oh, it's only you" smile.
    const L = GESTURES.brace;
    const flinch = smooth((t - 0.05) / 0.12) * (1 - smooth((t - 0.78) / 0.65));
    const arm = smooth((t - 0.08) / 0.22) * (1 - smooth((t - 0.82) / 0.60));
    const hand = smooth((t - 0.18) / 0.20) * (1 - smooth((t - 1.2) / 0.6));
    const eyes = smooth(t / 0.1) * (1 - smooth((t - 1.2) / 0.6));
    const near = side === 1 ? 'right' : 'left', far = side === 1 ? 'left' : 'right';
    return { weight: smooth(t / 0.06) * smooth((L - t) / 0.3), lift: 0.005 * flinch,
             weights: { [near + 'Shoulder']: flinch, [near + 'UpperArm']: arm, [near + 'LowerArm']: arm, [near + 'Hand']: hand,
                        [far + 'Shoulder']: flinch * 0.7 },
             bones: mirrorSide({ rightShoulder: [0, 0, -0.14], rightUpperArm: [-0.55, 0.4, 1.2], rightLowerArm: [0, 1.7, 0],
                                 rightHand: [0, 0, 0.25], leftShoulder: [0, 0, 0.05] }, side),
             adds: mirrorSide({ spine: [-0.035 * flinch, 0, -0.035 * flinch], chest: [-0.075 * flinch, 0, -0.06 * flinch],
                                neck: [-0.045 * flinch, 0, -0.025 * flinch], head: [-0.085 * flinch, 0, -0.045 * flinch],
                                leftUpperArm: [-0.08 * flinch, 0, 0.06 * flinch], leftLowerArm: [0, -0.24 * flinch, 0] }, side),
             hands: otherHands({ right: mixHand(HANDS.relaxed, { curl: [0.15, 0.2, 0.25, 0.35], spread: 0.35, thumb: 0.4 }, hand),
                                 left: mixHand(HANDS.relaxed, HANDS.softOpen, 0.4 * flinch) }, side),
             eyes: Math.max(0, 1 - Math.abs(t - 0.06) / 0.06),             // a blink as her eyes jump to it
             look: [-0.75 * side * eyes, 0.05 * eyes],                       // (screen x: her right is your left)
             face: { surprised: 0.68 * flinch, happy: 0.35 * smooth((t - 1.1) / 0.3) * smooth((L - t) / 0.4) } };
  }
  if (name === 'neckEase') {
    // A slow release of tension: brief opposite anticipation, near shoulder drops first while ear eases toward it,
    // opposite shoulder softens a beat later, then chin rolls gently down and back up.
    const hold = smooth(t / 0.65) * smooth((length - t) / 0.85);
    const anti = Math.sin(Math.PI * Math.min(1, Math.max(0, t / 0.40))) * 0.035;
    const tilt = smooth((t - 0.35) / 0.95) * (1 - smooth((t - 2.6) / 1.25));
    const release = smooth((t - 2.2) / 0.7) * smooth((length - t) / 1.1);
    const shoulder = smooth(t / 0.6) * (1 - smooth((t - 1.5) / 1.2));
    const farSh = smooth((t - 0.22) / 0.65) * (1 - smooth((t - 2.0) / 1.1));
    return { weight: hold, lift: 0,
      bones: mirrorSide({ rightShoulder: [0, 0, 0.06 - 0.13 * shoulder],
        leftShoulder: [0, 0, -0.06 + 0.04 * farSh],
        neck: [0.045 * release, 0.03 * tilt, -0.10 * tilt + 0.5 * anti],
        head: [0.11 * release, 0.07 * tilt, -0.26 * tilt + anti],
        chest: [0.025 * release, 0, 0.032 * tilt] }, side),
      look: [0.14 * side * tilt, -0.16 * release],
      eyes: 0.52 * tilt, face: { relaxed: 0.42 * tilt * hold } };
  }
  if (name === 'quietGlance') {
    // Eyes lead to the side before her head, neck and chest follow in order; she returns to you with a warm smile.
    const hold = smooth(t / 0.6) * smooth((length - t) / 0.9);
    const gaze = smooth(t / 0.38) * (1 - smooth((t - 2.15) / 0.55));
    const turnH = smooth((t - 0.16) / 0.80) * (1 - smooth((t - 2.4) / 0.90));
    const turnN = smooth((t - 0.24) / 0.85) * (1 - smooth((t - 2.45) / 0.92));
    const turnC = smooth((t - 0.34) / 0.90) * (1 - smooth((t - 2.50) / 0.95));
    const smile = smooth((t - 2.65) / 0.55) * smooth((length - t) / 0.9);
    return { weight: hold, lift: 0,
      bones: mirrorSide({ neck: [0.015 * turnN, 0.09 * turnN, 0.02 * smile],
        head: [0.032 * turnH - 0.028 * smile, 0.26 * turnH, 0.085 * smile],
        chest: [0, 0.055 * turnC, 0.015 * smile],
        leftShoulder: [0, 0, -0.055 - 0.022 * turnC], rightShoulder: [0, 0, 0.065 - 0.018 * smile] }, side),
      look: [0.68 * side * gaze, 0.08 * gaze],
      face: { happy: 0.42 * smile, relaxed: 0.16 * hold } };
  }
  if (name === 'wave') {
    // A real wave: anticipation dip, upper arm lifts & twists outward while elbow folds to cheek height (never
    // overhead), lively tapering swings with wrist & finger trail, and on release the upper arm lowers FIRST while
    // the elbow stays bent so her arm never sticks straight out sideways.
    const rise = t / 0.85, fall = (t - (length - 0.82)) / 0.82;
    const raised = windUp(rise) * (1 - smooth(fall / 0.68));
    // Twist & elbow stay folded longer on fall so the forearm lowers tucked close instead of sticking out straight
    const turned = smooth(rise / 0.72) * (1 - smooth((fall - 0.26) / 0.66));
    const bent = smooth((rise - 0.08) / 0.64) * (1 - smooth((fall - 0.30) / 0.64));
    const taper = 1.12 - 0.32 * smooth((t - 1.0) / 1.1);
    const swing = smooth((t - 0.55) / 0.34) * smooth((length - 0.76 - t) / 0.36) * taper;
    const beat = 2 * Math.PI * 1.95 * (t - 0.6);
    const bodySway = 0.024 * swing * Math.sin(beat - 0.5);
    const liftDrag = Math.sin(Math.PI * smooth(rise)) * (t < 0.90 ? 1 : 0);
    return { weight: smooth(t / 0.16) * smooth((length - t) / 0.16), lift: 0,
             bones: { rightShoulder: [0, 0, 0.07 - 0.13 * raised],
                      leftShoulder: [0, 0, -0.065 - 0.035 * raised],
                      leftUpperArm: [0.04 - 0.08 * raised, 0, -1.22 - 0.04 * bodySway, 0.16],
                      leftLowerArm: [0, -0.38 - 0.16 * raised, 0, 0.16 + 0.06 * raised],
                      leftHand: [0.05 + 0.03 * raised, 0.04 + 0.02 * raised, -0.10],
                      rightUpperArm: [0.06 * (1 - raised) - 0.34 * raised, 0.56 * raised, 1.3 - 0.80 * raised, -Math.PI / 2 * turned],
                      rightLowerArm: [0, 0.3 + 1.50 * bent + 0.32 * swing * Math.sin(beat), 0, 0.12 * swing * Math.cos(beat - 0.5)],
                      rightHand: [0.04 + 0.14 * liftDrag + 0.05 * swing * Math.cos(beat - 1.1),
                                  0.04 * swing * Math.sin(beat - 1.0),
                                  0.14 * (1 - bent) + 0.30 * swing * Math.sin(beat - 0.9)],
                      hips: [0, 0, -0.024 * raised - 0.35 * bodySway],
                      chest: [0, 0, 0.05 * raised + bodySway], spine: [0, -0.035 * raised, 0.03 * raised + 0.5 * bodySway],
                      head: [0, 0, 0.095 * raised + 0.7 * bodySway] },
             hands: { right: mixHand(HANDS.relaxed, { ...HANDS.open,
               curl: HANDS.open.curl.map(c => c + 0.3 * swing * Math.sin(beat - 1.7)),
               joints: HANDS.open.joints.map((v, k) => v + (0.16 + 0.10 * (k % 3)) * swing * Math.sin(beat - 1.5 - 0.18 * (k % 3))) }, bent) },
             face: { happy: 0.62 * raised } };
  }
  // into it with a small wind-up the other way, a touch too far, and settled; out of it gently, slowing all the way
  const inOut = windUp(t / 0.7) * (1 - (1 - smooth((length - t) / 0.6)) ** 2);
  if (name === 'stretch') {                      // both arms rise with soft elbows, peak in a lively arch, then exhale & drop
    const reachL = smooth(t / 0.95) * smooth((length - t) / 0.9);
    const reachR = smooth((t - 0.08) / 0.95) * smooth((length - 0.04 - t) / 0.9);
    const reach = 0.5 * (reachL + reachR);
    const peak = smooth((t - 0.75) / 0.45) * (1 - smooth((t - 1.75) / 0.45));
    const exhale = smooth((t - 1.95) / 0.35) * smooth((length - t) / 0.45);
    return { weight: smooth(t / 0.35) * smooth((length - t) / 0.45), lift: 0.014 * peak,
             weights: { leftUpperArm: reachL, leftLowerArm: reachL, leftHand: reachL, leftShoulder: reachL,
                        rightUpperArm: reachR, rightLowerArm: reachR, rightHand: reachR, rightShoulder: reachR },
             bones: { leftShoulder: [0, 0, -0.06 + 0.16 * peak - 0.05 * exhale], rightShoulder: [0, 0, 0.06 - 0.16 * peak + 0.05 * exhale],
                      leftUpperArm: [-2.68 - 0.08 * peak, 0, -1.08 - 0.06 * peak, -0.20 * peak],
                      rightUpperArm: [-2.68 - 0.08 * peak, 0, 1.08 + 0.06 * peak, -0.20 * peak],
                      leftLowerArm: [0, -0.75 + 0.48 * peak, 0], rightLowerArm: [0, 0.75 - 0.48 * peak, 0],
                      leftHand: [-0.22 * peak, 0, 0], rightHand: [-0.22 * peak, 0, 0],
                      spine: [-0.10 * peak + 0.04 * exhale, 0, 0.025 * Math.sin(t * 2.5) * peak],
                      chest: [-0.10 * peak + 0.05 * exhale, 0, -0.02 * Math.sin(t * 2.5) * peak],
                      head: [-0.14 * peak + 0.07 * exhale, 0, 0.04 * peak] },
             hands: { left: mixHand(HANDS.relaxed, HANDS.splay, peak), right: mixHand(HANDS.relaxed, HANDS.splay, peak) },
             face: { relaxed: 0.45 * exhale + 0.2 * peak } };
  }
  if (name === 'shoulderRoll') {                 // staggered circular shoulder roll (no A-pose flare!), then neck ease
    const upL = Math.sin(Math.PI * smooth(t / 1.05));
    const upR = Math.sin(Math.PI * smooth((t - 0.16) / 1.05));
    const backL = Math.sin(Math.PI * smooth((t - 0.35) / 0.95));
    const backR = Math.sin(Math.PI * smooth((t - 0.50) / 0.95));
    const tilt = Math.sin(2 * Math.PI * smooth((t - 0.95) / 1.55));
    return { weight: inOut, lift: 0,
             bones: { leftShoulder: [0.04 * upL - 0.05 * backL, -0.08 * backL, -0.055 + 0.125 * upL - 0.035 * backL],
                      rightShoulder: [0.04 * upR - 0.05 * backR, 0.08 * backR, 0.065 - 0.120 * upR + 0.035 * backR],
                      chest: [-0.04 * (0.5 * upL + 0.5 * upR), 0, 0.015 * (upL - upR)],
                      neck: [0.025, 0, 0.14 * tilt * side], head: [0.04, 0, 0.21 * tilt * side] },
             face: { relaxed: 0.35 * smooth((t - 0.7) / 0.5) * smooth((length - t) / 0.6) } };
  }
  if (name === 'yawn') {                         // a hand up to her mouth, head back, eyes shut... and she sags gently
    const up = windUp(t / 0.9) * (1 - smooth((t - (length - 1.0)) / 1.0));
    const wide = smooth((t - 0.7) / 0.6) * (1 - smooth((t - 2.3) / 0.5));       // the yawn itself
    const sag = smooth((t - 2.3) / 0.5) * smooth((length - t) / 0.6);
    const fSide = side === 1 ? 'right' : 'left';
    const ikW = smooth((t - 0.14) / 0.62) * (1 - smooth((t - 2.40) / 0.80));
    const arcOut = Math.sin(Math.PI * smooth(t / 0.75)) * (t < 0.80 ? 1 : 0)
                 + Math.sin(Math.PI * smooth((t - 2.45) / 0.95)) * (t >= 2.45 ? 1 : 0);
    return { weight: up, lift: 0.006 * wide,
             faceIk: { kind: 'mouth', side: fSide, weight: ikW },
             bones: mirrorSide({ rightShoulder: [0, 0, 0.06 - 0.08 * wide], leftShoulder: [0, 0, -0.055 + 0.06 * wide],
                      rightUpperArm: [-0.56, 0.44, 0.96 - 0.18 * arcOut, -0.06], rightLowerArm: [0, 2.18, 0, 0.18], rightHand: [-0.62, -0.10, 0.24],
                      chest: [-0.09 * wide + 0.045 * sag, 0, 0], spine: [-0.035 * wide + 0.035 * sag, 0, 0],
                      neck: [-0.045 * wide + 0.035 * sag, 0, 0], head: [-0.10 * wide + 0.08 * sag, 0.11, -0.04] }, side),
             hands: otherHands({ right: HANDS.flat, left: mixHand(HANDS.relaxed, HANDS.loose, wide) }, side),
             mouth: 0.85 * wide, eyes: smooth((t - 0.8) / 0.35) * (1 - smooth((t - 2.5) / 0.4)),
             face: { relaxed: 0.6 * sag } };
  }
  if (name === 'tuckHair') {                    // a strand of hair brushed back behind her ear, head yielding into her hand
    const up = smooth((t - 0.12) / 0.75) * (1 - smooth((t - 1.85) / 0.95));
    const fold = smooth((t - 0.28) / 0.55);                                  // the forearm folds up after the elbow
    const sweep = smooth((t - 0.9) / 0.5);                                   // temple -> behind her ear
    const yield_ = smooth(t / 0.3) * (1 - smooth((t - 1.75) / 0.9));         // her head leaning toward the hand
    const lean = sweep * (1 - smooth((t - 1.6) / 0.7));                      // and further into it during the sweep
    const mix = (a, b) => a + (b - a) * sweep;
    const tuck = smooth((t - 0.95) / 0.35) * (1 - smooth((t - 2.0) / 0.9));  // fingers hooking the strand, then letting go
    const lead = smooth(t / 0.25) * (1 - smooth((t - 1.85) / 0.95));
    const fSide = side === 1 ? 'right' : 'left';
    const ikW = smooth((t - 0.36) / 0.54) * (1 - smooth((t - 1.70) / 0.68));
    // Smooth outward clearance arc on rise & drop so her forearm swings cleanly OUTSIDE her hip/cheek (zero hip clip)
    const arcOut = Math.sin(Math.PI * smooth((t - 0.10) / 0.78)) * (t < 0.92 ? 1 : 0)
                 + Math.sin(Math.PI * smooth((t - 1.75) / 1.05)) * (t >= 1.75 ? 1 : 0);
    return { weight: up, lift: 0, weights: { head: lead, neck: lead, chest: lead },
             faceIk: { kind: 'temple', side: fSide, sweep, weight: ikW },
             bones: mirrorSide({
               rightShoulder: [0, 0, 0.06 - 0.08 * up],
               rightUpperArm: [mix(-0.92, -0.80), mix(0.32, 0.40) * (1 - 0.65 * arcOut), mix(0.84, 0.80) - 0.24 * arcOut, mix(0.24, 0.10)],
               rightLowerArm: [0, 1.60 + 0.78 * fold, 0, -1.15],
               rightHand: [mix(-0.08, 0.06), -0.18, mix(0.14, 0.10)],
               chest: [0, -0.03 * lean, 0.02 * yield_],
               neck: [0.02 * yield_, -0.04 * lean, 0.05 * yield_ + 0.03 * lean],
               head: [0.04 * yield_, -0.09 * lean, 0.09 * yield_ + 0.06 * lean] }, side),
             hands: otherHands({ right: mixHand(HANDS.relaxed, mixHand({ curl: [0.16, 0.19, 0.58, 0.82], spread: -0.04, thumb: 0.92 },
                                                                    { curl: [0.20, 0.23, 0.72, 0.96], spread: -0.08, thumb: 1.02 }, tuck),
                                                smooth((t - 0.2) / 0.5) * (1 - smooth((t - 2.3) / 0.6))) }, side),
             look: [-0.25 * side * yield_, -0.15 * yield_ * (1 - sweep)],
             face: { happy: 0.35 * smooth((t - 1.35) / 0.35) * smooth((GESTURES.tuckHair - t) / 0.7) } };
  }
  if (name === 'doze') {                         // late at night: she nods off gently, catches herself once, then jerks awake
    const L = GESTURES.doze, WAKE = 2.7;
    const on = smooth(t / 0.5) * smooth((L - t) / 0.8);
    const sinking = smooth(t / WAKE) ** 1.4 - 0.16 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 1.25) / 0.55)));
    const part = late => t < WAKE ? sinking : sinking * (1 - overshoot((t - WAKE - late) / 0.28));
    const chest = part(0), neck = part(0.05), head = part(0.1);
    const shR = part(0.12);
    const awake = smooth((t - WAKE) / 0.12);
    const blink = x => Math.max(0, 1 - Math.abs(t - x) / 0.07);              // two quick blinks after waking
    const shake = smooth((t - WAKE - 0.4) / 0.2) * Math.exp(-3 * Math.max(0, t - WAKE - 0.5)) * Math.sin(2 * Math.PI * 2.4 * (t - WAKE - 0.4));
    return { weight: on, lift: 0, ownBlinks: true, bones: {},
             calm: smooth(t / 0.55) * (1 - smooth((t - WAKE - 0.35) / 0.85)),
             adds: { spine: [0.028 * chest, 0, 0], chest: [0.068 * chest, 0, 0],
                      leftShoulder: [0, 0, -0.045 * chest], rightShoulder: [0, 0, 0.042 * shR],     // shoulders slack slightly staggered
                      neck: [0.135 * neck, 0.04 * shake, 0], head: [0.315 * head, 0.13 * shake, 0.06 * head] },
             eyes: Math.max(t < WAKE ? smooth((t - 0.3) / 1.9) : 1 - awake, blink(WAKE + 0.35), blink(WAKE + 0.6)),
             alert: awake * (1 - smooth((t - WAKE - 1.2) / 1.0)),          // wide awake a moment: no heavy lids
             look: [0, -0.28 * (t < WAKE ? sinking : 1 - awake)],
             face: { relaxed: 0.6 * (t < WAKE ? sinking : 1 - awake), happy: 0.36 * smooth((t - WAKE - 0.7) / 0.4) * smooth((L - t) / 0.6) } };
  }
  if (name === 'almostSneeze') {                 // a sneeze coming... coming... and it doesn't
    // She goes still, chin lifts & chest fills as eyes squint and a cupped hand hovers right under her nose via
    // shared faceHandIK('nose') (zero head clip); a second breath in; a frozen tremble beat; relief exhale & smile.
    const L = GESTURES.almostSneeze;
    const up = smooth((t - 0.15) / 0.7) * (1 - smooth((t - 2.05) / 0.95));
    const lead = smooth(t / 0.3) * (1 - smooth((t - 2.3) / 1.0));
    const breath = 0.72 * smooth((t - 0.25) / 0.6) + 0.28 * smooth((t - 1.05) / 0.25);
    const held = breath * (1 - smooth((t - 1.65) / 0.45));
    const relief = smooth((t - 1.75) / 0.4) * (1 - smooth((t - 2.6) / 0.8));
    const tremble = smooth((t - 1.3) / 0.1) * (1 - smooth((t - 1.6) / 0.1)) * Math.sin(2 * Math.PI * 9 * t);
    const trail = smooth((t - 2.1) / 0.4) * (1 - smooth((t - 2.6) / 0.5));
    const fSide = side === 1 ? 'right' : 'left';
    const ikW = smooth((t - 0.12) / 0.52) * (1 - smooth((t - 2.15) / 0.80));
    return { weight: up, lift: 0.005 * held, weights: { head: lead, neck: lead, chest: lead, spine: lead },
             faceIk: { kind: 'nose', side: fSide, weight: ikW },
             bones: mirrorSide({ rightShoulder: [0, 0, -0.05 * held], leftShoulder: [0, 0, 0.05 * held],
                      rightUpperArm: [-0.90, 0.52, 1.25, -0.06], rightLowerArm: [0, 2.4, 0, 0.20],
                      rightHand: [-0.52 + 0.40 * trail, -0.08, 0.28],
                      spine: [-0.03 * held + 0.03 * relief, 0, 0], chest: [-0.075 * held + 0.05 * relief, 0, 0],
                      neck: [-0.09 * held + 0.03 * relief, 0, 0], head: [-0.25 * held + 0.06 * relief + 0.012 * tremble, 0.08 * held, 0] }, side),
             hands: otherHands({ right: mixHand(HANDS.relaxed, { curl: [0.45, 0.5, 0.6, 0.75], spread: 0, thumb: 1.1 },
                                                smooth((t - 0.2) / 0.5) * (1 - smooth((t - 2.6) / 0.8))) }, side),
             eyes: 0.82 * held, mouth: 0.24 * held,
             look: [0, 0.22 * held],
             face: { relaxed: 0.5 * relief, happy: 0.35 * smooth((t - 2.0) / 0.4) * smooth((L - t) / 0.7) } };
  }
  if (name === 'crossAnkles') {                  // sitting on a window: she crosses her ankles cleanly, wiggles toes, uncrosses
    const L = GESTURES.crossAnkles, OUT = L - 1.2;
    const c = smooth((t - 0.3) / 0.7) * (1 - smooth((t - OUT) / 0.8));
    const toes = smooth((t - 0.4) / 0.7) * (1 - smooth((t - OUT - 0.1) / 0.8));
    const clear = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.3) / 0.7))) + Math.sin(Math.PI * Math.min(1, Math.max(0, (t - OUT) / 0.8)));
    const wiggle = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 3.6) / 0.6)));
    const brace = Math.sin(Math.PI * Math.min(1, Math.max(0, t / 0.6))) + Math.sin(Math.PI * Math.min(1, Math.max(0, (t - OUT + 0.1) / 0.6)));
    return { weight: smooth(t / 0.2) * smooth((L - t) / 0.2), lift: 0, bones: {},
             calm: smooth(t / 0.5) * (1 - smooth((t - L + 0.4) / 0.4)),
             adds: mirrorSide({ leftUpperLeg: [-0.06 * c - 0.09 * clear, 0.28 * c, -0.07 * c],
                                leftLowerLeg: [-0.16 * c, 0, 0], leftFoot: [0.14 * toes + 0.16 * wiggle, 0, 0.04 * wiggle],
                                chest: [-0.035 * brace, 0, 0] }, side) };
  }
  if (name === 'checkWrist') {                   // forearm raised gently & rotated toward her gaze, "oh!", clean return
    const up = windUp(t / 0.8) * (1 - smooth((t - (length - 0.8)) / 0.8));
    const read = smooth((t - 0.5) / 0.4) * (1 - smooth((t - 2.0) / 0.35));
    const oh = smooth((t - 2.0) / 0.25) * smooth((length - t) / 0.6);
    const arcOut = Math.sin(Math.PI * smooth(t / 0.75)) * (t < 0.80 ? 1 : 0)
                 + Math.sin(Math.PI * smooth((t - 2.55) / 0.80)) * (t >= 2.55 ? 1 : 0);
    return { weight: up, lift: 0,
             bones: mirrorSide({ leftShoulder: [0, 0, -0.025], leftUpperArm: [-0.46, -0.06, -1.02 + 0.18 * arcOut, 0.68], leftLowerArm: [0, -1.48, 0, -1.05],
                      leftHand: [-0.08, -0.12 + 0.22 * read, 0.12],
                      spine: [0.025 * read, 0, 0], chest: [0.035 * read, 0.045 * read, 0],
                      neck: [0.09 * read, 0.07 * read, 0], head: [0.22 * read - 0.06 * oh, 0.14 * read, 0.07 * oh] }, side),
             hands: otherHands({ left: HANDS.relaxed }, side),
             look: [0.28 * side * read, -0.62 * read + 0.06 * oh], face: { surprised: 0.18 * smooth((t - 1.95) / 0.12) * (1 - smooth((t - 2.15) / 0.22)), happy: 0.38 * oh } };
  }
  if (name === 'shakeOut') {                     // loosens up: staggered shoulder roll, lively asymmetric wrist/finger whip
    const on = smooth(t / 0.38) * smooth((length - t) / 0.5);
    const shrugL = Math.sin(Math.PI * smooth(t / 0.82));
    const shrugR = Math.sin(Math.PI * smooth((t - 0.09) / 0.82));
    const loose = smooth((t - 0.50) / 0.25) * Math.exp(-1.25 * Math.max(0, t - 0.85));
    const flap = (speed, late) => loose * Math.sin(2 * Math.PI * speed * t + late);
    return { weight: on, lift: 0.005 * (0.5 * shrugL + 0.5 * shrugR),
             bones: { leftShoulder: [0, 0, -0.055 + 0.13 * shrugL], rightShoulder: [0, 0, 0.065 - 0.12 * shrugR],
                      leftUpperArm: [-0.18 + 0.08 * flap(2.6, 0), 0, -1.10, 0.42], rightUpperArm: [-0.22 + 0.07 * flap(2.3, 1.1), 0, 1.08, 0.46],
                      leftLowerArm: [0, -0.98 - 0.26 * flap(5.3, 0.6), 0, -0.40], rightLowerArm: [0, 1.06 + 0.24 * flap(4.7, 2.0), 0, -0.36],
                      leftHand: [0.58 * flap(5.3, -0.5), 0.14 * flap(5.3, 0.2), -0.14], rightHand: [0.52 * flap(4.7, 0.9), -0.14 * flap(4.7, 1.5), 0.14],
                      chest: [-0.035 * shrugL, 0.03 * flap(2.6, 0), 0], neck: [0, 0, 0.05 * flap(1.3, 0)],
                      head: [0.03 * shrugR, 0, 0.10 * flap(1.3, -0.5)] },
             hands: { left: { curl: HANDS.relaxed.curl.map(c => 0.7 * c + 0.65 * flap(5.3, -1.4)), spread: 0.42, thumb: 0.65 },
                      right: { curl: HANDS.relaxed.curl.map(c => 0.72 * c + 0.60 * flap(4.7, 0)), spread: 0.36, thumb: 0.70 } } };
  }
  if (name === 'sideStretch') {                  // one arm arcs smoothly overhead with a soft elbow curve, hip out opposite
    const reach = windUp(t / 1.1) * (1 - (1 - smooth((length - t) / 0.95)) ** 2);
    const lean = smooth((t - 0.65) / 0.85) * smooth((length - 0.6 - t) / 0.8);
    // Keep elbow gently bent throughout the overhead arc so the arm curves over her head instead of pointing like a stick
    return { weight: reach, lift: 0.006 * Math.max(0, lean),
             bones: mirrorSide({ rightUpperArm: [-2.42, 0.14, 0.80, -0.32], rightLowerArm: [0, 1.15, 0, -0.20], rightHand: [-0.15, 0, 0.15],
                      rightShoulder: [0, 0, -0.12],
                      leftUpperArm: [0.04, 0, -1.24, 0.20], leftLowerArm: [0, -0.45, 0],
                      hips: [0, 0, 0.10 * lean], spine: [0, 0, -0.22 * lean], chest: [0, 0, -0.22 * lean],
                      neck: [0, 0, -0.06 * lean], head: [-0.05, 0, -0.12 * lean],
                      leftUpperLeg: [0, 0, -0.10 * lean], rightUpperLeg: [0, 0, -0.10 * lean] }, side),
             hands: otherHands({ right: mixHand(HANDS.relaxed, HANDS.splay, Math.max(0, lean)) }, side),
             face: { relaxed: 0.5 * Math.max(0, lean) } };
  }
  if (name === 'showCard') {                     // a test coming up: staggered gentle lift, proud tiny tilt, looks at you
    const hold = smooth(t / 0.7) * smooth((length - t) / 0.7);
    const holdL = smooth(t / 0.66) * smooth((length - t) / 0.72);
    const holdR = smooth((t - 0.09) / 0.68) * smooth((length - 0.04 - t) / 0.72);
    const card = smooth((t - 0.25) / 0.65) * smooth((4.4 - t) / 0.7);
    const proud = Math.sin(Math.PI * smooth((t - 0.8) / 1.4)) * 0.025;
    return { weight: hold, lift: 0, card,
             weights: { leftUpperArm: holdL, leftLowerArm: holdL, leftHand: holdL,
                        rightUpperArm: holdR, rightLowerArm: holdR, rightHand: holdR },
             bones: { leftUpperArm: [-0.2, 0.075, -1.15, 0.225], rightUpperArm: [-0.125, 0.075, 1.15, 0.075],
                      leftLowerArm: [0, -1.566, 0], rightLowerArm: [0, 1.491, 0],
                      leftHand: [0.04, 0.04, -0.04], rightHand: [-0.02, -0.04, 0.04],
                      chest: [0.04 - proud, 0, 0.02 * hold], head: [0.03 - proud, 0, 0.11 * hold] },
             hands: { left: HANDS.pinch, right: mixHand(HANDS.pinch, HANDS.loose, 0.18) },
             look: [0, 0.05], face: { happy: 0.6 * hold } };
  }
  if (name === 'umbrella') {                     // rain coming: an umbrella from behind her back, snapped open
    return umbrellaMotion(t, length);
  }
  if (name === 'tugJacket') {                    // looks down and straightens her hoodie hem with two staggered tugs
    const tug1 = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.65) / 0.45)));
    const tug2 = 0.75 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 1.18) / 0.42)));
    const tugL = tug1 + tug2;
    const tugR = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.73) / 0.45)))
               + 0.72 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 1.25) / 0.42)));
    const look = smooth(t / 0.35) * smooth((length - 0.15 - t) / 0.55);
    return { weight: inOut, lift: 0,
             bones: { leftShoulder: [0, 0, -0.055 - 0.060 * tugL], rightShoulder: [0, 0, 0.065 + 0.055 * tugR],
                      leftUpperArm: [-0.10 + 0.10 * tugL, 0, -1.14, 0.56], rightUpperArm: [-0.12 + 0.09 * tugR, 0, 1.12, 0.60],
                      leftLowerArm: [0, -0.80 + 0.22 * tugL, 0, 0.10], rightLowerArm: [0, 0.84 - 0.20 * tugR, 0, 0.10],
                      leftHand: [0.14 + 0.22 * tugL, 0.10, -0.10], rightHand: [0.16 + 0.20 * tugR, -0.10, 0.10],
                      spine: [0.05 * look, 0, 0], neck: [0.08 * look, 0, 0], head: [0.18 * look, 0, 0.03 * side * look] },
             hands: { left: mixHand(HANDS.pinch, HANDS.grip, Math.min(1, tugL)), right: mixHand(HANDS.pinch, HANDS.grip, Math.min(1, tugR)) },
             look: [0, -0.68 * look] };
  }
  if (name === 'think') {                        // hand to her chin, free arm across waist, eyes up... then bright "got it!"
    const aha = smooth((t - (length - 1.35)) / 0.32);
    const pop = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 2.45) / 0.55)));
    const ikW = smooth((t - 0.18) / 0.62) * (1 - smooth((t - 2.45) / 0.65));
    return { weight: inOut, lift: 0.004 * pop,
             faceIk: { kind: 'chin', side: 'right', weight: ikW },
             bones: { rightUpperArm: [-0.62 + 0.10 * aha, 0, 1.10, 0.22],
                      rightLowerArm: [0, 2.40 - 0.25 * aha, 0, 0.26],
                      rightHand: [0.06, 0.30, 0.05],
                      leftUpperArm: [-0.14, 0, -1.20, 0.72], leftLowerArm: [0, -1.18 + 0.25 * aha, 0, -0.20], leftHand: [0.04, 0.10, -0.08],
                      hips: [0, 0, 0.04 * side * (1 - 0.5 * aha)], spine: [-0.02 * pop, 0, -0.04 * side],
                      chest: [-0.03 * pop, 0, 0],
                      neck: [-0.05, 0.08 * side * (1 - aha), 0], head: [-0.14 * (1 - aha) - 0.05 * pop, 0.2 * side * (1 - aha), -0.08 * side + 0.11 * side * aha] },
             hands: { right: mixHand(HANDS.chin, HANDS.softOpen, 0.5 * aha), left: mixHand(HANDS.fiddle, HANDS.relaxed, aha) },
             look: [0.55 * side * (1 - aha), 0.65 * (1 - aha)],
             face: { relaxed: 0.3 * (1 - aha), surprised: 0.20 * pop, happy: 0.58 * aha * inOut } };
  }
  if (name === 'dance') {
    const on = smooth(t / 0.28) * smooth((length - t) / 0.38);
    return { weight: on, lift: 0, bones: {}, face: { happy: 0.72 * on, relaxed: 0.15 * on } };
  }
  if (name === 'smile') {                        // a smile to herself: a small lift, a warm head tilt, the face (her arms
    // stay as they are: an arm swung open on top of the standing clip read as flinging it out)
    const anti = Math.sin(Math.PI * Math.min(1, Math.max(0, t / 0.32))) * 0.03;
    const sh = smooth((t - 0.18) / 0.45) * smooth((length - 0.20 - t) / 0.65);
    return { weight: inOut, lift: 0,
             bones: { head: [-anti, 0.08 * side, 0.18 * side], neck: [0, 0.05 * side, 0.09 * side],
                      chest: [-0.035 * sh, 0.02 * side * sh, 0.03 * side * sh] },
             face: { happy: 0.80 * inOut } };
  }
  if (name === 'nod') {                          // conversational two-beat nod (adds only, safe seated/perched/speaking)
    const env = smooth(t / 0.18) * smooth((length - t) / 0.36);
    const dip = t => {
      const anti = -0.028 * Math.sin(Math.PI * Math.min(1, Math.max(0, t / 0.18))) * (t < 0.18 ? 1 : 0);
      const b1 = 0.155 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.16) / 0.42))) * (t >= 0.16 && t < 0.58 ? 1 : 0);
      const b2 = 0.085 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.62) / 0.38))) * (t >= 0.62 && t < 1.00 ? 1 : 0);
      return anti + b1 + b2;
    };
    const h = dip(t), nk = dip(t - 0.045), ch = dip(t - 0.095);
    return { weight: env, lift: 0, bones: {},
             adds: { head: [h, 0.025 * side * env, 0.05 * side * env],
                     neck: [0.34 * nk, 0.012 * side * env, 0.022 * side * env],
                     chest: [0.16 * ch, 0, 0] },
             face: { happy: 0.32 * env, relaxed: 0.18 * env } };
  }
  if (name === 'headShake') {                    // soft damped two-swing head shake (adds only, safe seated/perched/speaking)
    const env = smooth(t / 0.20) * smooth((length - t) / 0.42);
    const swing = at => {
      if (at <= 0) return 0;
      return side * 0.195 * Math.sin(2 * Math.PI * 1.15 * at) * Math.exp(-1.15 * at) * smooth(at / 0.16);
    };
    const h = swing(t - 0.06), nk = swing(t - 0.11), ch = swing(t - 0.17);
    return { weight: env, lift: 0, bones: {},
             adds: { head: [0.025 * env, h, -0.055 * side * env],
                     neck: [0.012 * env, 0.36 * nk, -0.024 * side * env],
                     chest: [0, 0.14 * ch, 0] },
             face: { relaxed: 0.24 * env } };
  }
  if (name === 'sigh') {                         // staggered breath in (no penguin flare!), long soft exhale & wrist drop
    const inL = Math.sin(Math.PI * smooth(t / 1.25));
    const inR = Math.sin(Math.PI * smooth((t - 0.10) / 1.25));
    const inhale = 0.5 * (inL + inR);
    const out = smooth((t - 0.95) / 0.75) * smooth((length - t) / 0.6);
    return { weight: inOut, lift: 0.005 * inhale,
             bones: { chest: [-0.10 * inhale + 0.09 * out, 0, 0], spine: [-0.03 * inhale + 0.07 * out, 0, 0],
                      leftShoulder: [0, 0, -0.055 + 0.165 * inL - 0.06 * out], rightShoulder: [0, 0, 0.065 - 0.155 * inR + 0.055 * out],
                      neck: [-0.04 * inhale + 0.07 * out, 0, 0], head: [-0.10 * inhale + 0.19 * out, 0, 0.06 * side * out] },
             hands: { left: { curl: HANDS.relaxed.curl.map(c => c * (1 + 0.45 * inL - 0.35 * out)), spread: 0.15, thumb: 1 },
                      right: { curl: HANDS.relaxed.curl.map(c => c * (1 + 0.40 * inR - 0.30 * out)), spread: 0.12, thumb: 1 } },
             eyes: 0.35 * out,
             face: { relaxed: 0.7 * smooth((t - 0.9) / 0.5) * smooth((length - t) / 0.5) } };
  }
  if (name === 'curious') {                      // brief anticipation draw-back, leans forward & tilts with folded forearm "hm?" look
    const anti = Math.sin(Math.PI * Math.min(1, Math.max(0, t / 0.30))) * 0.035;
    const peer = smooth((t - 0.16) / 0.60) * smooth((length - t) / 0.65);
    const tilt = smooth((t - 1.0) / 0.38) * smooth((length - 0.7 - t) / 0.40);
    return { weight: inOut, lift: 0.010 * peer,
             bones: { hips: [0, 0.08 * side * peer, -0.09 * side * peer],
                      spine: [0.12 * peer - anti, 0.14 * side * peer, 0.11 * side * peer],
                      chest: [0.09 * peer - anti, 0.13 * side * peer, 0.07 * side * peer],
                      leftShoulder: [0, 0, -0.055 + 0.05 * side * peer], rightShoulder: [0, 0, 0.065 + 0.03 * side * peer],
                      neck: [0, 0.12 * side * peer, 0.09 * side * peer],
                      head: [-0.06 * peer, 0.18 * side * peer, (0.24 + 0.16 * tilt) * side * peer] },
             adds: mirrorSide({ leftUpperArm: [-0.26 * peer, 0, 0.08 * peer], leftLowerArm: [0, -0.78 * peer, 0],
                                rightUpperArm: [0.06 * peer, 0, -0.04 * peer], rightLowerArm: [0, 0.26 * peer, 0] }, side),
             look: [0.85 * side, 0.55],
             face: { curious: 0.72 * peer, relaxed: 0.15 * peer } };
  }
  if (name === 'lookAround') {                   // eyes lead into a lingered look one way, sweep across with a beat, return
    const turnAt = late => {
      const u = Math.max(0, t - late) / length;
      const s = Math.sin(2 * Math.PI * u);
      return Math.sign(s) * Math.abs(s) ** 0.72;
    };
    const turn = turnAt(0);
    return { weight: inOut, lift: 0,
             bones: { head: [-0.07, 0.58 * turn, 0.06 * turn], neck: [-0.025, 0.25 * turnAt(0.08), 0],
                      chest: [0, 0.18 * turnAt(0.2), 0], spine: [0, 0.08 * turnAt(0.3), 0], hips: [0, 0.05 * turnAt(0.4), 0],
                      leftShoulder: [0, 0, -0.055 - 0.03 * turnAt(0.24)], rightShoulder: [0, 0, 0.065 - 0.03 * turnAt(0.26)] },
             look: [0.92 * turn, 0.16] };
  }
  if (name === 'lean') {                         // settles onto one leg cleanly: arms clear shifted thigh (<5 mm clip!)
    const headLag = smooth((t - 0.18) / 0.65) * smooth((length - t) / 0.65);
    return { weight: inOut, lift: 0, shift: side * 0.022 * Math.max(0, inOut),
             weights: { head: headLag, neck: headLag },
             bones: mirrorSide({ hips: [0, 0.08, 0.14], spine: [0, -0.05, -0.13], chest: [0, 0, -0.06], neck: [0, 0, 0.05],
                      head: [0.02, -0.1, 0.16],
                      leftShoulder: [0, 0, -0.07], rightShoulder: [0, 0, 0.04],
                      leftUpperArm: [0.04, 0, -1.04, 0.20], rightUpperArm: [-0.10, 0, 1.24, 0.26],
                      leftLowerArm: [0, -0.52, 0], rightLowerArm: [0, 0.42, 0],
                      leftHand: [0.04, 0.05, -0.10], rightHand: [0.05, -0.04, 0.10],
                      leftUpperLeg: [0, 0, -0.14], rightUpperLeg: [-0.2, 0, -0.14], rightLowerLeg: [0.38, 0, 0],
                      rightFoot: [-0.18, 0, 0.05] }, side),
             hands: otherHands({ left: HANDS.relaxed, right: HANDS.softOpen }, side) };
  }
  if (name === 'rock') {                         // hands clasped asymmetrically behind back, clearance arc on entry/exit
    const sway = Math.sin(2 * Math.PI * t / 1.6);
    const arcOut = Math.sin(Math.PI * smooth((t - 0.04) / 0.58)) * (t < 0.66 ? 1 : 0)
                 + Math.sin(Math.PI * smooth((t - 2.38) / 0.76)) * (t >= 2.38 ? 1 : 0);
    const rLag = smooth((t - 0.14) / 0.55) * smooth((length - 0.06 - t) / 0.65);
    return { weight: inOut, lift: 0.015 * Math.max(0, inOut) * (0.5 + 0.5 * sway),
             weights: { rightUpperArm: rLag, rightLowerArm: rLag, rightHand: rLag },
             bones: { leftShoulder: [0, 0, -0.04], rightShoulder: [0, 0, 0.04],
                      leftUpperArm: [0.76, 0.04, -1.24 + 0.28 * arcOut, 0.56], rightUpperArm: [0.80, -0.06, 1.22 - 0.28 * arcOut, 0.62],
                      leftLowerArm: [0, -1.26, 0], rightLowerArm: [0, 1.32, 0],
                      leftHand: [0.06, 0.08, -0.06], rightHand: [0.04, -0.10, 0.08],
                      hips: [-0.04 * sway, 0, 0], spine: [0.095 * sway, 0, 0.06 * sway], chest: [0.045 * sway, 0, 0],
                      neck: [0, 0, 0.05 * sway], head: [-0.08 * sway, 0, -0.12 * sway] },
             hands: { left: HANDS.loose, right: HANDS.laced },
             face: { happy: 0.22 * Math.max(0, inOut) } };
  }
  // hop: wind up into a crouch (0–0.14 s), push off smoothly into takeoff (0.14–0.18 s), joyful asymmetric airborne
  // tuck with soft bent elbows (never straight-out mirrored paddles, never overhead!), cushioned landing & settle.
  const air = (t - 0.18) / 0.24;
  const crouchAt = at => at < 0 ? 0 : at < 0.14 ? smooth(at / 0.14) : at < 0.18 ? 1 - smooth((at - 0.14) / 0.04)
    : at < 0.42 ? 0 : at < 0.56 ? 0.85 * smooth((at - 0.42) / 0.14) : 0.85 * (1 - overshoot((at - 0.56) / 0.19));
  const crouch = crouchAt(t), late = crouchAt(t - 0.05), later = crouchAt(t - 0.1);
  const lift = air > 0 && air < 1 ? 0.112 * 4 * air * (1 - air) : 0 - WALK.leg * (1 - Math.cos(0.42 * Math.max(0, crouch)));
  const up = Math.max(0, lift / 0.112), bend = Math.max(0, crouch);
  const tuck = air > 0 && air < 1 ? Math.sin(Math.PI * air) ** 1.2 : 0;
  const prepBack = t < 0.2 ? bend : 0;
  const landSwing = t >= 0.42 ? bend : 0;
  const airHandL = mixHand(HANDS.relaxed, HANDS.softOpen, up);
  const airHandR = mixHand(HANDS.relaxed, HANDS.open, 0.72 * up);
  return { weight: smooth(t / 0.06) * smooth((length - t) / 0.12), lift,
           bones: { leftUpperLeg: [-0.46 * crouch - 0.32 * tuck, 0, -0.07 * tuck],
                    rightUpperLeg: [-0.46 * crouch - 0.16 * tuck, 0, 0.06 * tuck],
                    leftLowerLeg: [0.92 * bend + 1.02 * tuck, 0, 0],
                    rightLowerLeg: [0.92 * bend + 0.72 * tuck, 0, 0],
                    leftFoot: [0.62 * tuck - 0.46 * bend, 0, 0], rightFoot: [0.52 * tuck - 0.46 * bend, 0, 0],
                    spine: [0.16 * late - 0.08 * up, 0, 0.03 * tuck], chest: [0.10 * later - 0.10 * up, 0, -0.03 * tuck],
                    head: [0.12 * later - 0.10 * up, 0, 0.07 * up],
                    leftShoulder: [0, 0, -0.06 + 0.18 * up], rightShoulder: [0, 0, 0.06 - 0.15 * up],
                    // asymmetric joyful balance arms: swing back on crouch, open joyfully outward/forward with curved elbows
                    leftUpperArm: [0.05 + 0.40 * prepBack - 0.44 * up - 0.20 * landSwing, 0.14 * up, -1.24 + 0.68 * up + 0.10 * landSwing, -0.34 * up + 0.20 * landSwing],
                    rightUpperArm: [0.04 + 0.36 * prepBack - 0.34 * up - 0.15 * landSwing, -0.10 * up, 1.24 - 0.58 * up - 0.10 * landSwing, -0.28 * up + 0.20 * landSwing],
                    leftLowerArm: [0, -0.36 - 1.15 * up - 0.34 * bend, 0, -0.28 * up],
                    rightLowerArm: [0, 0.32 + 1.00 * up + 0.30 * bend, 0, -0.22 * up],
                    leftHand: [-0.14 * up, 0.08 * up, -0.10], rightHand: [-0.10 * up, -0.08 * up, 0.10] },
           hands: { left: airHandL, right: airHandR },
           face: { happy: 0.72 * up } };
}

/** The same angles, kept inside what the joint can do: an elbow or knee only bends its own way and not past
 *  folded, however poses, idle movement and gestures add up. Other bones pass through unchanged. */
export function withinLimits(name, angles) {
  const [x, y, z, twist = 0] = angles;
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  if (name === 'leftLowerArm') return [x, clamp(y, -2.5, 0), z, twist];
  if (name === 'rightLowerArm') return [x, clamp(y, 0, 2.5), z, twist];
  if (name === 'leftLowerLeg' || name === 'rightLowerLeg') return [clamp(x, 0, 2.3), y, z, twist];
  return [x, y, z, twist];
}

/** She flinches at a window come up beside her (brace) only standing about with nothing else going on, and not
 *  again within this many seconds (windows opening one after another startle her once). */
export const STARTLE_EVERY = 20;
export function mayStartle({ idle = false, busy = false, sinceLast = Infinity } = {}) {
  return idle && !busy && sinceLast >= STARTLE_EVERY;
}

// ── watching you type ──

/** While you type to her: how long after your last key she still watches the box, and when she glances aside once
 *  in a longer pause (giving you room to think instead of staring at you). Seconds. */
export const TYPING = { watch: 1.5, asideFrom: 6, asideTo: 8.2 };

/** Where her attention is while the text box is open: `since` seconds since your last key in it (null: nothing
 *  typed since it opened: an empty box is not typing). { down, aside, lean }: how much she looks down at the box
 *  (0…1), how much she glances aside (0…1, once a pause has gone on), how far she leans in (0…1). In between
 *  she looks at you. Each key brings her back to the box at once; her eyes get there first, her head after. */
export function typingEyeStep(keys, since) {
  return since == null || since >= 0.6 || since < 0 ? 0 : Math.min(0.25, Math.max(0, keys) * 0.015);
}

export function typingKeyCount(keys, since) {
  return since == null || since >= 0.6 ? 1 : keys + 1;
}

export function typingAttention(since, open = true) {
  if (!open || since == null || since < 0) return { down: 0, aside: 0, lean: 0 };
  const down = 1 - smooth((since - TYPING.watch) / 0.4);
  const aside = smooth((since - TYPING.asideFrom) / 0.5) * (1 - smooth((since - TYPING.asideTo + 0.6) / 0.6));
  // she leans in while you type and sits back slowly after: her chest lets go over most of a second
  return { down, aside, lean: 1 - smooth((since - TYPING.watch) / 0.9) };
}

/** Subtle reading micro-details while the text box is open: multi-line eye scan wrap after `typingEyeStep` hits its
 *  first-line cap (`keys > 18`), tiny reading head cadence while keys arrive, and an inquisitive head tilt + brow lift
 *  during a mid-sentence pause (`1.7..5.2 s`) before she glances aside at `6 s`. Zero allocations when `out` is passed. */
export function typingMicro(since, open = true, side = 1, keys = 0, t = 0, out = null) {
  const dst = out || { headPitch: 0, headTilt: 0, headYaw: 0, browUp: 0, browTilt: 0, smile: 0, scanX: 0 };
  dst.headPitch = dst.headTilt = dst.headYaw = dst.browUp = dst.browTilt = dst.smile = dst.scanX = 0;
  if (!open || since == null || since < 0) return dst;
  const s = side >= 0 ? 1 : -1;
  if (since < 1.5) {
    const activeW = 1 - smooth((since - 0.9) / 0.6);
    dst.headPitch = activeW * (0.016 + 0.006 * (0.5 + 0.5 * Math.sin(t * 4.2)));
    dst.browUp = 0.06 * activeW;
    if (keys > 18 && since < 0.6) {
      const wrap = 1 - (((keys - 18) % 24) / 24);
      dst.scanX = -0.16 * wrap * smooth((keys - 18) / 6) * (1 - smooth(since / 0.6));
    }
  }
  if (since >= 1.7 && since <= 5.2) {
    const pauseW = smooth((since - 1.7) / 0.55) * (1 - smooth((since - 4.4) / 0.8));
    dst.headPitch += -0.022 * pauseW;
    dst.headTilt = 0.068 * s * pauseW;
    dst.headYaw = 0.025 * s * pauseW;
    dst.browUp = Math.max(dst.browUp, 0.13 * pauseW);
    dst.browTilt = 0.09 * s * pauseW;
    dst.smile = 0.08 * pauseW;
  }
  return dst;
}

// ── trying to catch the mouse pointer ──

/** The pointer beside her, within reach, still for `dwell` s: she reaches for it once (`reach` s: eyes on it, arm
 *  out, slowing just short of it, a curious hold); moved away meanwhile she follows it with her forearm for at most
 *  `follow` s and gives up. She lets go over `back` s. Not again for `every` s, nor before the pointer has left
 *  and come back. Arm lengths: `near`…`far` of her arm from her shoulder counts as within reach. */
export const CATCH = { dwell: 0.8, reach: 1.6, follow: 0.15, back: 1.0, every: 90, near: 0.45, far: 1.15, short: 0.06 };

/** Is the pointer where she could reach for it? `rel`: pointer minus her shoulder (units, x to her side: positive
 *  away from her body), `arm`: her arm's length. Beside her (not over her body), at about her arm's height. */
export function inReach(rel, arm) {
  const d = Math.hypot(rel[0], rel[1]) / arm;
  return rel[0] > 0.2 * arm && d >= CATCH.near && d <= CATCH.far && rel[1] < 0.6 * arm && rel[1] > -0.9 * arm;
}

/** Where her hand goes: toward the pointer from her shoulder, stopping `short` of it (she doesn't quite touch it)
 *  and never further than 92% of her arm. `shoulder`, `pointer`: [x, y]. */
export function reachPoint(shoulder, pointer, arm) {
  const dx = pointer[0] - shoulder[0], dy = pointer[1] - shoulder[1], d = Math.hypot(dx, dy) || 1;
  const go = Math.max(0, Math.min(0.92 * arm, d - CATCH.short));
  return [shoulder[0] + dx / d * go, shoulder[1] + dy / d * go];
}

/** One step of her trying to catch the pointer. `prev` null starts afresh; `near`: inReach now; `moved`: the
 *  pointer moved just now (not her: her own moving doesn't count); `free`: standing about with nothing going on.
 *  { phase: 'off' | 'dwell' | 'reach' | 'escape' | 'back', t (seconds in it), since (since her last try), away (the
 *  pointer has left since), from (her arm's weight when she started letting go), weight (her arm, 0…1), track (her
 *  hand still follows the pointer), point (0…1: her index finger out), look (0…1: her eyes and head on it), face }. */
export function catchStep(prev, { near = false, moved = false, free = false } = {}, dt) {
  const s = prev ? { ...prev } : { phase: 'off', t: 0, since: Infinity, away: true, from: 0 };
  s.since += dt;
  s.t += dt;
  if (!near) s.away = true;
  const go = (phase, from = 0) => Object.assign(s, { phase, t: 0, from, fromWeights: s.weights });
  if (s.phase === 'off' || s.phase === 'dwell') {
    const ready = near && free && s.away && s.since >= CATCH.every;
    if (!ready || moved) go(ready ? 'dwell' : 'off');
    else if (s.phase === 'off') go('dwell');
    else if (s.t >= CATCH.dwell) Object.assign(go('reach'), { since: 0, away: false, escaped: false });
  } else if (s.phase === 'reach') {
    const w = smooth((s.t - 0.25) / 0.85);
    if (!free) go('back', w);
    else if (moved && s.t > 0.25) s.escaped = !!go('escape', w);
    else if (s.t >= CATCH.reach) go('back', w);
  } else if (s.phase === 'escape' && (!free || s.t >= CATCH.follow)) go('back', s.from);
  else if (s.phase === 'back' && s.t >= CATCH.back) go('off');
  // what that looks like
  const reaching = s.phase === 'reach' ? smooth((s.t - 0.25) / 0.85) : 0;
  const letting = s.phase === 'escape' ? s.from : s.phase === 'back' ? s.from * (1 - smooth(s.t / CATCH.back)) : 0;
  s.weight = Math.max(reaching, letting);
  s.weights = s.phase === 'reach' ? armEntry(s.t - 0.25, 0.85)
    : s.phase === 'escape' ? s.fromWeights
    : s.phase === 'back' ? Object.fromEntries(Object.entries(armRelease(s.t, CATCH.back))
      .map(([part, w]) => [part, w * (s.fromWeights?.[part] ?? 1)])) : armEntry(0, 1);
  s.track = s.phase === 'reach' || s.phase === 'escape';
  s.point = s.phase === 'reach' ? smooth((s.t - 0.5) / 0.5) : s.phase === 'escape' ? 1 : s.phase === 'back' ? 1 - smooth(s.t / 0.6) : 0;
  s.look = s.phase === 'reach' || s.phase === 'escape' ? 1 : s.phase === 'back' ? 1 - smooth((s.t - 0.2) / 0.6) : 0;
  // a curious little smile while she holds it; it got away: a moment's surprise
  s.face = { happy: s.phase === 'reach' ? 0.3 * smooth((s.t - 1.0) / 0.3) : 0,
             surprised: s.phase === 'escape' || (s.phase === 'back' && s.escaped && s.t < 0.4) ? 0.4 : 0 };
  return s;
}

// ── a breath after a longer walk ──

/** A walk across the screen of at least `min` s that she finished (not stopped by you, not ending in a jump up or
 *  behind a window) leaves her with one fuller breath, `length` s long. */
export const SETTLE = { min: 4, length: 2.8 };

/** Does this walk (`walk`: { trip, cut, then, hide }) that just ended after `walked` seconds earn a settling breath? */
export function settles(walk, walked) {
  return !!walk && !!walk.trip && !walk.cut && walk.then == null && !walk.hide && walked >= SETTLE.min;
}

/** The settling breath, `s` s after she stopped: her chest opens, the spine a moment after it and her head lifts
 *  a little last; then a slow breath out, her arms easing a touch away from her sides, her head trailing; and back
 *  into her ordinary breathing. { bones (added to her pose), idle (0…1: how much of her ordinary breath goes on
 *  meanwhile, so the two don't add up) }. Mild: settling, not out of breath. */
export function settleBreath(s) {
  if (s == null || s < 0 || s >= SETTLE.length) return { bones: {}, idle: 1 };
  const part = late => smooth((s - 0.25 - late) / 0.6) * (1 - smooth((s - 0.85 - late) / 1.25));
  const chest = part(0), spine = part(0.08), head = part(0.18);
  const soften = smooth((s - 0.9) / 0.5) * (1 - smooth((s - 1.8) / 0.9));
  return { idle: 1 - 0.8 * smooth(s / 0.3) * (1 - smooth((s - 2.1) / 0.7)),
           bones: { chest: [-0.045 * chest, 0, 0], spine: [-0.02 * spine, 0, 0], neck: [-0.015 * head, 0, 0], head: [-0.03 * head, 0, 0],
                    leftShoulder: [0, 0, 0.03 * chest], rightShoulder: [0, 0, -0.03 * chest],
                    leftUpperArm: [0, 0, 0.04 * soften], rightUpperArm: [0, 0, -0.04 * soften] } };
}

// ── tapped ──

/** A click on her: the reaction lasts `length` s; clicks closer together than `every` s don't start it again. */
export const TAP = { length: 0.95, every: 1.5 };

/** `s` s after you clicked her: angles added to her pose ({} once over). A quick blink (avatar.js) and her chest
 *  gives backward with asymmetric shoulder hitch and soft arm flinch, her neck and head trailing; then she leans
 *  gently forward with a readable curious head tilt (`side` ±1) and warm smile. Upper body only: her legs stay. */
export function tapMotion(s, side = 1) {
  if (s == null || s < 0 || s >= TAP.length) return {};
  const give = smooth(s / 0.08) * (1 - smooth((s - 0.18) / 0.24));
  const trail = smooth((s - 0.06) / 0.12) * (1 - smooth((s - 0.24) / 0.24));
  const forward = smooth((s - 0.22) / 0.20) * (1 - smooth((s - 0.55) / 0.38));
  const tilt = smooth((s - 0.34) / 0.20) * (1 - smooth((s - 0.62) / 0.32));
  const hitch = smooth(s / 0.05) * (1 - smooth((s - 0.16) / 0.15));
  return { bones: { spine: [-0.022 * give, 0, 0], chest: [-0.07 * give + 0.020 * forward, 0, 0.02 * side * tilt],
           neck: [-0.028 * trail + 0.015 * forward, 0, 0.030 * side * tilt],
           head: [-0.070 * trail + 0.055 * forward, 0.04 * side * tilt, 0.125 * side * tilt],
           leftShoulder: [0, 0, 0.05 * hitch], rightShoulder: [0, 0, -0.05 * hitch],
           leftUpperArm: [0.04 * give, 0, 0.07 * hitch], rightUpperArm: [0.03 * give, 0, -0.06 * hitch],
           leftLowerArm: [0, -0.10 * trail, 0], rightLowerArm: [0, 0.08 * trail, 0] },
           face: { surprised: 0.3 * smooth(s / 0.04) * (1 - smooth((s - 0.25) / 0.1)), happy: 0.34 * forward } };
}

// ── breaking off a fidget ──

/** How long breaking off a fidget takes (seconds): her eyes and head are yours at once, her hands settle last. */
export const CUT_S = 1.00;
// A hand at her face first moves a little forward, then comes down with the elbow folded.
const AT_FACE = new Set(['tuckHair', 'almostSneeze', 'yawn']);
// when each part lets go after the cut: [delay, seconds]. Eyes first, then head and neck, then the body; the arm
// from the shoulder out, the fingers last
const LET_GO = { head: [0.04, 0.2], neck: [0.06, 0.22], chest: [0.12, 0.3], spine: [0.15, 0.35], hips: [0.15, 0.4],
                 Shoulder: [0.1, 0.35], UpperArm: [0.1, 0.4], LowerArm: [0.18, 0.4], Hand: [0.28, 0.4],
                 UpperLeg: [0.1, 0.5], LowerLeg: [0.15, 0.5], Foot: [0.2, 0.5], fingers: [0.4, 0.4] };
/** A fidget `s` seconds after it was broken off (something happened), from what it would be doing now (`act`,
 *  from gesture()). Instead of everything fading at once, she lets go in order: her eyes come to you at once
 *  (whatever shut them opens within 0.12 s), head and neck follow, then her chest; her arms come down from the
 *  shoulder out with the fingers last, and a hand at her face first comes away from it (AT_FACE). Nodding off she
 *  wakes from the chest up. Every bone gets its own weight (`weights`); `adds` are scaled per bone already
 *  (`addWeight`); `handWeight` is for her fingers. null once it is over. */
export function cutShort(act, name, s) {
  if (!act || s >= CUT_S) return null;
  const order = LET_GO;
  const arms = armRelease(s - 0.12, CUT_S - 0.12);
  const left = ([delay, seconds]) => 1 - smooth((s - delay) / seconds);
  const part = bone => order[bone] || order[bone.replace(/^(left|right)/, '')] || order.chest;
  const release = bone => arms[bone.replace(/^(left|right)/, '')] ?? left(part(bone));
  const weights = {};
  for (const bone of new Set([...Object.keys(act.bones || {}), ...Object.keys(act.weights || {})]))
    weights[bone] = (act.weights?.[bone] ?? act.weight) * release(bone);
  const adds = Object.fromEntries(Object.entries(act.adds || {}).map(([bone, v]) => {
    // nodding off she wakes from the chest up: chest, then the neck a moment later, then her head
    const r = name === 'doze' ? left([{ spine: 0, chest: 0, neck: 0.06, head: 0.12 }[bone] ?? 0, 0.3]) : release(bone);
    return [bone, v.map(x => x * r)];
  }));
  const bones = { ...act.bones };
  if (AT_FACE.has(name)) {
    const away = -0.1 * smooth(s / 0.075) * (1 - smooth((s - 0.15) / 0.15));
    for (const bone of Object.keys(act.bones || {})) if (bone.endsWith('UpperArm'))
      bones[bone] = act.bones[bone].map((angle, i) => angle + (i === 0 ? away : 0));
  }
  const body = left(order.chest), eyesOpen = left([0, 0.12]);
  const ik = act.ik && { ...act.ik, weights: Object.fromEntries(Object.entries(arms).map(([k, v]) => [k, v * (act.ik.weights?.[k] ?? 1)])) };
  return { ...act, bones, weights, adds, ik, addWeight: act.weight, weight: act.weight * body,
           handWeight: (act.handWeight ?? act.weight) * arms.fingers, lift: (act.lift || 0) * left(order.spine),
           eyes: (act.eyes || 0) * eyesOpen, mouth: (act.mouth || 0) * eyesOpen, ownBlinks: false,   // her blinks are hers again
           // woken from a doze she is wide awake a moment: no heavy lids
           alert: name === 'doze' ? 1 / Math.max(0.05, act.weight * body) : act.alert };
}

/** One step toward `to`: within 5% of it after `seconds`, never past it. */
export function ease(from, to, dt, seconds = 0.3) {
  if (from === to) return to;
  return to + (from - to) * Math.exp(-3 * dt / seconds);
}

/** The parts of a face expression, each 0…1; all of them are set every frame (so nothing goes stale). */
export const FACE_PARTS = ['smile', 'relaxed', 'browUp', 'browDown', 'eyeSquint', 'cheek', 'mouthPress', 'jaw', 'eyeWide', 'browTilt'];

/** How fast each part moves in (rising) and out (falling), seconds; faces settle quickly but let go slowly. */
export const FACE_RATES = {
  smile: [0.22, 0.55], relaxed: [0.3, 0.6], browUp: [0.14, 0.36], browDown: [0.18, 0.40],
  eyeWide: [0.12, 0.32], eyeSquint: [0.16, 0.38], cheek: [0.24, 0.48], mouthPress: [0.18, 0.38], jaw: [0.11, 0.28], browTilt: [0.13, 0.34],
};

/** One frame of a face: each part eases toward its target, in or out at its own rate, into `face` (no allocation).
 *  Nothing overshoots and nothing is left outside 0…1; blink is a separate channel (avatar.js). */
export function faceStep(face, target, dt) {
  for (let i = 0; i < FACE_PARTS.length; i++) {
    const part = FACE_PARTS[i], [rise, fall] = FACE_RATES[part];
    const now = face[part] || 0, want = target[part] || 0;
    face[part] = Math.max(0, Math.min(1, ease(now, want, dt, want > now ? rise : fall)));
  }
  return face;
}

/** Should she blink as her gaze jumps from `from` to `to` (screen look, -1…1 each way)? A big jump is, as in
 *  people, covered by a blink; a small drift isn't, and never within a second of the last blink (`sinceBlink`). */
export function lookBlink(from, to, sinceBlink) {
  return sinceBlink > 1 && Math.hypot(to[0] - from[0], to[1] - from[1]) > 0.6;
}

/** When she blinks next: 2 to 6 seconds on, and now and then (`rand` above 0.88) a second blink straight after. */
export function nextBlink(now, rand) {
  return rand > 0.88 ? now + 0.12 : now + 2 + rand / 0.88 * 4;
}

/** A blink: her eyes shut fast (60 ms) and open again more slowly (140 ms), as real eyelids do. */
export const BLINK = { close: 0.06, open: 0.14, length: 0.2 };

/** How closed her eyes are at time t for a blink that began at `start`: 0, quickly up to 1, more slowly back to 0.
 *  `slow` (1 or more) stretches it: tired, her blinks are heavier and her eyes open more slowly. */
export function blinkWeight(t, start, slow = 1, strength = 1) {
  const x = (t - start) / slow;
  if (x <= 0 || x >= BLINK.length) return 0;
  const w = x < BLINK.close ? smooth(x / BLINK.close) : 1 - smooth((x - BLINK.close) / BLINK.open) ** 1.5;
  return Math.round(w * 1e6) / 1e6 * Math.max(0, Math.min(1, strength));
}

/** How far a blink goes when her gaze jumps: a half blink for a normal look, a full one for a big turn. */
export function blinkStrengthFor(jump) { return jump > 1.2 ? 1 : 0.55; }

/** How much slower a blink is: tired, or listening (a small extra). */
export function blinkSlowFactor(tired = 0, listening = false) {
  return 1 + TIRED.blinkSlow * Math.max(0, Math.min(1, tired)) + (listening ? 0.18 : 0);
}

/** Mouth opening from the voice's volume: opens quickly, closes a little slower, shut in silence. */
export function mouthWeight(prev, level, dt) {
  const target = Math.min(1, Math.max(0, level) * 5);
  const tau = target > prev ? 0.04 : 0.12;
  const next = target + (prev - target) * Math.exp(-dt / tau);
  return level === 0 && next < 0.02 ? 0 : Math.min(1, next);
}

const RING_TURN_S = 12;

/** Where prop `index` of `count` is at time t, on a ring around her that is tilted toward the viewer. */
export function ringPosition(index, count, t, radius = 0.55, tilt = 0.35) {
  const a = 2 * Math.PI * (index / Math.max(1, count) + t / RING_TURN_S);
  const x = radius * Math.cos(a), flat = radius * Math.sin(a);
  return [x, -flat * Math.sin(tilt), flat * Math.cos(tilt)];
}

/** A companion reaction (Engines/Companion.py asks for one now and then) that fits what she's doing: nothing while
 *  she walks, jumps, peeks from behind a window or is in the middle of another gesture; sitting on the floor or on
 *  a window, a move that works sitting down. Returns the gesture to play, or null. */
const SITTING_INSTEAD = { think: 'curious', lean: 'lookAround', rock: 'smile', stretch: 'shoulderRoll',
  sideStretch: 'shoulderRoll', shakeOut: 'shoulderRoll', checkWrist: 'curious',
  hairPlay: 'curious', daydream: 'smile', cozyClasp: 'smile', tailGlance: 'curious' };
export function reactionFor(name, { walking = false, jumping = false, hiding = false, gesturing = false,
                                    seated = false, perched = false } = {}) {
  if (!(name in GESTURES) || walking || jumping || hiding || gesturing) return null;
  if (!seated && !perched) return name;
  const fits = (seated ? SEATED_FIDGETS : PERCHED_FIDGETS).filter(n => n !== 'standUp' && n !== 'hopDown');
  if (fits.includes(name)) return name;
  return fits.includes(SITTING_INSTEAD[name]) ? SITTING_INSTEAD[name] : 'lookAround';
}

export const SPEECH_GESTURE_ALLOW = new Set([
  'smile', 'curious', 'think', 'sigh', 'shoulderRoll', 'lookAround', 'nod', 'headShake', 'wave', 'hop',
]);
const SPEECH_SEATED_INSTEAD = { hop: 'smile', wave: 'smile', think: 'curious' };

/** Resolve a sentence-level speech gesture so it never interrupts locomotion/desk/piano or lifts perched/seated hands
 *  away from their contact surface. Returns the safe gesture name to play, or null. */
export function speechGestureFor(name, { walking = false, jumping = false, hiding = false,
                                         seated = false, perched = false, atDesk = false, atPiano = false } = {}) {
  if (!SPEECH_GESTURE_ALLOW.has(name) || !(name in GESTURES) || walking || jumping || hiding || atDesk || atPiano) return null;
  if (!seated && !perched) return name;
  if (name === 'hop' || name === 'wave') return 'smile';
  const fits = (seated ? SEATED_FIDGETS : PERCHED_FIDGETS).filter(n => n !== 'standUp' && n !== 'hopDown');
  if (fits.includes(name)) return name;
  return SPEECH_SEATED_INSTEAD[name] || 'smile';
}

/** The text on her test card: the subject (at most 18 characters) and when ("Thursday", "tomorrow", …), or null. */
export function cardText(test) {
  const subject = String(test?.subject ?? '').trim();
  if (!subject) return null;
  const big = subject.length > 18 ? subject.slice(0, 17).trimEnd().padEnd(17, ' ') + '…' : subject;
  return { big, small: String(test?.when ?? '').trim() };
}

/** Her right arm through the umbrella: behind her hip (taking it out), up in front of her (opening it), resting
 *  near her shoulder (holding it). Fitted on her model. */
const UMB_ARM = {
  behind: { rightUpperArm: [0.46, 0.44, 1.06, 0.64], rightLowerArm: [0, 0.28, 0], rightHand: [0, 0, 0] },
  up: { rightUpperArm: [-0.487, -0.075, 0.975, 0.3], rightLowerArm: [0, 1.9, 0], rightHand: [0, 0, 0] },
  shoulder: { rightUpperArm: [0.112, -0.15, 1.225, 0.263], rightLowerArm: [0, 1.7, 0], rightHand: [0, 0, 0] },
};
const UMB_REST_DIR = (() => { const v = [-0.2, 1, -0.78], n = Math.hypot(...v); return v.map(x => x / n); })();
const lerpBones = (a, b, u) => Object.fromEntries(Object.keys(a).map(k => [k, a[k].map((v, i) => v + (b[k][i] - v) * u)]));
const lerpDir = (a, b, u) => { const v = a.map((x, i) => x + (b[i] - x) * u), n = Math.hypot(...v) || 1; return v.map(x => x / n); };

/** The umbrella gesture at `t` s: arm bones, and the umbrella itself: `shown` (0…1), `open` (0…1, a little past 1
 *  as it snaps open), `dir` (its shaft in her body's frame: x her left, y up, z toward you), `spin` (radians). */
function umbrellaMotion(t, length) {
  const DOWN = [0, -1, 0], UP = [0, 1, 0];
  const shown = smooth((t - 0.5) / 0.4) * (1 - smooth((t - 15.5) / 0.45));
  let open = 0;
  if (t >= 1.8) open = t < 2.02 ? smooth((t - 1.8) / 0.22) : 1 + 0.14 * Math.exp(-(t - 2.02) * 7) * Math.sin((t - 2.02) * 18);
  open *= 1 - smooth((t - 14.4) / 0.7);
  let dir, arm;
  if (t < 0.9) [dir, arm] = [DOWN, UMB_ARM.behind];
  else if (t < 1.8) { const u = smooth((t - 0.9) / 0.9); [dir, arm] = [lerpDir(DOWN, UP, u), lerpBones(UMB_ARM.behind, UMB_ARM.up, u)]; }
  else if (t < 2.3) [dir, arm] = [UP, UMB_ARM.up];
  else if (t < 14.4) { const u = smooth((t - 2.3) / 0.7); [dir, arm] = [lerpDir(UP, UMB_REST_DIR, u), lerpBones(UMB_ARM.up, UMB_ARM.shoulder, u)]; }
  else if (t < 15.1) { const u = smooth((t - 14.4) / 0.7); [dir, arm] = [lerpDir(UMB_REST_DIR, UP, u), lerpBones(UMB_ARM.shoulder, UMB_ARM.up, u)]; }
  else { const u = smooth((t - 15.1) / 0.8); [dir, arm] = [lerpDir(UP, DOWN, u), lerpBones(UMB_ARM.up, UMB_ARM.behind, u)]; }
  // two twirls while it rests on her shoulder, a turn and a quarter each, with matching wrist roll & open-snap recoil
  const twirl1 = smooth((t - 6) / 1.2), twirl2 = smooth((t - 10.5) / 1.2);
  const spin = 2 * Math.PI * 1.25 * (twirl1 + twirl2);
  const twirlPulse = Math.sin(Math.PI * twirl1) + Math.sin(Math.PI * twirl2);
  const snapPop = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 1.88) / 0.36)));
  const glance = smooth((t - 2.0) / 0.3) * smooth((3.3 - t) / 0.3);
  const held = smooth((t - 2.3) / 0.5) * smooth((14.6 - t) / 0.5);
  return { weight: smooth(t / 0.5) * smooth((length - t) / 0.5), lift: 0.004 * snapPop,
           bones: { ...arm,
                    rightShoulder: [0, 0, 0.06 - 0.08 * snapPop - 0.04 * held],
                    rightHand: [0.06 * twirlPulse, 0.16 * twirlPulse, 0],
                    // subtle counter-balance on her free left side so she doesn't hang stiffly
                    leftShoulder: [0, 0, -0.055 + 0.03 * held],
                    leftUpperArm: [-0.04 * held, 0, -1.16 - 0.05 * held, 0.22],
                    leftLowerArm: [0, -0.46 - 0.12 * held, 0],
                    chest: [-0.035 * snapPop, 0, 0.025 * held],
                    head: [-0.08 * glance - 0.04 * snapPop, 0, -0.06 * held + 0.03 * twirlPulse] },
           umbrella: { shown, open, dir, spin },
           hands: { right: HANDS.grip, left: mixHand(HANDS.relaxed, HANDS.softOpen, 0.35 * held) },
           ...(glance > 0.01 ? { look: [-0.25 * glance, 0.05 + 0.5 * glance] } : {}),
           face: { happy: 0.38 * held, surprised: 0.18 * snapPop } };
}

// ── bob to music (Engines/Beat.py finds the beat; she only moves to it) ──

/** Her beat clock: `bpm` and where the beats fall (`at`, a time on her own clock when a beat lands). Each report
 *  ("the next beat is in `nextIn` s", at time `t`) pulls it a third of the way, so the nod doesn't jitter; a clearly
 *  different tempo (another song) starts it afresh. */
export function beatClock(prev, bpm, nextIn, t) {
  const at = t + nextIn;
  if (!prev || !prev.bpm || Math.abs(bpm - prev.bpm) / prev.bpm > 0.05) return { bpm, at };
  const period = 60 / bpm;
  let err = ((at - prev.at) / period) % 1;                  // how far off the old clock is, in beats (-0.5…0.5)
  if (err > 0.5) err -= 1;
  if (err < -0.5) err += 1;
  return { bpm, at: prev.at + 0.35 * err * period };
}

/** How many beats have gone by at time `t` (a whole number exactly on a beat). */
export function beatsAt(clock, t) {
  return (t - clock.at) * clock.bpm / 60;
}

/** One moment of bobbing along, added on top of her pose: `beats` from her beat clock, `amount` 0…1, `bpm` for how
 *  often she nods (every beat, or every other beat when the song is fast: a frantic nod looks wrong). Her head dips
 *  just after the beat and comes back up, her body dips a touch with it and rises on the off-beat, and her shoulders
 *  and hips sway side to side over two nods. */
export function bobMotion(beats, amount, bpm, parts = { head: 1, shoulders: 1, body: 1 }) {
  const a = Math.max(0, Math.min(1, amount));
  const every = bpm > 140 ? 2 : 1;
  const nb = beats / every;
  const dipAt = beat => {
    let d = beat - Math.floor(beat) - 0.06;                  // the dip is deepest just after the beat
    if (d > 0.5) d -= 1;
    return Math.abs(d) < 0.3 ? Math.cos(Math.PI * d / 0.6) ** 2 : 0;
  };
  const dip = dipAt(nb);
  const lead = dipAt(nb + 0.08 * bpm / 60 / every);          // her shoulders lead her head by 80 ms
  const sway = Math.sin(Math.PI * nb);
  const h = a * parts.head, sh = a * parts.shoulders, b = a * parts.body;   // who has joined in so far (grooveStep)
  // Real grounded knee-bounce on the beat with matching hip drop so her boots stay planted on the floor (no pogo-sticking)
  const knee = 0.18 * b * dip;
  const drop = knee > 0 ? -WALK.leg * (1 - Math.cos(0.5 * knee)) : 0;
  return {
    head: [0.14 * h * dip, 0, 0.035 * h * sway], neck: [0.04 * h * dip, 0, 0.02 * h * sway],
    chest: [0.025 * b * dip, 0, -0.035 * b * sway], spine: [0.015 * b * dip, 0, -0.02 * b * sway],
    hips: [0, 0, 0.02 * b * sway],
    leftShoulder: [0, 0, -0.05 * sh * lead], rightShoulder: [0, 0, 0.05 * sh * lead],
    leftLowerArm: [0, -0.08 * sh * dip, 0], rightLowerArm: [0, 0.08 * sh * dip, 0],
    leftHand: [0.07 * sh * lead, 0, 0], rightHand: [0.07 * sh * lead, 0, 0],
    leftUpperLeg: [-0.5 * knee, 0, 0], rightUpperLeg: [-0.5 * knee, 0, 0],
    leftLowerLeg: [knee, 0, 0], rightLowerLeg: [knee, 0, 0],
    leftFoot: [-0.5 * knee, 0, 0], rightFoot: [-0.5 * knee, 0, 0],
    lift: drop,                                            // knees give on the beat, boots stay on the floor
  };
}

/** How she gets into music: { on (seconds she has been bobbing), head, shoulders, body (0…1: who has joined in),
 *  depth (0.75…1: how into it she is just now), after (seconds since a song she was into stopped, or null) }.
 *  Her head joins after a second of steady beat, her shoulders half a second later, her body after that; once
 *  she's in it she goes fuller and lighter over a phrase of about 12 s. When the beat stops after at least
 *  GROOVE.into seconds she gives a short puzzled tilt (afterMusic); the music coming back, or her becoming busy
 *  (`free` false: walking, carried, a gesture, at the piano), cancels that. `grooving`: the beat is there
 *  and she may bob (avatar.js decides that). */
export const GROOVE = { into: 8, after: 1.4, forget: 3 };
export function grooveStep(prev, grooving, dt, musicGone = true, free = true) {
  const s = prev ? { ...prev } : { on: 0, off: 0, was: false, after: null, head: 0, shoulders: 0, body: 0, depth: 0.875 };
  if (grooving) {
    if (s.off > GROOVE.forget) s.on = 0;                     // a while without: she gets into it afresh
    [s.on, s.off, s.after] = [s.on + dt, 0, null];
    // (only while she bobs: fading out, everyone who joined in stays in until it's gone)
    s.head = smooth((s.on - 1) / 0.8);
    s.shoulders = smooth((s.on - 1.5) / 0.8);
    s.body = smooth((s.on - 1.8) / 0.8);
    s.depth = 0.875 + 0.125 * Math.sin(2 * Math.PI * s.on / 12) * smooth((s.on - 6) / 4);
  } else {
    // a song she was into stopped (not just her walking off or doing something else)
    if (s.was && musicGone && free && s.on >= GROOVE.into) s.after = 0;
    else if (s.after != null && (s.after += dt) >= GROOVE.after) s.after = null;
    // the music back (while she can't bob: walking, at the piano) or something else to do: no "huh?"
    if (!musicGone || !free) s.after = null;
    s.off += dt;
  }
  s.was = grooving;
  return s;
}

/** The music she was into stopped (`after` seconds ago, grooveStep): her last dip trails off, then a small
 *  sideways tilt of the head and a glance up, "huh?", and she lets it go. Angles added to her pose; {} after. */
export function afterMusic(after) {
  if (after == null || after < 0 || after >= GROOVE.after) return {};
  const tilt = smooth((after - 0.5) / 0.3) * (1 - smooth((after - 1.0) / 0.4));
  return { head: [-0.03 * tilt, 0.04 * tilt, 0.07 * tilt], neck: [0, 0, 0.025 * tilt], look: [0.15 * tilt, 0.12 * tilt] };
}

// ── playing the piano (Spotify plays piano music: ui.set_piano; the piano itself is built in avatar.js) ──
//
// Staged three-quarters, as a concert audience sees a pianist: she turns to her left (the viewer's right) and sits at
// a small grand piano, so you see her face, her hands on the keys and the open lid. (Turned the other way, the
// piano's long straight bass side came at the viewer and hid her.) Her arms are placed by IK in avatar.js on the keys these functions choose; the
// rest of her (sitting, leaning, her head) are bone angles from here. Every distance is measured from her own body
// (pianoLayout), so the piano fits the built-in figure and any VRM.

export const PIANO = { yaw: 0.85, keys: 22, bpm: 92, view: 0.3 };

/** Where the bench and the keys go for her body. `m`: her measurements standing, from the rig: hip (height of her
 *  hip joints), thigh, shin (lengths), shoulder (height of her shoulder joints above her hip joints), upperArm.
 *  Returns heights and distances in her own frame (she faces +z): how far she sinks to sit (lift, negative), the
 *  bench top, and the front edge, height and width of the keys. */
export function pianoLayout(m) {
  const seatHip = m.shin * 1.02;                              // thighs level, feet flat on the floor
  const lift = seatHip - m.hip;
  const shoulder = seatHip + m.shoulder * 0.96;               // sitting she leans in a little
  return {
    lift,
    benchY: seatHip - 0.035 * (m.hip / 0.5),
    benchZ: -0.02,
    keyY: shoulder - m.upperArm * 1.08,                       // the keys a little below her elbows
    keyZ: m.thigh * 0.95,                                     // the front of the keys just past her knees
    keyWidth: m.thigh * 2.2,
  };
}

/** Coming in and going out, `since` seconds after the music started (on) or stopped (off). Each part 0…1 and they
 *  overlap, as a person moves: the piano grows in first, she turns as it appears, sits while still turning, and
 *  her hands go to the keys once she's down. Going: hands up first, she stands, turns back, the piano goes last. */
export function pianoStage(since, on) {
  const part = (from, to) => smooth(Math.max(0, Math.min(1, (since - from) / (to - from))));
  if (on) return { show: part(0, 0.45), turn: part(0.15, 0.8), sit: part(0.45, 1.35), hands: part(1.15, 1.75) };
  return { hands: 1 - part(0, 0.45), sit: 1 - part(0.3, 1.1), turn: 1 - part(0.7, 1.3), show: 1 - part(1.0, 1.45) };
}

/** The music she plays, as a pianist moves to it. `beats` is the music's beat clock (or null: her own time at
 *  PIANO.bpm); the same moment always gives the same result.
 *
 *  Taken from how real pianists move (and how anime piano scenes show it): the arm's weight goes into each accent,
 *  so the wrist dips at the note and comes back up in a small circle; the hand rolls a little on the forearm from
 *  note to note; a hand travelling along the keys rises in an arc. The music comes in four-bar phrases that build
 *  and fall back: she leans in as it builds, and at the end of each phrase both hands lift off the keys, the wrists
 *  trailing, her head comes up for a breath, and she sinks back in for the next one.
 *
 *  Per hand: x on the keyboard (-1 low … 1 high), press (0…1, how far the key is down), lift (how far the hand is
 *  off the keys, 0…1), dip (the wrist dropping into the note), roll (the forearm's turn, -1…1), finger (0…3).
 *  For her body: intensity (0…1 over the phrase), lean (into the keys), toward (sideways, toward the high notes),
 *  sway, nod, breath (the lift at a phrase end), and the moments dreamy (eyes closed) and glance (she looks at you). */
export function pianoPerformance(t, beats = null) {
  const b = beats ?? t * PIANO.bpm / 60;
  const frac = x => x - Math.floor(x);
  const clamp01 = x => Math.max(0, Math.min(1, x));
  // the right hand's melody over a four-bar phrase, in eighth notes: steps up the keyboard (0 = rest)
  const TUNE = [3, 0, 5, 6, 5, 4, 3, 2,  1, 0, 2, 3, 5, 6, 8, 0,  8, 7, 6, 5, 6, 7, 8, 10,  9, 8, 6, 5, 3, 0, 0, 0];
  // the left hand rolls broken chords: low, fifth, octave, fifth, one chord a bar
  const ROOTS = [0, 3, 4, 0], ROLL = [0, 2, 4, 2];
  const e = b * 2, n = Math.floor(e), i = ((n % 32) + 32) % 32, p = frac(e);
  const bar = Math.floor(i / 8), inBar = i % 8;
  const strike = q => q < 0 ? 0 : q < 0.08 ? smooth(q / 0.08) : Math.max(0, 1 - smooth((q - 0.08) / 0.6));
  // the phrase: builds over the first three bars, falls back in the fourth; the last half-bar is the breath
  const phraseP = (i + p) / 32;
  const intensity = 0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, phraseP / 0.85)) ** 1.5;
  const breath = smooth(clamp01((phraseP - 0.9) / 0.06)) * (1 - smooth(clamp01((phraseP - 0.97) / 0.03)));

  // a hand gliding between its notes: it leaves late (holding the note), travels on an arc, lands with the beat
  const glide = (noteAt, lowX, step) => {
    const here = noteAt(i), there = noteAt((i + 1) % 32);
    const move = smooth(clamp01((p - 0.6) / 0.4));
    const xHere = lowX + step * here, xThere = lowX + step * there;
    return { x: xHere + (xThere - xHere) * move, arc: Math.sin(Math.PI * move) * Math.min(1, Math.abs(xThere - xHere) * 3) };
  };
  const lastNote = k => { let at = k, c = 0; while (!TUNE[at] && c++ < 8) at = (at + 31) % 32; return TUNE[at]; };
  const R = glide(k => lastNote(k) - 1, 0.0, 0.09);
  const L = glide(k => ROOTS[Math.floor(k / 8)] + ROLL[k % 4], -0.95, 0.055);
  const playsR = !!TUNE[i] && breath < 0.5, playsL = breath < 0.5;
  const pressR = playsR ? strike(p) : 0;
  const pressL = playsL ? strike(p) * (inBar === 0 ? 1 : 0.6) : 0;           // the bass note of each bar is the deepest
  // the wrist: drops into the note (deeper when the music is louder) and rises again, a small circle
  const dip = press => press * (0.5 + 0.5 * intensity);
  // between notes the hand stays near the keys; on a jump it arcs up; at the breath both hands lift off
  const liftR = 0.25 * R.arc + 0.9 * breath + (TUNE[i] ? 0 : 0.15 * (1 - breath));
  const liftL = 0.15 * L.arc + 0.75 * breath;
  // the forearm rolls toward the next note: thumb side going down the keys, little-finger side going up
  const rollR = Math.max(-1, Math.min(1, (R.x - (0.0 + 0.09 * (lastNote(i) - 1))) * 12)) * 0.6 + 0.2 * Math.sin(Math.PI * e);
  const rollL = 0.5 * Math.sin(Math.PI * (e + 0.5));

  // her moments: every ~20 s a few seconds with her eyes closed, and between them a glance at you
  const cycle = frac(t / 21);
  const window_ = (from, to) => smooth(clamp01((cycle - from) / 0.05)) * (1 - smooth(clamp01((cycle - to) / 0.05)));
  return {
    R: { x: R.x, press: pressR, lift: liftR, dip: dip(pressR), roll: rollR, finger: TUNE[i] ? TUNE[i] % 4 : 1 },
    L: { x: L.x, press: pressL, lift: liftL, dip: dip(pressL) * 0.8, roll: rollL, finger: ROLL[i % 4] === 0 ? 3 : ROLL[i % 4] === 4 ? 0 : 1 },
    intensity, breath,
    lean: 0.06 + 0.1 * intensity - 0.12 * breath,
    toward: 0.06 * (R.x - 0.3) + 0.03 * (L.x + 0.6),
    sway: 0.04 * Math.sin(2 * Math.PI * b / 8) * (0.5 + intensity),
    nod: 0.03 * strike(frac(b)) * intensity,
    dreamy: window_(0.35, 0.5), glance: window_(0.75, 0.86),
  };
}

/** Her body at the piano (not her arms: IK does those), for a stage and a moment of the performance: bone targets,
 *  blended in like a gesture. Sitting: thighs level, shins down, her back upright with a slight lean in toward the
 *  keys; her head bent to her hands, nodding on the beat, and turned back toward you when she glances. */
export function pianoBody(stage, perf) {
  const s = stage.sit, h = stage.hands;
  const g = perf ? perf.glance : 0, sway = perf ? perf.sway * h : 0, toward = perf ? perf.toward * h : 0;
  const lean = perf ? perf.lean * h : 0, breath = perf ? perf.breath * h : 0;
  // she leans in from the hips (her shoulders come over the keys, so her elbows can bend), toward the high notes,
  // and sits up at each breath with her head lifting; her head stays bent to her hands otherwise
  return {
    hips: [0.05 * s + 0.3 * lean, 0, 0],
    spine: [0.03 * s + 0.6 * lean, sway * 0.6, -toward * 0.6],
    chest: [0.02 * h + 0.3 * lean, sway, -toward],
    neck: [0.04 * h - 0.08 * breath, 0, 0],
    head: [((0.17 + (perf ? perf.nod : 0)) * (1 - 0.8 * g) - 0.3 * breath) * h, -PIANO.yaw * 0.75 * g, 0.06 * sway + 0.08 * g + 0.05 * breath],
    leftUpperLeg: [-1.5 * s, 0.08 * s, 0.02], rightUpperLeg: [-1.5 * s, -0.08 * s, -0.02],
    leftLowerLeg: [1.5 * s, 0, 0], rightLowerLeg: [1.5 * s, 0, 0],
  };
}

/** Which of `keys` white keys a hand at x (-1…1) is over: 0 at the low end. */
export function keyUnder(x, keys = PIANO.keys) {
  return Math.max(0, Math.min(keys - 1, Math.round((x + 1) / 2 * (keys - 1))));
}
