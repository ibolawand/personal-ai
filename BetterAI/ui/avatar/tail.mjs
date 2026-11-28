// Procedural fox-tail animation & graded spring profile (pure logic; vrmrig.mjs applies it to the FoxTail spring chain).
// Every decision lives here: graded base-to-tip spring settings (base follows hips quickly, tip lags and settles),
// irregular idle sway + lazy tip flicks, mood reactions, walking trail & counter-swing, hop lag & landing whip,
// music beat sway, floor-sit side curl, perched edge drape + dangle swing, and quiet asleep curl.
// All rotations are expressed in character hips-aligned space:
//   pitch (+X): positive lifts the tail backward/upward behind her; negative lowers/tucks it forward toward her legs.
//   wag   (side): positive swings toward her left (+X / viewer's right); negative toward her right (-X / viewer's left).
// Each joint receives [pitch, yaw, roll] in hips-aligned space; vrmrig.mjs conjugates into the joint's rest frame
// so the springs carry every change down the chain with natural inertia, follow-through, and collision.

import { ease } from './logic.mjs';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = x => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };

/** Base-to-tip spring physics for the fox tail (index 0 = root on hips, count-1 = tip).
 *  High base stiffness makes the root track her hips and hold expressive arches; low tip stiffness + growing gravity
 *  and lighter drag let the fluffy tip lag behind, overshoot a touch, and settle without jitter or stiffness. */
export const TAIL_PHYSICS = {
  stiffnessRoot: 1.25,
  stiffnessTip: 0.22,
  gravityRoot: 0.16,
  gravityTip: 0.44,
  dragRoot: 0.40,
  dragTip: 0.21,
  hitRadiusRoot: 0.018,
  hitRadiusMid: 0.028,
  hitRadiusTip: 0.022,
};

/** Per-joint spring settings at position `index` of `count`, scaled by mood stiffness/gravity multipliers. */
export function tailJointPhysics(index, count, stiffnessScale = 1, gravityScale = 1) {
  const u = count > 1 ? clamp(index / (count - 1), 0, 1) : 1;
  // Exponential falloff for stiffness (firm base, very soft mid-to-tip) so the tail never reads like a stick.
  const kBase = TAIL_PHYSICS.stiffnessTip + (TAIL_PHYSICS.stiffnessRoot - TAIL_PHYSICS.stiffnessTip) * Math.pow(1 - u, 1.85);
  const gBase = TAIL_PHYSICS.gravityRoot + (TAIL_PHYSICS.gravityTip - TAIL_PHYSICS.gravityRoot) * Math.pow(u, 0.85);
  const drag = TAIL_PHYSICS.dragTip + (TAIL_PHYSICS.dragRoot - TAIL_PHYSICS.dragTip) * Math.pow(1 - u, 1.4);
  // Fluffy profile: slightly slimmer at the root (clears hips cleanly), fullest in the middle, tapered at the tip.
  const bell = Math.sin(Math.PI * u);
  const hitRadius = TAIL_PHYSICS.hitRadiusRoot * (1 - u) + TAIL_PHYSICS.hitRadiusTip * u + (TAIL_PHYSICS.hitRadiusMid - 0.020) * bell;
  return {
    stiffness: clamp(kBase * stiffnessScale, 0.08, 3.0),
    gravity: clamp(gBase * gravityScale, 0.05, 0.9),
    drag: clamp(drag, 0.12, 0.65),
    hitRadius,
  };
}

/** Deterministic pseudo-random 0…1 from an integer bucket, for irregular (non-periodic) lazy flicks and lashes. */
function hash(n) {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Smooth irregular pulse in [-1, 1] that fires roughly once every `period` seconds with varied spacing, side, and width. */
function irregularFlick(t, period, width, seed = 0) {
  const slot = Math.floor(t / period);
  const local = t - slot * period;
  const onset = 0.25 * period + 0.50 * period * hash(slot * 3.1 + seed);
  const age = local - onset;
  if (age < 0 || age > width) return 0;
  const u = age / width;
  // Gentle whip out, plush settle back without twitchy single-frame spikes at rest.
  const side = hash(slot * 7.3 + seed + 1.9) < 0.5 ? -1 : 1;
  const env = Math.sin(Math.PI * Math.pow(u, 0.78)) * (1 - 0.14 * u);
  return side * env;
}

/** Sharp irritated flick (angry): fast snap to one side, brief tension, sharp return. */
function sharpFlick(t, period = 2.15, width = 0.42) {
  const slot = Math.floor(t / period);
  const local = t - slot * period;
  const onset = 0.18 * period + 0.42 * period * hash(slot * 5.7 + 11.3);
  const age = local - onset;
  if (age < 0 || age > width) return 0;
  const u = age / width;
  const side = (slot % 2 === 0 ? 1 : -1) * (hash(slot * 2.3 + 4.1) < 0.2 ? -1 : 1);
  // Crisp attack (u^0.48) followed by damped lash back (expressive without harsh physics spikes).
  const shape = Math.sin(Math.PI * Math.pow(u, 0.48)) - 0.22 * Math.sin(2 * Math.PI * u) * (1 - u);
  return side * shape;
}

/** Slow aperiodic sway in [-1, 1] using incommensurate frequencies (never locks into a mechanical sine loop). */
export function irregularSway(t) {
  return (
    0.50 * Math.sin(t * 0.67 + 0.4) +
    0.32 * Math.sin(t * 1.13 + 1.9) +
    0.18 * Math.sin(t * 1.79 - 0.7)
  );
}

/** Persistent per-avatar smoother so mood, state, and posture transitions never snap. */
export function createTailState() {
  return {
    basePitch: 0.13,
    midPitch: -0.04,
    tipPitch: 0.09,
    baseWag: 0,
    midWag: 0,
    tipWag: 0,
    stiffnessScale: 1,
    gravityScale: 1,
    ledgeWeight: 0,
    lastMood: '',
    moodStart: 0,
  };
}

/** Target shape { basePitch, midPitch, tipPitch, baseWag, midWag, tipWag, stiffnessScale, gravityScale }
 *  for a body mood at time `t` and onset age `moodAge` (seconds since that mood began).
 *  Note: joint angles accumulate down the 6-joint chain, so per-segment pitch values stay modest (~0.10-0.45 rad)
 *  to form graceful fox-tail S-curves without ever curling over her back into her hair. */
export function moodTailTarget(mood, t, moodAge = 9) {
  switch (mood) {
    case 'happy': {
      // Cheerful lifted S-curve + lively wag wide enough to peek happily past both hips from front view.
      const w = 2 * Math.PI * 1.9 * t;
      return {
        basePitch: 0.30 + 0.03 * Math.sin(w * 2),
        midPitch: 0.02,
        tipPitch: 0.14,
        baseWag: 0.44 * Math.sin(w),
        midWag: 0.36 * Math.sin(w - 0.65),
        tipWag: 0.32 * Math.sin(w - 1.35),
        stiffnessScale: 1.15,
        gravityScale: 0.88,
      };
    }
    case 'excited': {
      // Perked buoyant arch + quicker, wider energetic wag and bouncy tip.
      const w = 2 * Math.PI * 2.8 * t;
      return {
        basePitch: 0.44 + 0.04 * Math.sin(w * 2),
        midPitch: 0.08,
        tipPitch: 0.18,
        baseWag: 0.56 * Math.sin(w),
        midWag: 0.46 * Math.sin(w - 0.55),
        tipWag: 0.40 * Math.sin(w - 1.15),
        stiffnessScale: 1.26,
        gravityScale: 0.78,
      };
    }
    case 'curious': {
      // Raised poised arch with a classic curled question-mark tip and slow inquisitive drift.
      const sway = 0.18 * irregularSway(t * 0.9);
      return {
        basePitch: 0.36,
        midPitch: 0.06,
        tipPitch: 0.42 + 0.06 * Math.sin(t * 1.6),
        baseWag: sway,
        midWag: 0.14 * Math.sin(t * 1.1 - 0.4),
        tipWag: 0.20 * Math.sin(t * 1.35 - 0.9),
        stiffnessScale: 1.22,
        gravityScale: 0.82,
      };
    }
    case 'surprised': {
      // Quick stiff bristle-raise to upper-back height on onset, then smoothly relaxes into alert poise.
      const spike = smooth(moodAge / 0.14) * (1 - smooth((moodAge - 0.50) / 1.05));
      const settle = 1 - spike;
      return {
        basePitch: 0.22 * settle + 0.54 * spike,
        midPitch: -0.02 * settle + 0.20 * spike,
        tipPitch: 0.10 * settle + 0.12 * spike,
        baseWag: 0.06 * settle * irregularSway(t),
        midWag: 0.05 * settle * irregularSway(t - 0.4),
        tipWag: 0.05 * spike * Math.sin(t * 16) + 0.05 * settle * irregularSway(t - 0.8),
        stiffnessScale: 1.05 + 0.65 * spike,
        gravityScale: 0.94 - 0.32 * spike,
      };
    }
    case 'sad': {
      // Hangs low, heavy, and nearly still.
      return {
        basePitch: -0.10,
        midPitch: -0.08,
        tipPitch: -0.04,
        baseWag: 0.02 * Math.sin(t * 0.45),
        midWag: 0.015 * Math.sin(t * 0.45 - 0.5),
        tipWag: 0.015 * Math.sin(t * 0.45 - 1.0),
        stiffnessScale: 0.72,
        gravityScale: 1.38,
      };
    }
    case 'sleepy': {
      // Low, heavy, slow breathing stillness.
      return {
        basePitch: -0.12,
        midPitch: -0.08,
        tipPitch: -0.03,
        baseWag: 0.015 * Math.sin(t * 0.35),
        midWag: 0.012 * Math.sin(t * 0.35 - 0.5),
        tipWag: 0.012 * Math.sin(t * 0.35 - 1.0),
        stiffnessScale: 0.68,
        gravityScale: 1.45,
      };
    }
    case 'angry': {
      // Held low and taut with sharp irritable lashes at the mid-to-tip.
      const lash = sharpFlick(t, 1.45, 0.52);
      const tension = 0.06 * Math.sin(t * 1.7);
      return {
        basePitch: -0.02,
        midPitch: -0.06 + 0.05 * Math.abs(lash),
        tipPitch: 0.08 + 0.18 * Math.abs(lash),
        baseWag: tension + 0.18 * lash,
        midWag: 0.44 * lash,
        tipWag: 0.62 * lash,
        stiffnessScale: 1.30,
        gravityScale: 0.96,
      };
    }
    case 'shy': {
      // Gently tucked low and wrapped close beside her leg with a tiny nervous tip-curl pulse.
      const shyDrift = 0.035 * Math.sin(t * 0.85);
      const tipPulse = 0.045 * Math.sin(t * 1.45 + 0.7);
      return {
        basePitch: -0.10,
        midPitch: -0.12,
        tipPitch: -0.06 + 0.04 * Math.sin(t * 1.15),
        baseWag: 0.24 + shyDrift,
        midWag: 0.30 + shyDrift,
        tipWag: 0.34 + tipPulse,
        stiffnessScale: 0.95,
        gravityScale: 1.12,
      };
    }
    case 'amused': {
      const w = 2 * Math.PI * 1.15 * t;
      return {
        basePitch: 0.24,
        midPitch: 0.01,
        tipPitch: 0.16,
        baseWag: 0.28 * Math.sin(w),
        midWag: 0.24 * Math.sin(w - 0.7),
        tipWag: 0.26 * Math.sin(w - 1.4),
        stiffnessScale: 1.08,
        gravityScale: 0.92,
      };
    }
    case 'focused': {
      return {
        basePitch: 0.18,
        midPitch: -0.02,
        tipPitch: 0.12,
        baseWag: 0.07 * irregularSway(t * 0.6),
        midWag: 0.06 * irregularSway(t * 0.6 - 0.4),
        tipWag: 0.14 * irregularFlick(t, 5.2, 0.75, 2.1),
        stiffnessScale: 1.12,
        gravityScale: 0.96,
      };
    }
    case 'uncertain': {
      return {
        basePitch: 0.08,
        midPitch: -0.04,
        tipPitch: 0.08,
        baseWag: 0.16 * irregularSway(t * 0.85) + 0.08,
        midWag: 0.15 * irregularSway(t * 0.85 - 0.5) + 0.05,
        tipWag: 0.18 * irregularSway(t * 0.85 - 1.0),
        stiffnessScale: 0.96,
        gravityScale: 1.06,
      };
    }
    case 'thinking': {
      return {
        basePitch: 0.16,
        midPitch: 0.0,
        tipPitch: 0.18,
        baseWag: 0.18 * Math.sin(t * 0.72),
        midWag: 0.18 * Math.sin(t * 0.72 - 0.65),
        tipWag: 0.22 * Math.sin(t * 0.72 - 1.3),
        stiffnessScale: 1.02,
        gravityScale: 0.98,
      };
    }
    default:
      return null;
  }
}

/** Hop / jump impulse: gathers on crouch, lags downward on launch, floats gently at apex, whips down on landing, settles. */
function hopImpulse(hopAge, liftSpeed) {
  let pitch = 0, mid = 0, tip = 0;
  if (hopAge != null && hopAge >= 0 && hopAge < 1.15) {
    const prep = hopAge < 0.15 ? smooth(hopAge / 0.15) : 1 - smooth((hopAge - 0.15) / 0.08);
    const rise = smooth((hopAge - 0.13) / 0.08) * (1 - smooth((hopAge - 0.34) / 0.10));
    const apex = smooth((hopAge - 0.30) / 0.09) * (1 - smooth((hopAge - 0.45) / 0.10));
    const whip = smooth((hopAge - 0.44) / 0.06) * (1 - smooth((hopAge - 0.60) / 0.18));
    const rebound = smooth((hopAge - 0.64) / 0.10) * (1 - smooth((hopAge - 0.84) / 0.28));
    // Rising: tail trails downward behind her; apex: floats up softly; landing: whips down clearly, then soft rebound.
    pitch = -0.10 * prep - 0.28 * rise + 0.12 * apex - 0.32 * whip + 0.12 * rebound;
    mid   = -0.05 * prep - 0.16 * rise + 0.10 * apex - 0.22 * whip + 0.08 * rebound;
    tip   =  0.02 * prep - 0.12 * rise + 0.12 * apex - 0.16 * whip + 0.10 * rebound;
  } else if (liftSpeed) {
    // Window jump up/down vertical lag (restrained so it never flips over her back).
    const v = clamp(liftSpeed, -2.0, 2.0);
    pitch += clamp(-0.08 * v, -0.18, 0.18);
    mid   += clamp(-0.05 * v, -0.12, 0.12);
    tip   += clamp(-0.04 * v, -0.10, 0.10);
  }
  return [pitch, mid, tip];
}

const JOINT_WEIGHTS = [
  // [baseW, midW, tipW] for the 6 joints FoxTail1_01 … FoxTail5_end_01
  [1.00, 0.00, 0.00],
  [0.55, 0.45, 0.00],
  [0.20, 0.80, 0.00],
  [0.00, 0.72, 0.28],
  [0.00, 0.25, 0.75],
  [0.00, 0.00, 1.00],
];

/** Write a hips-aligned [pitch, yaw, roll] into `dst` from scalar (pitch, wag).
 *  Both -yaw and +roll swing a backward/downward tail toward +X (her left), so wag reads cleanly at any lift angle. */
function packAngle(pitch, wag, dst) {
  dst[0] = clamp(pitch, -1.15, 1.25);
  dst[1] = clamp(-0.55 * wag, -1.15, 1.15);
  dst[2] = clamp(0.85 * wag, -1.15, 1.15);
}

/** Allocate a reusable output container for `tailPose`. */
export function createTailOutput(count = 6) {
  return {
    joints: Array.from({ length: count }, () => [0, 0, 0]),
    stiffnessScale: 1,
    gravityScale: 1,
    ledgeWeight: 0,
  };
}

/** Compute this frame's smoothly blended fox-tail pose from Aria's state, mood, and motion.
 *  Writes into `out` (zero per-frame allocations) and returns `out`. */
export function tailPose(tailState, input = {}, dt = 1 / 60, out = createTailOutput(6)) {
  const {
    t = 0,
    state = 'idle',
    mood = '',
    moodStrength = 0,
    asleep = false,
    dozing = false,
    sitting = 0,
    sitSide = 1,
    perched = 0,
    perchSide = 1,
    dangleLeg = 0,
    walking = 0,
    walkPhase = 0,
    hipYaw = 0,
    hopAge = null,
    liftSpeed = 0,
    bob = 0,
    ambientBob = 0,
    beatPhase = 0,
    talk = 0,
    spokenBeat = 0,
    held = 0,
    carrySway = 0,
    gesture = '',
    gestureW = 0,
    gestureSide = 1,
    hoverPerk = 0,
  } = input;

  // Track mood onset time so `surprised` does a quick stiff raise then relaxes smoothly.
  const activeMood = moodStrength > 0.05 ? String(mood || '') : '';
  if (activeMood !== tailState.lastMood) {
    tailState.lastMood = activeMood;
    tailState.moodStart = t;
  }
  const moodAge = Math.max(0, t - tailState.moodStart);

  // 1. Base awake idle: relaxed fluffy S-curve hanging behind her legs, slow irregular sway, occasional lazy tip flick.
  const idleSway = irregularSway(t * 0.62);
  const lazyFlick = irregularFlick(t, 6.4, 2.25, 0.7);
  let basePitch = 0.14 + 0.015 * Math.sin(t * 0.62);
  let midPitch  = -0.04 + 0.015 * Math.sin(t * 0.48 + 1.2);
  let tipPitch  = 0.10 + 0.022 * Math.sin(t * 0.68 - 0.5) + 0.07 * Math.abs(lazyFlick);
  let baseWag   = 0.11 * idleSway;
  let midWag    = 0.12 * irregularSway(t * 0.62 - 0.55);
  let tipWag    = 0.15 * irregularSway(t * 0.62 - 1.10) + 0.21 * lazyFlick;
  let kScale = 1.0;
  let gScale = 1.0;

  // 2. State flavour (listening / thinking / speaking; companion stays awake idle).
  if (state === 'listening') {
    basePitch += 0.08;
    tipPitch += 0.06;
    baseWag *= 0.65;
    midWag *= 0.70;
    tipWag = 0.14 * irregularSway(t * 0.8 - 0.7) + 0.16 * lazyFlick;
  } else if (state === 'thinking') {
    basePitch = 0.16;
    midPitch = 0.0;
    tipPitch = 0.18;
    baseWag = 0.18 * Math.sin(t * 0.75);
    midWag = 0.20 * Math.sin(t * 0.75 - 0.65);
    tipWag = 0.24 * Math.sin(t * 0.75 - 1.3);
  } else if (state === 'speaking' && talk > 0.01) {
    const speakW = clamp(talk, 0, 1);
    const beat = clamp(spokenBeat, 0, 1);
    basePitch += 0.11 * speakW + 0.08 * beat;
    tipPitch += 0.09 * speakW + 0.10 * beat;
    baseWag += (0.19 * Math.sin(t * 3.1) + 0.10 * beat * Math.sin(t * 5.2)) * speakW;
    midWag  += 0.22 * Math.sin(t * 3.1 - 0.6) * speakW;
    tipWag  += (0.26 * Math.sin(t * 3.1 - 1.2) + 0.08 * beat * Math.cos(t * 4.4)) * speakW;
  }

  const hPerk = !asleep && held <= 0.01 ? clamp(hoverPerk, 0, 1) : 0;
  if (hPerk > 0.01) {
    basePitch += 0.08 * hPerk;
    tipPitch  += 0.18 * hPerk;
    tipWag    += 0.16 * hPerk * Math.sin(t * 4.2);
  }

  // 2b. Gesture-synced fox-tail choreography (gives showcase idles & wave genuine fox-girl personality).
  const gW = clamp(gestureW, 0, 1);
  if (gW > 0.01 && gesture) {
    const gs = gestureSide >= 0 ? 1 : -1;
    if (gesture === 'tailGlance') {
      // Proudly lifts & curves toward her glancing side with a playful double-swish so she admires a lively tail.
      const swish = Math.sin(2 * Math.PI * 1.45 * t);
      basePitch += (0.34 - basePitch) * 0.85 * gW;
      midPitch  += (0.08 - midPitch) * 0.85 * gW;
      tipPitch  += (0.28 + 0.08 * Math.sin(t * 3.2) - tipPitch) * 0.85 * gW;
      baseWag   += (gs * 0.34 + 0.22 * swish - baseWag) * 0.85 * gW;
      midWag    += (gs * 0.38 + 0.26 * Math.sin(2 * Math.PI * 1.45 * t - 0.55) - midWag) * 0.85 * gW;
      tipWag    += (gs * 0.34 + 0.32 * Math.sin(2 * Math.PI * 1.45 * t - 1.10) - tipWag) * 0.85 * gW;
      kScale    += (1.18 - kScale) * gW;
      gScale    += (0.84 - gScale) * gW;
    } else if (gesture === 'wave') {
      // Warm welcoming wag in sync with her friendly wave.
      const w = 2 * Math.PI * 1.85 * t;
      basePitch += (0.28 - basePitch) * 0.7 * gW;
      tipPitch  += (0.16 - tipPitch) * 0.7 * gW;
      baseWag   += (0.38 * Math.sin(w) - baseWag) * 0.75 * gW;
      midWag    += (0.34 * Math.sin(w - 0.6) - midWag) * 0.75 * gW;
      tipWag    += (0.32 * Math.sin(w - 1.2) - tipWag) * 0.75 * gW;
    } else if (gesture === 'cozyClasp') {
      // Cozy, gentle side curl that sways softly beside her hip.
      const s = Math.sin(t * 1.2);
      basePitch += (0.06 - basePitch) * 0.55 * gW;
      baseWag   += (gs * 0.24 + 0.14 * s - baseWag) * 0.6 * gW;
      midWag    += (gs * 0.28 + 0.16 * Math.sin(t * 1.2 - 0.5) - midWag) * 0.6 * gW;
      tipWag    += (gs * 0.26 + 0.18 * Math.sin(t * 1.2 - 1.0) - tipWag) * 0.6 * gW;
    } else if (gesture === 'daydream') {
      // Buoyant dreamy float wave matching her stargazing hand.
      const d = Math.sin(t * 1.15);
      basePitch += (0.24 + 0.04 * d - basePitch) * 0.65 * gW;
      tipPitch  += (0.22 + 0.06 * Math.sin(t * 1.15 - 0.8) - tipPitch) * 0.65 * gW;
      baseWag   += (0.18 * d - baseWag) * 0.6 * gW;
      tipWag    += (0.24 * Math.sin(t * 1.15 - 1.0) - tipWag) * 0.6 * gW;
      gScale    += (0.88 - gScale) * 0.6 * gW;
    } else if (gesture === 'hairPlay') {
      // Soft graceful sway balancing her hip shift.
      basePitch += (0.20 - basePitch) * 0.5 * gW;
      baseWag   += (-gs * 0.20 + 0.12 * Math.sin(t * 1.3) - baseWag) * 0.55 * gW;
      tipWag    += (-gs * 0.18 + 0.18 * Math.sin(t * 1.3 - 0.9) - tipWag) * 0.55 * gW;
    }
  }

  // 3. Mood layer (blends over idle/state cleanly by moodStrength; yields briefly during a hop so physical lag/whip reads cleanly).
  const hopActive = hopAge != null && hopAge >= 0 && hopAge < 0.95;
  const hopMask = hopActive ? smooth((hopAge - 0.65) / 0.30) : 1;
  const mt = activeMood ? moodTailTarget(activeMood, t, moodAge) : null;
  if (mt) {
    const mw = clamp(moodStrength, 0, 1) * hopMask;
    basePitch += (mt.basePitch - basePitch) * mw;
    midPitch  += (mt.midPitch - midPitch) * mw;
    tipPitch  += (mt.tipPitch - tipPitch) * mw;
    baseWag   += (mt.baseWag - baseWag) * mw;
    midWag    += (mt.midWag - midWag) * mw;
    tipWag    += (mt.tipWag - tipWag) * mw;
    kScale    += (mt.stiffnessScale - kScale) * mw;
    gScale    += (mt.gravityScale - gScale) * mw;
  }

  // 4. Music bob: rhythmic sway on the beat (one side per beat, gentle buoyant lift).
  const bobW = clamp(bob, 0, 1);
  if (bobW > 0.005) {
    const phase = Math.PI * beatPhase;
    const bounce = 0.5 + 0.5 * Math.cos(2 * phase);
    basePitch += (0.24 + 0.05 * bounce - basePitch) * 0.6 * bobW;
    midPitch  += (0.00 + 0.04 * bounce - midPitch) * 0.6 * bobW;
    tipPitch  += (0.12 + 0.06 * bounce - tipPitch) * 0.6 * bobW;
    baseWag   += (0.44 * Math.sin(phase) - baseWag) * 0.90 * bobW;
    midWag    += (0.42 * Math.sin(phase - 0.55) - midWag) * 0.90 * bobW;
    tipWag    += (0.44 * Math.sin(phase - 1.15) - tipWag) * 0.90 * bobW;
    kScale    += (1.14 - kScale) * 0.55 * bobW;
  }
  // Faint shared music bleed when music is playing even if Aria isn't doing a full-body bob
  const ambW = Math.max(0, clamp(ambientBob, 0, 1) - bobW);
  if (ambW > 0.01) {
    const phase = Math.PI * beatPhase;
    const pulse = 0.5 + 0.5 * Math.cos(2 * phase);
    tipPitch += 0.045 * ambW * pulse;
    midWag   += 0.11 * ambW * Math.sin(phase);
    tipWag   += 0.18 * ambW * Math.sin(phase - 0.85);
  }

  // 5. Walking: trails behind in a graceful balance arc and swings opposite her hips.
  const walkW = clamp(walking, 0, 1);
  if (walkW > 0.005) {
    const counter = -Math.sin(walkPhase) - 0.6 * hipYaw;
    const counterMid = -Math.sin(walkPhase - 0.55);
    const counterTip = -Math.sin(walkPhase - 1.15);
    basePitch += (0.26 - basePitch) * 0.85 * walkW;
    midPitch  += (0.04 - midPitch) * 0.85 * walkW;
    tipPitch  += (0.10 - tipPitch) * 0.85 * walkW;
    baseWag   += (0.38 * counter - baseWag) * 0.90 * walkW;
    midWag    += (0.38 * counterMid - midWag) * 0.90 * walkW;
    tipWag    += (0.40 * counterTip - tipWag) * 0.90 * walkW;
    kScale    += (1.08 - kScale) * walkW;
    gScale    += (0.90 - gScale) * walkW;
  }

  // 6. Hop / jump vertical inertia: lags down on rise, whips down on landing, settles.
  const [hp, hm, ht] = hopImpulse(hopAge, liftSpeed);
  basePitch += hp;
  midPitch  += hm;
  tipPitch  += ht;

  // 7. Floor sitting: rests smoothly ON TOP of the floor and curls horizontally around beside her visible side.
  const sitW = clamp(sitting, 0, 1);
  if (sitW > 0.005) {
    const curlDir = sitSide >= 0 ? -1 : 1; // near/visible side when rotated by sit.side * SEAT_YAW
    const calm = asleep || dozing ? 0.08 : 1.0;
    const tipDrift = calm * (0.04 * irregularSway(t * 0.6) + 0.07 * lazyFlick);
    const sitBasePitch = 0.10;
    const sitMidPitch  = -0.04;
    const sitTipPitch  = 0.06;
    const sitBaseWag   = curlDir * 0.54;
    const sitMidWag    = curlDir * 0.58;
    const sitTipWag    = curlDir * 0.46 + tipDrift;
    // Let active standing moods add subtle flavour without pulling the tail into the floor or under her legs.
    basePitch = basePitch * (1 - sitW) + (sitBasePitch + 0.12 * (basePitch - 0.14) * calm) * sitW;
    midPitch  = midPitch  * (1 - sitW) + sitMidPitch * sitW;
    tipPitch  = tipPitch  * (1 - sitW) + (sitTipPitch + 0.14 * (tipPitch - 0.10) * calm) * sitW;
    baseWag   = baseWag   * (1 - sitW) + (sitBaseWag + 0.14 * baseWag * calm) * sitW;
    midWag    = midWag    * (1 - sitW) + (sitMidWag + 0.18 * midWag * calm) * sitW;
    tipWag    = tipWag    * (1 - sitW) + (sitTipWag + 0.22 * tipWag * calm) * sitW;
    kScale    = kScale    * (1 - sitW) + (asleep ? 0.84 : 1.02) * sitW;
    gScale    = gScale    * (1 - sitW) + 1.02 * sitW;
  }

  // 8. Perched on a window edge: drapes down over the edge beside/behind her, curls softly into silhouette, and swings with dangling legs.
  const perchW = clamp(perched, 0, 1);
  if (perchW > 0.005) {
    const edgeSide = perchSide >= 0 ? -1 : 1;
    const calm = asleep || dozing ? 0.12 : 1.0;
    const legSwing = clamp(dangleLeg, -0.6, 0.6) * calm;
    const pBasePitch = 0.12 + 0.08 * legSwing;
    const pMidPitch  = -0.05 + 0.06 * legSwing;
    const pTipPitch  = 0.14;
    const pBaseWag   = edgeSide * 0.36 + 0.34 * legSwing + 0.07 * irregularSway(t * 0.8) * calm;
    const pMidWag    = edgeSide * 0.32 + 0.40 * legSwing + 0.09 * irregularSway(t * 0.8 - 0.5) * calm;
    const pTipWag    = edgeSide * 0.24 + 0.48 * legSwing + 0.14 * irregularSway(t * 0.8 - 1.0) * calm;
    basePitch = basePitch * (1 - perchW) + (pBasePitch + 0.22 * (basePitch - 0.14) * calm) * perchW;
    midPitch  = midPitch  * (1 - perchW) + pMidPitch * perchW;
    tipPitch  = tipPitch  * (1 - perchW) + (pTipPitch + 0.22 * (tipPitch - 0.10) * calm) * perchW;
    baseWag   = baseWag   * (1 - perchW) + (pBaseWag + 0.24 * baseWag * calm) * perchW;
    midWag    = midWag    * (1 - perchW) + (pMidWag + 0.28 * midWag * calm) * perchW;
    tipWag    = tipWag    * (1 - perchW) + (pTipWag + 0.32 * tipWag * calm) * perchW;
    kScale    = kScale    * (1 - perchW) + 0.88 * perchW;
    gScale    = gScale    * (1 - perchW) + 1.24 * perchW;
  }

  // 9. Sleeping / dozing (standing or seated): quiet, curled softly around her and still.
  const sleepW = asleep ? 1 : dozing ? 0.85 : 0;
  if (sleepW > 0.01 && sitW < 0.5 && perchW < 0.5) {
    const s = 1 - sitW - perchW;
    const w = clamp(sleepW * s, 0, 1);
    basePitch += (-0.10 - basePitch) * w;
    midPitch  += (-0.10 - midPitch) * w;
    tipPitch  += (-0.06 - tipPitch) * w;
    baseWag   += (0.28 - baseWag) * w;
    midWag    += (0.36 - midWag) * w;
    tipWag    += (0.34 - tipWag) * w;
    kScale    += (0.76 - kScale) * w;
    gScale    += (1.32 - gScale) * w;
  }

  // 10. Being carried / dragged: damp procedural wag and trail visibly with the carry swing (no jitter or explosion).
  const heldW = clamp(held, 0, 1);
  if (heldW > 0.01) {
    const trail = clamp(carrySway, -0.65, 0.65);
    basePitch += (0.14 - basePitch) * 0.7 * heldW;
    midPitch  += (-0.02 - midPitch) * 0.7 * heldW;
    tipPitch  += (0.04 - tipPitch) * 0.7 * heldW;
    baseWag   += (0.72 * trail - baseWag) * 0.88 * heldW;
    midWag    += (0.85 * trail - midWag) * 0.88 * heldW;
    tipWag    += (0.92 * trail - tipWag) * 0.88 * heldW;
    kScale    += (0.86 - kScale) * heldW;
    gScale    += (1.12 - gScale) * heldW;
  }

  // Smooth all channels so mood/state/posture changes never pop (ease's `over` is ~95% arrival time in seconds).
  const fast = (hopAge != null && hopAge < 0.9) || (activeMood === 'surprised' && moodAge < 0.45) || activeMood === 'angry';
  const over = fast ? 0.18 : 0.45;
  const overPhys = fast ? 0.25 : 0.55;
  tailState.basePitch = ease(tailState.basePitch, basePitch, dt, over);
  tailState.midPitch  = ease(tailState.midPitch, midPitch, dt, over);
  tailState.tipPitch  = ease(tailState.tipPitch, tipPitch, dt, over);
  tailState.baseWag   = ease(tailState.baseWag, baseWag, dt, over);
  tailState.midWag    = ease(tailState.midWag, midWag, dt, over);
  tailState.tipWag    = ease(tailState.tipWag, tipWag, dt, over);
  tailState.stiffnessScale = ease(tailState.stiffnessScale, kScale, dt, overPhys);
  tailState.gravityScale   = ease(tailState.gravityScale, gScale, dt, overPhys);
  tailState.ledgeWeight    = ease(tailState.ledgeWeight, perchW, dt, 0.28);

  // Distribute base/mid/tip channels across the 6 joints.
  const n = out.joints.length;
  for (let i = 0; i < n; i++) {
    const w = JOINT_WEIGHTS[Math.min(i, JOINT_WEIGHTS.length - 1)];
    const p = tailState.basePitch * w[0] + tailState.midPitch * w[1] + tailState.tipPitch * w[2];
    const g = tailState.baseWag   * w[0] + tailState.midWag   * w[1] + tailState.tipWag   * w[2];
    packAngle(p, g, out.joints[i]);
  }
  out.stiffnessScale = tailState.stiffnessScale;
  out.gravityScale = tailState.gravityScale;
  out.ledgeWeight = tailState.ledgeWeight;
  return out;
}
