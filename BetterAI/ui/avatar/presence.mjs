// Deterministic timing shared by the desktop scenes and their tests.
import { pianoStage, pianoBody, FACE_PARTS, blinkWeight } from './logic.mjs';

export const ACKNOWLEDGEMENTS = ['noteSaved', 'timerSaved', 'taskDone'];
const smooth = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

export function acknowledgement(name, elapsed) {
  if (!ACKNOWLEDGEMENTS.includes(name) || elapsed < 0 || elapsed >= 2.4) return null;
  return { shown: smooth(elapsed / 0.3) * (1 - smooth((elapsed - 1.6) / 0.8)),
           lift: 0.07 * smooth(elapsed / 2.4), nod: 0.09 * Math.sin(Math.PI * smooth(elapsed / 0.7)) * (1 - smooth((elapsed - 0.7) / 0.2)) };
}

export function focusStage(elapsed, on, from = null) {
  const stage = pianoStage(elapsed, on);
  if (from) {
    for (const k of Object.keys(stage)) stage[k] = on ? from[k] + (1 - from[k]) * stage[k] : from[k] * stage[k];
  }
  for (const k of Object.keys(stage)) stage[k] = Math.max(0, Math.min(1, stage[k]));
  return stage;
}

export function writing(t) {
  const pause = smooth((t % 13 - 9) / 0.7) * (1 - smooth((t % 13 - 11.5) / 0.8));
  return { x: -0.06 + 0.018 * Math.sin(t * 5.5) + 0.015 * Math.sin(t * 0.7),
           z: 0.012 * Math.sin(t * 3.7), lift: 0.06 * pause, pause };
}

export function focusBody(stage, t) {
  const w = writing(t);
  return pianoBody(stage, { glance: w.pause * 0.5, sway: 0.005 * Math.sin(t * 0.8), toward: 0,
                           lean: 0.06 * (1 - w.pause), breath: 0, nod: 0 });
}

/** Additive conversational poses. Sparse movements with preparation, a hold and
 * a slower release; elapsed is relative to the current conversation state.
 * Voice activity controls strength, never the speed of a gesture. */
export function activeBody(state, elapsed, activity = 0, variation = 0) {
  // A repeatable variation per turn: different pace, size and leading hand.
  // Keep time continuous within a turn, including the quiet gaps between cycles.
  const v = Math.abs(Math.floor(variation)) % 5;
  const pace = [1, 0.91, 1.07, 0.96, 1.12][v];
  const size = [1, 0.82, 0.94, 0.88, 0.76][v];
  const t = Math.max(0, elapsed) * pace, a = Math.max(0, Math.min(1, activity)) * size;
  const enter = smooth(t / 0.7);
  const pulse = (at, rise, hold, fall) => smooth(at / rise) * (1 - smooth((at - rise - hold) / fall));
  if (state === 'listening') {
    // leaning in a little while you talk; her nods come at your pauses (listenStep, listenNod), not on a clock
    return { chest: [0.025 * a * enter, 0, 0] };
  }
  if (state === 'thinking') {
    const phase = t % 9.3;
    const consider = pulse(phase - 0.8, 1.1, 1.3, 1.6) * enter;
    // Keep the chin hand in place; only a small shift of the head and free shoulder.
    return { head: [0.025 * consider, -0.055 * consider, 0.035 * consider],
      leftShoulder: [0, 0, 0.045 * consider],
      leftHand: [0.06 * consider, 0, 0] };
  }
  if (state === 'speaking') {
    const cycle = Math.floor(t / 6.8), phase = t % 6.8;
    const side = (cycle + v) % 2 ? 'left' : 'right', sign = side === 'right' ? 1 : -1;
    const offer = pulse(phase - 0.35, 0.65, 0.65, 1.25) * a * enter;
    const wrist = pulse(phase - 0.55, 0.65, 0.5, 1.25) * a * enter;
    const settle = pulse(phase - 3.9, 0.4, 0.12, 0.8) * a * enter;
    return { [side + 'UpperArm']: [-0.16 * offer, 0, -sign * 0.06 * offer],
      [side + 'LowerArm']: [0, sign * 0.5 * offer, 0],
      [side + 'Hand']: [-0.1 * wrist, sign * 0.16 * wrist, 0],
      [side + 'Shoulder']: [0, 0, -sign * 0.035 * offer],
      chest: [0.025 * offer, sign * 0.035 * offer, 0],
      head: [0.045 * settle, 0, -sign * 0.035 * offer] };
  }
  return {};
}


/** Whole-body language added on top of the state pose: the chest and shoulders move with stressed syllables, a
 *  happy mood lifts the chest and makes small quick moves, shy hands and shoulders come in, tired shoulders drop,
 *  and listening tilts her head toward you. Angles are radians, deliberately small (1–2°), and additive so they
 *  still show over a sitting or walking clip. */
export function bodyLanguage({ state = 'idle', mood = null, strength = 0, tired = 0, beat = 0, activity = 0, t = 0 } = {}, out = null) {
  const dst = out || { bones: {} };
  if (!dst.bones) dst.bones = {};
  for (const name in dst.bones) { const a = dst.bones[name]; a[0] = a[1] = a[2] = 0; }
  const add = (name, x, y, z) => {
    const a = dst.bones[name] || (dst.bones[name] = [0, 0, 0]);
    a[0] += x; a[1] += y; a[2] += z;
  };
  const s = Math.max(0, Math.min(1, strength)), tr = Math.max(0, Math.min(1, tired));
  if (state === 'speaking' || state === 'listening') {
    add('chest', 0.010 * beat, 0, 0);
    add('head', 0.012 * beat, 0, 0);
    add('leftShoulder', 0, 0, -0.006 * beat);
    add('rightShoulder', 0, 0, 0.006 * beat);
  }
  if (state === 'listening') {
    add('head', 0, 0, 0.025 * activity);
    add('neck', 0, 0, 0.010 * activity);
  }
  if (mood === 'amused' && s > 0) {
    add('chest', -0.018 * s, 0, 0);
    add('head', -0.012 * s, 0, 0.004 * Math.sin(t * 2.2) * s);
    add('leftShoulder', 0, 0, 0.010 * s);
    add('rightShoulder', 0, 0, -0.010 * s);
  } else if (mood === 'uncertain' && s > 0) {
    add('chest', 0.020 * s, 0, 0);
    add('head', 0.035 * s, 0, -0.018 * s);
  }
  if (tr > 0) {
    add('leftShoulder', 0, 0, -0.020 * tr);
    add('rightShoulder', 0, 0, 0.020 * tr);
    add('chest', 0.018 * tr, 0, 0);
    add('head', 0.025 * tr, 0, 0);
  }
  return dst;
}

// ── listening: a nod when you pause, not on a clock ──

/** How loud the microphone has to be to count as your voice (`on`), and quiet enough to count as a pause (`off`):
 *  in between it stays what it was. A pause after at least `bout` seconds of talking that lasts `pause` seconds
 *  gets an acknowledgement, at most once in `gap` seconds; one lasts `length` s. A pause over `forget` s ends what
 *  you were saying without one. */
export const LISTEN = { on: 0.025, off: 0.012, bout: 1.2, pause: 0.45, gap: 7, length: 0.95, forget: 1.5 };

/** One step of following your voice (`level`: the microphone, `dt` seconds): { talking, bout (seconds of talking
 *  so far, short gaps between words included), quiet (seconds of quiet), sinceNod, nod (seconds into an
 *  acknowledgement, or null), count (how many so far) }. `prev` null starts afresh. */
export function listenStep(prev, level, dt) {
  const s = prev ? { ...prev } : { talking: false, bout: 0, quiet: 0, sinceNod: Infinity, nod: null, count: 0 };
  s.sinceNod += dt;
  if (s.nod != null && (s.nod += dt) >= LISTEN.length) s.nod = null;
  s.talking = level > (s.talking ? LISTEN.off : LISTEN.on);
  if (s.talking) [s.bout, s.quiet] = [s.bout + dt, 0];
  else {
    s.quiet += dt;
    if (s.bout >= LISTEN.bout && s.quiet >= LISTEN.pause) {
      if (s.sinceNod >= LISTEN.gap && s.nod == null) [s.nod, s.sinceNod, s.count] = [0, 0, s.count + 1];
      s.bout = 0;                                     // (too soon after the last one: this pause goes by quietly)
    } else if (s.quiet >= LISTEN.forget) s.bout = 0;
  }
  return s;
}

/** While she isn't listening (thinking, speaking): what you were saying and a nod under way are dropped,
 *  but how many she gave and how long ago the last one was go on, so a quick back-and-forth doesn't get a nod
 *  every turn and they keep taking turns between a dip and a tilt. */
export function listenAway(s, dt) {
  return s && { ...s, talking: false, bout: 0, quiet: 0, nod: null, sinceNod: s.sinceNod + dt };
}

/** The acknowledgement `listenStep` started, as angles added to her pose: a small dip of her head (the neck a
 *  moment behind it, her shoulders softening last), or every other time a small tilt of the head. {} when none. */
export function listenNod(s) {
  if (!s || s.nod == null) return {};
  const at = s.nod, pulse = (x, rise, fall) => smooth(x / rise) * (1 - smooth((x - rise) / fall));
  const soften = pulse(at - 0.25, 0.25, 0.45);
  if (s.count % 2) {
    const dip = pulse(at, 0.18, 0.47), neck = pulse(at - 0.05, 0.18, 0.47);
    return { head: [0.10 * dip, 0, 0.015 * dip], neck: [0.038 * neck, 0, 0],
             chest: [0.014 * soften, 0, 0],
             leftShoulder: [0, 0, -0.024 * soften], rightShoulder: [0, 0, 0.022 * soften] };
  }
  const side = s.count % 4 ? -1 : 1, tilt = pulse(at, 0.3, 0.6), neck = pulse(at - 0.06, 0.3, 0.55);
  return { head: [0.024 * tilt, 0, 0.085 * side * tilt], neck: [0, 0, 0.028 * side * neck],
           leftShoulder: [0, 0, -0.018 * soften], rightShoulder: [0, 0, 0.016 * soften] };
}

/** Brief body-language cues on actual state changes: non-linear anticipation micro-gather, brisk intake/exhale
 *  with subtle overshoot, and cascading chest -> neck -> head + asymmetric shoulder settle. */
export function turnCue(from, to, elapsed) {
  const empty = { bones: {}, attention: 0 };
  if (from === to || elapsed < 0 || elapsed >= 2.2) return empty;
  const envelope = smooth(elapsed / 0.22) * (1 - smooth((elapsed - 0.65) / 1.55));
  if (to === 'speaking') {
    const fromThink = from === 'thinking' ? 1.25 : 1.0;
    // Brief forward anticipation dip (0..0.14 s) into a brisk intake lift + soft overshoot settle (< 0.004 rad @ 120 Hz)
    const anti = Math.sin(Math.PI * smooth(elapsed / 0.14)) * (elapsed < 0.14 ? 1 : 0);
    const chestEnv = smooth((elapsed - 0.06) / 0.25) * (1 - smooth((elapsed - 0.65) / 1.55));
    const pop = Math.sin(Math.PI * smooth((elapsed - 0.22) / 0.40)) * (elapsed >= 0.22 && elapsed < 0.62 ? 1 : 0);
    const neckEnv = smooth((elapsed - 0.09) / 0.26) * (1 - smooth((elapsed - 0.68) / 1.50));
    const headEnv = smooth((elapsed - 0.12) / 0.28) * (1 - smooth((elapsed - 0.72) / 1.46));
    const shL = smooth((elapsed - 0.04) / 0.24) * (1 - smooth((elapsed - 0.48) / 1.12));
    const shR = smooth((elapsed - 0.08) / 0.24) * (1 - smooth((elapsed - 0.52) / 1.12));
    return { bones: {
      spine: [(-0.014 * chestEnv + 0.002 * anti) * fromThink, 0, 0],
      chest: [(-0.040 * chestEnv - 0.006 * pop + 0.004 * anti) * fromThink, 0, 0],
      neck: [(-0.020 * neckEnv - 0.003 * pop + 0.002 * anti) * fromThink, 0, 0],
      head: [(-0.032 * headEnv - 0.004 * pop + 0.003 * anti) * fromThink, 0, 0.022 * fromThink * headEnv],
      leftShoulder: [0, 0, 0.024 * fromThink * shL],
      rightShoulder: [0, 0, -0.020 * fromThink * shR] }, attention: 0 };
  }
  if (from === 'speaking' && (to === 'listening' || to === 'idle')) {
    // Give the floor back: subtle upward poise release -> soft forward settle, asymmetric shoulders, prompt attention.
    const spineEnv = smooth(elapsed / 0.22) * (1 - smooth((elapsed - 0.65) / 1.55));
    const chestEnv = smooth((elapsed - 0.03) / 0.22) * (1 - smooth((elapsed - 0.68) / 1.50));
    const settlePop = Math.sin(Math.PI * smooth((elapsed - 0.18) / 0.42)) * (elapsed >= 0.18 && elapsed < 0.60 ? 1 : 0);
    const headEnv = smooth((elapsed - 0.06) / 0.24) * (1 - smooth((elapsed - 0.70) / 1.48));
    const shL = smooth(elapsed / 0.22) * (1 - smooth((elapsed - 0.64) / 1.54));
    const shR = smooth((elapsed - 0.04) / 0.22) * (1 - smooth((elapsed - 0.68) / 1.50));
    return { bones: {
      spine: [0.010 * spineEnv, 0, 0],
      chest: [0.022 * chestEnv + 0.005 * settlePop, 0, 0],
      neck: [0.008 * headEnv, 0, 0.016 * headEnv],
      head: [0.018 * headEnv + 0.004 * settlePop, 0, 0.052 * headEnv],
      leftShoulder: [0, 0, -0.028 * shL],
      rightShoulder: [0, 0, 0.024 * shR] }, attention: envelope };
  }
  return empty;
}

export const WINDOW_VISIT = { distance: 0.23, duration: 4.8, maxWalk: 1.8 };

/** Visible window edges in model units, relative to her centre. Stop outside the
 * window, within the desktop's travel bounds. Prefer a different window next. */
export function planWindowVisit(edges, room, random = 0, lastId = null) {
  const candidates = (edges || []).filter(e => Number.isFinite(e?.x) && (e.out === -1 || e.out === 1))
    .map(e => ({ ...e, dx: e.x + e.out * WINDOW_VISIT.distance }))
    .filter(e => room && e.dx >= -room.left && e.dx <= room.right && Math.abs(e.dx) <= WINDOW_VISIT.maxWalk);
  const fresh = candidates.filter(e => e.id !== lastId);
  const choices = fresh.length ? fresh : candidates;
  if (!choices.length) return null;
  const weights = choices.map(e => 1 / (0.5 + Math.abs(e.dx)));
  let pick = Math.max(0, Math.min(1, random)) * weights.reduce((a, b) => a + b, 0);
  return choices.find((e, i) => (pick -= weights[i]) < 0) || choices.at(-1);
}

/** Settle, reach, rest a palm on the edge, look up, then release. The reach is
 * solved against the real rig by the renderer; these are small body offsets. */
export function windowVisitMotion(elapsed, out = 1, cutElapsed = null) {
  if (elapsed < 0 || elapsed >= WINDOW_VISIT.duration) return null;
  const w = smooth((elapsed - 0.35) / 1.0) * (1 - smooth((elapsed - 3.35) / 1.1));
  const release = cutElapsed == null ? 1 : 1 - smooth(cutElapsed / 0.55);
  if (release === 0) return null;
  const weight = w * release;
  const glance = smooth((elapsed - 1.4) / 0.7) * (1 - smooth((elapsed - 2.9) / 0.6));
  const peekIn = smooth((elapsed - 1.1) / 0.65) * (1 - smooth((elapsed - 3.1) / 0.75));
  return { weight, side: out === 1 ? 'right' : 'left',
    look: [-out * 0.6 * weight, (0.12 + 0.3 * glance) * weight],
    bones: { spine: [0.035 * peekIn * weight, -out * 0.025 * weight, out * 0.02 * peekIn * weight],
      chest: [0.025 * peekIn * weight, -out * 0.055 * weight, out * 0.030 * weight],
      neck: [-0.025 * glance * weight, -out * 0.035 * weight, 0],
      head: [-0.045 * glance * weight, -out * 0.06 * weight, out * 0.065 * weight] } };
}

export const CHARACTER_MOODS = ['curious', 'uncertain', 'focused', 'amused'];
/** Expression and recurring mannerism share one envelope. No sentiment is
 * inferred from volume: moods come from a known gesture/state or explicit cue. */
export function characterAccent(mood, strength = 1) {
  const w = Math.max(0, Math.min(1, strength));
  const face = { curious: 0, uncertain: 0, focused: 0, amused: 0 };
  if (!CHARACTER_MOODS.includes(mood)) return { face, bones: {} };
  face[mood] = w;
  const bones = mood === 'curious' ? { head: [0, 0, 0.055 * w], neck: [0, 0, 0.018 * w] }
    : mood === 'uncertain' ? { head: [0.025 * w, -0.035 * w, -0.07 * w], leftShoulder: [0, 0, 0.045 * w] }
    : mood === 'amused' ? {}
    : { head: [0.018 * w, 0, 0] };
  return { face, bones };
}


// ── body moods ───────────────────────────────────────────────────────────────
// Her face is only a few dozen pixels wide on the desktop, so a mood has to reach her shoulders, arms and weight
// too. These are offsets from the standing pose, or from the sitting pose (legs and hips are dropped when she is
// sitting or walking). `bodyMood` adds a small, slow motion; the renderer eases the result in and out.
export const BODY_MOODS = ['curious', 'uncertain', 'focused', 'amused', 'happy', 'excited', 'sad', 'surprised',
                           'angry', 'sleepy', 'shy', 'thinking'];
const BODY_LEGS = new Set(['hips', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot']);
const BODY_ARMS = new Set(['leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm',
                           'rightLowerArm', 'leftHand', 'rightHand']);
// The arm bones a mood can place. Their values are the pose we want (as in logic.mjs POSES), not offsets: the
// renderer blends these over the arm bones while she stands or sits, so her idle swing cannot drag a hand away.
const ARM_REST = {
  leftShoulder: [0, 0, -0.06], rightShoulder: [0, 0, 0.06],
  leftUpperArm: [0.06, 0, -1.3], rightUpperArm: [0.06, 0, 1.3],
  leftLowerArm: [0, -0.3, 0], rightLowerArm: [0, 0.3, 0],
  leftHand: [0.06, 0, -0.14], rightHand: [0.06, 0, 0.14],
};
// A mood turns her upper body; past this her face stops reading (a side of her head instead). Shy is allowed to
// look away, so it is the one mood this does not clamp.
export const HEAD_TURN_LIMIT = 0.60;                 // ≈34°
const FACE_TURN = ['spine', 'chest', 'neck', 'head'];

/** How far her face is turned by these bone offsets (the y angles down her spine and neck). */
export function headTurn(bones) {
  let turn = 0;
  for (const name of FACE_TURN) turn += bones?.[name]?.[1] || 0;
  return turn;
}

/** Clamp a pose's face turn to `limit` by turning the head back the rest of the way (in place). */
export function limitHeadTurn(bones, limit = HEAD_TURN_LIMIT) {
  const turn = headTurn(bones);
  if (Math.abs(turn) <= limit) return bones;
  const head = bones.head || (bones.head = [0, 0, 0, 0]);
  head[1] -= turn - Math.sign(turn) * limit;
  return bones;
}

// A full bell sleeve is a wide cone at the wrist: when the forearm points at the camera you see straight into its
// black lining. For the dress model these moods keep the forearms hanging down at her sides instead (the sleeve
// openings face the floor), while the face and torso still carry the mood. The old narrow sleeves keep their poses.
const BELL_ARMS = {
  focused: { arms: { leftUpperArm: [-0.16, -0.20, -1.26], rightUpperArm: [-0.16, 0.20, 1.26],
                      leftLowerArm: [0, -0.35, 0], rightLowerArm: [0, 0.35, 0] },
             hands: { left: 'relaxed', right: 'relaxed', weight: 0.4 } },
  excited: { arms: { leftUpperArm: [-0.22, 0, -1.18], rightUpperArm: [-0.22, 0, 1.18],
                      leftLowerArm: [0, -0.20, 0], rightLowerArm: [0, 0.20, 0] },
             hands: { left: 'open', right: 'open', weight: 0.55 } },
  surprised: { arms: { leftUpperArm: [-0.24, 0, -1.16], rightUpperArm: [-0.24, 0, 1.16],
                        leftLowerArm: [0, -0.22, 0], rightLowerArm: [0, 0.22, 0] },
               hands: { left: 'open', right: 'open', weight: 0.5 } },
  shy: { arms: { leftUpperArm: [-0.12, 0, -1.30], rightUpperArm: [-0.12, 0, 1.30],
                  leftLowerArm: [0, -0.40, 0], rightLowerArm: [0, 0.40, 0] },
         hands: { left: 'shy', right: 'shy', weight: 0.5 } },
};

// Distinct, eye-fitted arm poses for the hoodie model: each turns the upper arm inward so the forearms never
// point straight down the camera lens, while keeping the thick sleeve clear of her mouth. Face contacts ('chin',
// 'mouth') also carry a shared `faceIk` hint resolved from her real head bone in vrmrig.mjs.
const HOODIE_ARMS = {
  curious: { arms: { leftUpperArm: [0.02, 0, -1.22, 0.18], leftLowerArm: [0, -0.38, 0],
                      rightUpperArm: [-0.58, 0.04, 1.12, 0.28], rightLowerArm: [0, 2.32, 0, 0.22],
                      rightHand: [0.05, 0.26, 0.05] },
             faceIk: { kind: 'chin', side: 'right' },
             hands: { left: 'relaxed', right: 'chin', weight: 0.5 } },
  uncertain: { arms: { leftUpperArm: [0.02, 0, -1.21, 0.24], leftLowerArm: [0, -0.44, 0],
                        rightUpperArm: [-0.24, 0, 1.15, 0.62], rightLowerArm: [0, 1.18, 0, -1.18],
                        rightHand: [-0.04, 0.12, 0.08] },
               hands: { left: 'relaxed', right: 'offer', weight: 0.55 } },
  amused: { arms: { leftUpperArm: [0.03, 0, -1.22, 0.18], leftLowerArm: [0, -0.40, 0],
                     rightUpperArm: [-0.56, 0.16, 1.10, 0.18], rightLowerArm: [0, 2.28, 0, 0.15],
                     rightHand: [-0.20, 0.18, 0.12] },
            faceIk: { kind: 'mouth', side: 'right' },
            hands: { left: 'relaxed', right: 'flat', weight: 0.45 } },
  thinking: { arms: { leftUpperArm: [-0.14, 0, -1.20, 0.68], leftLowerArm: [0, -1.08, 0, -0.20],
                       rightUpperArm: [-0.62, 0, 1.10, 0.22], rightLowerArm: [0, 2.40, 0, 0.26],
                       rightHand: [0.06, 0.30, 0.05] },
              faceIk: { kind: 'chin', side: 'right' },
              hands: { left: 'fiddle', right: 'chin', weight: 0.55 } },
};

const MOOD_POSE = {
  happy: { bones: {
      spine: [-0.022, 0, 0.012], chest: [-0.064, 0, -0.012], neck: [-0.022, 0, 0.014], head: [-0.038, 0, 0.036],
      leftShoulder: [0, 0, 0.032], rightShoulder: [0, 0, -0.038],
      leftUpperArm: [-0.11, 0, -1.14, 0.28], rightUpperArm: [-0.18, 0, 1.11, 0.36],
      leftLowerArm: [0, -0.52, 0, -0.22], rightLowerArm: [0, 0.66, 0, -0.30],
      leftHand: [0.02, 0.06, -0.08], rightHand: [-0.02, -0.08, 0.10],
      leftUpperLeg: [0, 0, -0.025], rightUpperLeg: [0, 0, 0.025] },
    hands: { left: 'softOpen', right: 'softOpen', weight: 0.45 }, sway: 0.010, bounce: 0.012 },
  excited: { bones: {
      spine: [-0.030, 0, -0.012], chest: [-0.075, 0, 0.012], neck: [-0.025, 0, 0.015], head: [-0.045, 0.03, 0.048],
      leftShoulder: [0, 0, 0.048], rightShoulder: [0, 0, -0.060],
      // Asymmetric lively anticipation: right hand a touch higher & closer, left softer & slightly wider
      leftUpperArm: [-0.24, 0, -1.08, 0.50], rightUpperArm: [-0.34, 0, 1.00, 0.62],
      leftLowerArm: [0, -1.18, 0, -0.58], rightLowerArm: [0, 1.48, 0, -0.68],
      leftHand: [-0.08, 0.14, -0.08], rightHand: [-0.12, -0.16, 0.06],
      leftUpperLeg: [0, 0, -0.04], rightUpperLeg: [0, 0, 0.04],
      leftLowerLeg: [0.03, 0, 0], rightLowerLeg: [0.03, 0, 0] },
    hands: { left: 'softOpen', right: 'softOpen', weight: 0.65 }, sway: 0.020, bounce: 0.026 },
  sad: { bones: {
      spine: [0.090, 0, 0.008], chest: [0.072, 0, -0.008], neck: [0.052, 0, -0.012], head: [0.125, -0.03, -0.052],
      leftShoulder: [0, 0, -0.076], rightShoulder: [0, 0, 0.084],
      leftUpperArm: [-0.03, 0, -1.23, 0.40], rightUpperArm: [-0.06, 0, 1.22, 0.48],
      leftLowerArm: [0, -0.52, 0, -0.10], rightLowerArm: [0, 0.60, 0, -0.14],
      leftHand: [0.08, 0.04, -0.08], rightHand: [0.10, -0.04, 0.08],
      leftUpperLeg: [0, 0, -0.018], rightUpperLeg: [0, 0, 0.018] },
    hands: { left: 'loose', right: 'loose', weight: 0.55 }, sway: 0.003, breath: 0.008 },
  curious: { bones: {
      spine: [0.095, 0, 0], chest: [0.058, 0, 0], neck: [-0.035, 0.04, 0.075], head: [-0.075, 0.05, 0.220],
      leftShoulder: [0, 0, -0.025], rightShoulder: [0, 0, 0.025],
      leftUpperArm: [-0.08, 0, -1.21, 0.18], rightUpperArm: [-0.62, 0.03, 1.10, 0.20],
      rightLowerArm: [0, 2.38, 0, 0.24], rightHand: [0.04, 0.28, 0.05],
      leftUpperLeg: [0, 0, -0.020], rightUpperLeg: [0, 0, 0.020] },
    faceIk: { kind: 'chin', side: 'right' },
    hands: { right: 'chin', left: 'relaxed', weight: 0.55 }, sway: 0.008, tilt: 0.010 },
  thinking: { bones: {
      hips: [0, 0, 0.035], spine: [0.015, 0, -0.025], chest: [0.010, 0, 0], neck: [-0.045, 0.06, 0],
      head: [-0.150, 0.18, -0.055],
      rightUpperArm: [-0.62, 0, 0.90, 0.22], rightLowerArm: [0, 2.40, 0, 0.26], rightHand: [0.06, 0.30, 0.05],
      leftUpperArm: [-0.04, 0, -1.22, 0.22], leftLowerArm: [0, -0.42, 0],
      leftUpperLeg: [0, 0, -0.045], rightUpperLeg: [-0.08, 0, -0.035], rightLowerLeg: [0.16, 0, 0] },
    faceIk: { kind: 'chin', side: 'right' },
    hands: { right: 'chin', left: 'fiddle', weight: 0.55 }, sway: 0.004, tilt: 0.012 },
  uncertain: { bones: {
      chest: [0.025, 0, 0], neck: [0, 0, -0.038], head: [0.030, -0.050, -0.135],
      leftShoulder: [0, 0, 0.028], rightShoulder: [0, 0, -0.068],
      leftUpperArm: [0.02, 0, -1.21, 0.24], rightUpperArm: [-0.24, 0, 1.15, 0.62],
      leftLowerArm: [0, -0.40, 0], rightLowerArm: [0, 1.18, 0, -1.18], rightHand: [-0.04, 0.12, 0.08] },
    hands: { left: 'relaxed', right: 'offer', weight: 0.55 }, sway: 0.006, shrug: 0.020 },
  shy: { bones: {
      spine: [0.035, 0, 0.012], chest: [0.020, 0, -0.012], neck: [0.035, 0, -0.030], head: [0.075, -0.12, -0.075],
      leftShoulder: [0, 0, 0.036], rightShoulder: [0, 0, -0.044],
      // Asymmetric shy hands resting close together in front of her lower hoodie (never mirrored floating paddles)
      leftUpperArm: [-0.16, -0.12, -1.24, 0.82], rightUpperArm: [-0.20, 0.14, 1.22, 0.78],
      leftLowerArm: [0, -1.18, 0, -0.18], rightLowerArm: [0, 1.30, 0, -0.26],
      leftHand: [0.08, 0.14, -0.10], rightHand: [0.04, -0.16, 0.12] },
    hands: { left: 'shy', right: 'shy', weight: 0.7 }, sway: 0.004, lookAway: 0.012 },
  surprised: { bones: {
      spine: [-0.040, 0, -0.010], chest: [-0.060, 0, 0.010], neck: [-0.030, 0, 0.012], head: [-0.030, 0.03, 0.035],
      leftShoulder: [0, 0, 0.068], rightShoulder: [0, 0, -0.082],
      // Asymmetric startled recoil: right hand higher near collarbone, left lower & slightly wider (never mirrored)
      leftUpperArm: [-0.26, 0, -1.10, 0.52], rightUpperArm: [-0.42, 0, 1.02, 0.68],
      leftLowerArm: [0, -1.35, 0, -0.48], rightLowerArm: [0, 1.82, 0, -0.52],
      leftHand: [-0.08, 0.14, -0.10], rightHand: [-0.14, -0.12, 0.12],
      leftUpperLeg: [0.04, 0, -0.02], rightUpperLeg: [-0.04, 0, 0.02] },
    hands: { left: 'softOpen', right: 'softOpen', weight: 0.65 }, sway: 0.002, quick: 0.018 },
  angry: { bones: {
      hips: [0, 0, 0.050], spine: [0.025, 0, -0.015], chest: [0.010, 0, 0.015],
      neck: [0.040, 0, 0], head: [0.115, 0, -0.025],
      leftUpperLeg: [0, 0, -0.030], rightUpperLeg: [0, 0, 0.030],
      // Forearms tucked snugly across her chest/ribs (right layered slightly above left, never floating 9 cm out)
      leftShoulder: [0, 0, 0.025], rightShoulder: [0, 0, -0.030],
      leftUpperArm: [-0.40, 0.08, -1.06, 1.24], leftLowerArm: [0, -1.68, 0, -0.25], leftHand: [0.06, 0.12, -0.06],
      rightUpperArm: [-0.48, -0.10, 1.12, 1.18], rightLowerArm: [0, 1.72, 0, -0.22], rightHand: [0.06, -0.14, 0.06] },
    hands: { left: 'loose', right: 'loose', weight: 0.5 }, sway: 0.002, shake: 0.045 },
  sleepy: { bones: {
      spine: [0.072, 0, 0.010], chest: [0.062, 0, -0.008], neck: [0.042, 0, 0.032], head: [0.108, 0, 0.115],
      leftShoulder: [0, 0, -0.060], rightShoulder: [0, 0, 0.068],
      leftUpperArm: [0.02, 0, -1.22, 0.22], rightUpperArm: [-0.01, 0, 1.21, 0.28],
      leftLowerArm: [0, -0.34, 0], rightLowerArm: [0, 0.42, 0],
      leftHand: [0.08, 0, -0.08], rightHand: [0.10, 0, 0.08],
      leftUpperLeg: [0, 0, -0.015], rightUpperLeg: [0, 0, 0.015] },
    hands: { left: 'loose', right: 'loose', weight: 0.45 }, sway: 0.018, breath: 0.008 },
  focused: { bones: {
      spine: [0.072, 0, -0.008], chest: [0.042, 0, 0.008], neck: [0.032, 0, 0], head: [0.088, 0, 0.015],
      leftUpperArm: [-0.32, -0.34, -1.28, 0.42], rightUpperArm: [-0.36, 0.38, 1.24, 0.46],
      leftLowerArm: [0, -1.22, 0, -0.18], rightLowerArm: [0, 1.28, 0, -0.22],
      leftHand: [0.05, 0.10, -0.06], rightHand: [0.05, -0.12, 0.06],
      leftUpperLeg: [0, 0, -0.020], rightUpperLeg: [0, 0, 0.020] },
    hands: { left: 'laced', right: 'laced', weight: 0.6 }, sway: 0.003, breath: 0.004 },
  amused: { bones: {
      chest: [-0.035, 0, 0], neck: [-0.02, 0, 0.03], head: [-0.035, 0, 0.075],
      leftUpperArm: [0.01, 0, -1.22, 0.18], rightUpperArm: [-0.60, 0, 0.94, 0.20],
      leftLowerArm: [0, -0.36, 0], rightLowerArm: [0, 2.36, 0, 0.24], rightHand: [0.06, 0.28, 0.05] },
    faceIk: { kind: 'mouth', side: 'right' },
    hands: { left: 'relaxed', right: 'flat', weight: 0.45 }, sway: 0.010, shrug: 0.008 },
};

// Sitting on the floor, her own pose already wraps her arms round her shins. A standing arm target would leave one
// hand in the air, so these moods put both arms where the seated body can hold them: hands on the knees, a hand at
// her mouth or chin with the elbow down, a hand on her other forearm. The points are in her own frame (x her left,
// z forward).
const SIT_MOOD = {
  amused: {
    bones: { neck: [0, 0, 0.020], head: [-0.015, 0, 0.075] },
    ik: {
      left: { at: [0.035, 0.685, 0.155], pole: [0.34, 0.500, 0.100] },       // resting on her knee
      right: { at: [0.005, 0.745, 0.165], pole: [-0.34, 0.520, 0.100] },     // at her mouth
    },
    giggle: 0.016 },
  uncertain: {
    bones: { neck: [0, 0, -0.020], head: [0.020, 0, -0.050] },
    ik: {
      left: { at: [0.035, 0.685, 0.155], pole: [0.34, 0.500, 0.100] },
      right: { at: [0.030, 0.635, 0.185], pole: [-0.34, 0.540, 0.110], point: [0.0, 0.65, 0.76] },   // on the other forearm
    } },
  sleepy: {
    bones: { neck: [0.025, 0, 0], head: [0.045, 0, 0.045] },
    ik: {
      left: { at: [0.035, 0.685, 0.160], pole: [0.34, 0.500, 0.100] },       // both hands resting on her knees
      right: { at: [-0.025, 0.685, 0.160], pole: [-0.34, 0.500, 0.100] },
    },
    nod: 0.028 },
  angry: {
    bones: { neck: [0.035, 0, 0], head: [0.090, 0, -0.010] },
    ik: {
      left: { at: [-0.020, 0.695, 0.175], pole: [0.34, 0.500, 0.100] },      // forearms crossed over her knees
      right: { at: [0.025, 0.710, 0.155], pole: [-0.34, 0.500, 0.100] },
    } },
  curious: {
    bones: { spine: [0.045, 0, 0], chest: [0.025, 0, 0], head: [-0.010, 0, 0.020] },
    ik: {
      left: { at: [0.035, 0.685, 0.155], pole: [0.34, 0.500, 0.100] },
      right: { at: [0.000, 0.780, 0.100], pole: [-0.030, 0.640, 0.150] },    // chin on her hand, elbow on her knee
    } },
};

// The same moods on the low dress sit: her knees are under her lap now, not up at her chest, so the hands rest on
// her lap instead of reaching for the old raised knees. The face/neck bones are the same.
const SIT_MOOD_DRESS = {
  // Hands on the middle of the tops of her thighs (the same measured point the standing seat IK uses), or one hand
  // at her mouth/chin. Never between the knees or under the skirt.
  amused: {
    bones: { neck: [0, 0, 0.020], head: [-0.015, 0, 0.075] },
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    },
    giggle: 0.016 },
  uncertain: {
    bones: { neck: [0, 0, -0.020], head: [0.020, 0, -0.050] },
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    } },
  sleepy: {
    bones: { neck: [0.025, 0, 0], head: [0.045, 0, 0.045] },
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    },
    nod: 0.028 },
  angry: {
    bones: { neck: [0.035, 0, 0], head: [0.090, 0, -0.010] },
    ik: {
      left: { at: [-0.015, 0.560, 0.135], pole: [0.242, 0.627, 0.092] },
      right: { at: [0.025, 0.560, 0.145], pole: [-0.242, 0.627, 0.092] },
    } },
  curious: {
    bones: { spine: [0.045, 0, 0], chest: [0.025, 0, 0], head: [-0.010, 0, 0.020] },
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    } },
  sad: {
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    } },
  shy: {
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    } },
  happy: {
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    } },
  thinking: {
    bones: { spine: [0.015, 0, -0.025], chest: [0.010, 0, 0], neck: [-0.045, 0.06, 0], head: [-0.150, 0.18, -0.055] },
    ik: {
      left: { at: [0.042, 0.573, 0.112], pole: [0.242, 0.627, 0.092] },
      right: { at: [-0.042, 0.573, 0.112], pole: [-0.242, 0.627, 0.092] },
    } },
};


/** The body pose for a mood. `sitting`, `perched` and `walking` keep only the upper body. Writes into `out` and returns it. */
export function bodyMood(mood, strength = 1, { sitting = false, perched = false, walking = false, dressSit = false, legsOut = false, bellSleeves = false, hoodie = false, t = 0 } = {}, out = null) {
  const dst = out || { bones: {}, hands: null, arms: null, armWeight: 0, ik: null, faceIk: null };
  if (!dst.bones) dst.bones = {};
  for (const name in dst.bones) { const a = dst.bones[name]; a[0] = a[1] = a[2] = a[3] || 0; }
  dst.hands = null; dst.arms = null; dst.armWeight = 0; dst.ik = null; dst.faceIk = null;
  const pose = MOOD_POSE[mood];
  const w = Math.max(0, Math.min(1, strength));
  if (!pose || w <= 0) return dst;
  const bell = bellSleeves ? BELL_ARMS[mood] : (hoodie ? HOODIE_ARMS[mood] : null);
  const add = (name, x, y = 0, z = 0, tw = 0) => {
    const a = dst.bones[name] || (dst.bones[name] = [0, 0, 0, 0]);
    a[0] += x * w; a[1] += y * w; a[2] += z * w; a[3] += tw * w;
  };
  const drop = sitting || perched || walking;
  let sit = sitting && !perched ? ((legsOut || dressSit) ? SIT_MOOD_DRESS[mood] : SIT_MOOD[mood]) : null;
  // The thick hoodie on the floor: SIT_MOOD's hand targets were fitted to a slimmer body and land inside this one
  // (10 cm into her hips/chest). Her hands stay on her knees, as in the plain sit; head and back carry the mood.
  if (hoodie && sit && !dressSit) sit = { ...sit, ik: null };
  const keepSeatedArms = perched || (hoodie && sitting && !dressSit);
  if (!drop && !keepSeatedArms) dst.faceIk = bell?.faceIk || pose.faceIk || null;
  for (const [name, v] of Object.entries(pose.bones)) {
    if (drop && BODY_LEGS.has(name)) continue;
    if (bell && bell.arms[name] && !keepSeatedArms) {
      (dst.arms || (dst.arms = {}))[name] = [...bell.arms[name], 0].slice(0, 4);
      continue;
    }
    // On the floor her arms come from SIT_MOOD's IK targets; the standing arm pose would leave one hand in the air.
    // On a window ledge or in a thick hoodie on the floor, her hands stay resting on her thighs/knees while her
    // torso, shoulders, head and face carry the mood (standing arm targets would clip her body or T-pose).
    if ((sit || keepSeatedArms) && /UpperArm|LowerArm|Hand$/.test(name)) continue;
    // Arms are an absolute target, not an offset: her idle arm swing would otherwise be added underneath and the
    // measured chin/hip positions drift. The renderer blends this over the arm bones while she stands or sits.
    if (ARM_REST[name]) {
      (dst.arms || (dst.arms = {}))[name] = [v[0] || 0, v[1] || 0, v[2] || 0, v[3] || 0];
      continue;
    }
    // With no arm gesture to read while seated/perched, the torso, head tilt and shoulders carry more of the mood,
    // but downward head/neck pitch is kept gentle so she never buries her chin into her chest or stares at her lap.
    const seatedUpper = (sitting || perched) && (name === 'spine' || name === 'chest' || name === 'neck' || name === 'head');
    const seatedShoulder = (sitting || perched) && (name === 'leftShoulder' || name === 'rightShoulder');
    let sx = 1, sy = 1, sz = 1;
    if (seatedUpper) {
      const headPart = name === 'head' || name === 'neck';
      sx = (v[0] || 0) > 0 ? (headPart ? 0.62 : 0.82) : 1.22;
      sy = 1.15;
      sz = 1.25;
    } else if (seatedShoulder) {
      sx = sy = sz = 1.18;
    }
    add(name, (v[0] || 0) * sx, (v[1] || 0) * sy, (v[2] || 0) * sz, (v[3] || 0));
  }
  if (sit) {
    for (const [name, v] of Object.entries(sit.bones || {})) {
      const headPart = name === 'head' || name === 'neck';
      const upper = name === 'spine' || name === 'chest' || headPart;
      const sx = upper ? ((v[0] || 0) > 0 ? (headPart ? 0.55 : 0.80) : 1.20) : 1;
      const syz = upper ? 1.20 : 1;
      add(name, (v[0] || 0) * sx, (v[1] || 0) * syz, (v[2] || 0) * syz, (v[3] || 0));
    }
    dst.ik = sit.ik ? {} : null;                    // no targets: the sitting clip keeps her arms (hands on knees)
    for (const side of ['left', 'right']) {
      const target = sit.ik?.[side];
      if (target) {
        dst.ik[side] = { at: [...target.at], pole: [...target.pole] };
        if (target.point) dst.ik[side].point = [...target.point];
      }
    }
  } else if (pose.ik && !keepSeatedArms) dst.ik = pose.ik;
  // A small repeating motion keeps the pose alive: chest sway, a toe bounce, a small head shake, a slow breath.
  const sway = pose.sway || 0, bounce = pose.bounce || 0, breath = pose.breath || 0;
  if (sway) { add('chest', 0, 0, sway * Math.sin(t * 1.7)); add('head', 0, 0, 0.55 * sway * Math.sin(t * 1.7 + 0.6)); }
  if (bounce && !drop) { add('leftLowerLeg', 0.45 * bounce * Math.max(0, Math.sin(t * 2.4)), 0, 0); add('rightLowerLeg', 0.45 * bounce * Math.max(0, Math.sin(t * 2.4 + 0.15)), 0, 0); }
  if (breath) { add('chest', breath * Math.sin(t * 0.85), 0, 0); add('spine', 0.5 * breath * Math.sin(t * 0.85), 0, 0); }
  if (pose.tilt) add('head', 0, 0, pose.tilt * Math.sin(t * 2.0));
  if (pose.shake) add('head', 0, pose.shake * Math.sin(t * 4.6), 0);
  if (pose.shrug) { add('leftShoulder', 0, 0, -pose.shrug * Math.sin(t * 1.6)); add('rightShoulder', 0, 0, pose.shrug * Math.sin(t * 1.6)); }
  if (pose.quick) add('chest', 0.4 * pose.quick * Math.sin(t * 5.0), 0, 0);
  if (sit?.nod) add('head', sit.nod * Math.sin(t * 2.0), 0, 0);        // the slow nod of someone falling asleep
  if (sit?.giggle) {                                                   // shoulders bouncing with a small laugh
    const g = sit.giggle * Math.max(0, Math.sin(t * 5.2));
    add('leftShoulder', 0, 0, -g); add('rightShoulder', 0, 0, g); add('chest', 0.35 * g, 0, 0);
  }
  if (mood === 'angry' && !drop) add('rightFoot', 0.09 * Math.max(0, Math.sin(t * 4.2)), 0, 0);   // a small toe tap
  if (mood !== 'shy') limitHeadTurn(dst.bones);
  if (bell?.hands) dst.hands = { ...bell.hands, weight: bell.hands.weight * w };
  else if (pose.hands) dst.hands = { ...pose.hands, weight: pose.hands.weight * w };
  dst.armWeight = w;
  return dst;
}

// What she is saying, from Python (Engines/VoiceStyle.py): a sentence mood lasts about as long as its voice, and an
// overall mood is a slow base under it. A new mood only replaces one that has been showing for a moment, so a very
// short "Oh!" between two sad sentences does not make her flicker.
export const BODY_CUE_MIN_SWITCH = 0.55;          // seconds; a shorter different mood is skipped while one is showing

/** The sentence cue after a new one arrives. Same mood: keep it (no restart, extend the end). A very short
 *  different mood is skipped while another is showing. Otherwise it starts now. */
export function bodyCueStep(current, next, now) {
  if (!next || !next.name) return null;
  const seconds = Math.max(0, Number(next.seconds) || 0);
  const live = current && now < current.until ? current : null;
  if (live && live.name === next.name) {
    live.strength = Math.max(live.strength, next.strength);
    live.until = Math.max(live.until, now + seconds);
    return live;
  }
  if (live && seconds < BODY_CUE_MIN_SWITCH) return live;
  return { name: next.name, strength: Math.max(0, Math.min(1, next.strength)),
           start: now, until: now + seconds };
}

/** A cue while it still lasts, else null. */
export function bodyCueActive(cue, now) {
  return cue && now < cue.until ? cue : null;
}

/** Shorten an active sentence mood so an interruption settles smoothly instead of holding an old emotion. */
export function cutBodyCue(cue, now, fadeOut = 0.45) {
  if (!cue || now >= cue.until) return null;
  return { ...cue, until: Math.min(cue.until, now + Math.max(0.05, fadeOut)) };
}

/** How much of a cue shows at `now`: a smooth fade in and out, so changing a sentence never snaps. */
export function bodyCueLevel(cue, now) {
  if (!cue || now >= cue.until) return 0;
  const age = now - cue.start, left = cue.until - now;
  return smooth(age / 0.20) * smooth(left / 0.35);
}

/** The mood to show now: the sentence, else the slow base, else the automatic guess. `null` when none. */
export function bodyMoodChoice(say, base, auto, now) {
  const sentence = bodyCueActive(say, now);
  if (sentence) return { name: sentence.name, strength: sentence.strength * bodyCueLevel(sentence, now), from: 'sentence' };
  const slow = bodyCueActive(base, now);
  if (slow) return { name: slow.name, strength: slow.strength * bodyCueLevel(slow, now), from: 'base' };
  return auto ? { name: auto, strength: null, from: 'auto' } : null;
}

/** Which body mood fits what she is doing. Face moods stay as they were; this is the readable body layer. */
export function bodyMoodFor({ state = 'idle', gesture = null, mood = null, tired = 0 } = {}) {
  // Late-night tiredness shows in her lids, yawns, a slower breath and the odd nod-off (logic.mjs), not as a
  // standing 'sleepy' pose: held all evening, that kept her head hanging, staring at the floor.
  if (state === 'thinking') return 'thinking';
  if (['curious', 'lookAround', 'quietGlance'].includes(gesture)) return 'curious';
  if (['smile', 'wave', 'tuckHair'].includes(gesture)) return 'happy';
  if (['sigh', 'doze'].includes(gesture)) return 'sad';
  if (gesture === 'thoughtRelease') return 'thinking';
  if (gesture === 'hop' || gesture === 'almostSneeze') return 'surprised';
  if (mood === 'amused') return 'happy';
  if (mood === 'focused') return 'thinking';
  if (BODY_MOODS.includes(mood)) return mood;
  return null;
}

export function characterMood(state, gestureName) {
  if (state === 'thinking') return 'focused';
  if (['curious', 'lookAround', 'quietGlance'].includes(gestureName)) return 'curious';
  if (['smile', 'wave'].includes(gestureName)) return 'amused';
  if (gestureName === 'think') return 'uncertain';
  return null;
}

// ── faces: the model's expressions, plain or with a 52-shape face map ──
// A standard VRM has five expression presets (happy, relaxed, surprised, angry, sad) and the vowel mouth shapes.
// A VRM 1.0 character with a PerfectSync/ARKit face map has the 52 shapes real faces are animated with as well:
// brows, cheeks, squints and the two sides of the mouth. Moods on such a model use those (a smile reaches the
// eyes); a model without them keeps the restrained preset blends below. Shapes driven last frame are written as 0
// every frame, so an expression never sticks.

/** The ARKit smile shapes a face map has; used to recognise one (with a brow shape) rather than a model that just
 *  has a couple of custom mouth expressions. */
const ARKIT_SMILE = ['MouthSmileLeft', 'MouthSmileRight'];

/** Broad expressions, as the shapes a face map animates. */
const ARKIT_BROAD = {
  happy: { MouthSmileLeft: 0.55, MouthSmileRight: 0.55, CheekSquintLeft: 0.32, CheekSquintRight: 0.32,
           EyeSquintLeft: 0.14, EyeSquintRight: 0.14 },
  relaxed: { MouthSmileLeft: 0.14, MouthSmileRight: 0.14 },
  surprised: { BrowOuterUpLeft: 0.5, BrowOuterUpRight: 0.5, EyeWideLeft: 0.55, EyeWideRight: 0.55, JawOpen: 0.08 },
  angry: { BrowDownLeft: 0.5, BrowDownRight: 0.5, MouthPressLeft: 0.28, MouthPressRight: 0.28,
           NoseSneerLeft: 0.12, NoseSneerRight: 0.12 },
  sad: { BrowInnerUp: 0.5, MouthFrownLeft: 0.3, MouthFrownRight: 0.3 },
};
/** Her four mannerisms on a face map, each side of the face driven together; the head and shoulder parts stay in
 *  characterAccent. */
const ARKIT_MOODS = {
  curious: { BrowInnerUp: 0.38, BrowOuterUpLeft: 0.22, BrowOuterUpRight: 0.22, EyeWideLeft: 0.2, EyeWideRight: 0.2 },
  uncertain: { BrowDownLeft: 0.22, BrowDownRight: 0.22, BrowInnerUp: 0.16,
               MouthFrownLeft: 0.16, MouthFrownRight: 0.16, MouthPressLeft: 0.12, MouthPressRight: 0.12 },
  focused: { BrowDownLeft: 0.32, BrowDownRight: 0.32, EyeSquintLeft: 0.22, EyeSquintRight: 0.22,
             MouthPressLeft: 0.16, MouthPressRight: 0.16 },
  amused: { MouthSmileLeft: 0.42, MouthSmileRight: 0.42, CheekSquintLeft: 0.38, CheekSquintRight: 0.38,
            EyeSquintLeft: 0.16, EyeSquintRight: 0.16 },
};
/** Every shape the mappings above can drive (reset to 0 each frame). */
const ARKIT_NAMES = [...new Set([
  ...ARKIT_SMILE,
  ...Object.values(ARKIT_BROAD).flatMap(shapes => Object.keys(shapes)),
  ...Object.values(ARKIT_MOODS).flatMap(shapes => Object.keys(shapes)),
])];

/** The expressions a blink drives on this model: the preset one, both standard sides, or (a bare face map) the two
 *  ARKit eye shapes. Nothing when it has no eyelid at all. */
export function blinkExpressions(available) {
  const set = new Set(available);
  if (set.has('blink')) return ['blink'];
  if (set.has('blinkLeft') || set.has('blinkRight')) return ['blinkLeft', 'blinkRight'];
  if (set.has('EyeBlinkLeft') || set.has('EyeBlinkRight')) return ['EyeBlinkLeft', 'EyeBlinkRight'];
  return [];
}

/** Which two eyelid expressions the model has, for blinking each eye separately, or null. */
export function blinkPair(available) {
  const set = new Set(available);
  if (set.has('blinkLeft') && set.has('blinkRight')) return ['blinkLeft', 'blinkRight'];
  if (set.has('EyeBlinkLeft') && set.has('EyeBlinkRight')) return ['EyeBlinkLeft', 'EyeBlinkRight'];
  return null;
}

/** Both eyelids at time t. A normal blink is symmetric: the same weight on both sides every frame (they used to be
 *  given a small lead, one side first, which left one eye a frame behind at the start and the open). A deliberate
 *  wink is the one-sided path (`tapped`/`wink` in vrmrig.mjs). Writes [left, right] into `out`. */
export function blinkWeights(t, start, slow = 1, strength = 1, out = [0, 0]) {
  const w = blinkWeight(t, start, slow, strength);
  out[0] = w;
  out[1] = w;
  return out;
}

/** Whether this model has an ARKit/PerfectSync face map: both smile shapes and a brow shape. */
export function hasArkitFace(available) {
  return available.includes('MouthSmileLeft') && available.includes('MouthSmileRight') && available.includes('BrowInnerUp');
}

function addPart(out, part, weight) {
  if (weight > 0) out[part] = Math.min(1, (out[part] || 0) + weight);
}

export const FACE_MOOD_CHANNELS = ['curious', 'uncertain', 'focused', 'amused', 'sad', 'angry', 'surprised', 'shock', 'effort', 'sleepy', 'thinking', 'shy'];

/** Facial expression channels driven by an explicit body mood (`setBodyMood`), so her face always matches her body. */
export function bodyMoodFace(mood, strength = 1, out = {}) {
  for (let i = 0; i < FACE_MOOD_CHANNELS.length; i++) out[FACE_MOOD_CHANNELS[i]] = 0;
  out.happy = 0; out.relaxed = 0; out.excited = 0;
  const w = Math.max(0, Math.min(1, strength));
  if (!mood || w <= 0) return out;
  if (mood === 'thinking') { out.thinking = 0.72 * w; out.focused = 0.45 * w; }
  else if (mood === 'happy') out.happy = 0.55 * w;
  else if (mood === 'excited') { out.happy = 0.72 * w; out.excited = 0.65 * w; }
  else if (mood === 'shy') out.shy = 0.78 * w;
  else if (FACE_MOOD_CHANNELS.includes(mood)) out[mood] = 0.8 * w;
  return out;
}

/** What her face should be doing, as independent parts in `out` (0…1): a smile is mouth + cheek + a little eye
 *  squint, curious is brows up + eyes wider, thinking is a pressed mouth + a slight frown, listening a soft smile.
 *  `mood`/`strength` come from characterMood/characterAccent; `happy`/`relaxed`/`surprised` are what a gesture,
 *  a laugh, the piano or a click already asked of her. Writes into `out` (no allocation) and returns it. */
export function faceTargets(out, { state = 'idle', mood = null, strength = 0, bodyMood: bMood = null, bodyStrength = 0,
                                   happy = 0, relaxed = 0, surprised = 0, speechBeat = 0, t = 0 } = {}) {
  for (let i = 0; i < FACE_PARTS.length; i++) out[FACE_PARTS[i]] = 0;
  const h = Math.max(0, Math.min(1, happy)), r = Math.max(0, Math.min(1, relaxed));
  const s = Math.max(0, Math.min(1, surprised)), w = Math.max(0, Math.min(1, strength));
  const bw = Math.max(0, Math.min(1, bodyStrength));
  const micro = t > 0 ? 0.5 + 0.5 * Math.sin(t * 1.15) : 0;
  if (state === 'listening') {
    addPart(out, 'smile', 0.16);
    addPart(out, 'cheek', 0.05);
    addPart(out, 'browUp', 0.04 + 0.035 * micro);
    addPart(out, 'eyeWide', 0.04 + 0.025 * micro);
  } else if (state === 'thinking') {
    addPart(out, 'browDown', 0.10 + 0.03 * micro);
    addPart(out, 'browTilt', 0.10 + 0.06 * (t > 0 ? 0.5 + 0.5 * Math.sin(t * 0.85 + 1.1) : 0));
    addPart(out, 'mouthPress', 0.12);
    addPart(out, 'eyeSquint', 0.05 + 0.03 * micro);
  } else if (state === 'speaking') {
    const beat = Math.max(0, Math.min(1, speechBeat));
    addPart(out, 'smile', 0.08);
    addPart(out, 'browUp', 0.14 * beat);            // expressive brow lift on stressed syllables
    addPart(out, 'browTilt', 0.09 * beat);          // asymmetric brow lead so it never reads like a flat bar
    addPart(out, 'eyeWide', 0.06 * beat);           // subtle eye-open emphasis on key words
    addPart(out, 'cheek', 0.05 * beat);
    addPart(out, 'eyeSquint', 0.025 * beat);
  }
  if (mood === 'curious') { addPart(out, 'browUp', 0.30 * w); addPart(out, 'browTilt', 0.10 * w); addPart(out, 'eyeWide', 0.18 * w); addPart(out, 'smile', 0.08 * w); }
  else if (mood === 'uncertain') { addPart(out, 'browDown', 0.14 * w); addPart(out, 'browUp', 0.10 * w); addPart(out, 'mouthPress', 0.10 * w); }
  else if (mood === 'focused') { addPart(out, 'browDown', 0.12 * w); addPart(out, 'eyeSquint', 0.06 * w); addPart(out, 'mouthPress', 0.14 * w); }
  else if (mood === 'amused') { addPart(out, 'smile', 0.32 * w); addPart(out, 'cheek', 0.26 * w); addPart(out, 'eyeSquint', 0.10 * w); addPart(out, 'browUp', 0.03 * w); }
  if (bw > 0 && bMood) {
    if (bMood === 'happy') { addPart(out, 'smile', 0.45 * bw); addPart(out, 'cheek', 0.16 * bw); addPart(out, 'eyeSquint', 0.08 * bw); addPart(out, 'browUp', 0.08 * bw); }
    else if (bMood === 'excited') { addPart(out, 'smile', 0.65 * bw); addPart(out, 'cheek', 0.32 * bw); addPart(out, 'eyeWide', 0.28 * bw); addPart(out, 'browUp', 0.30 * bw); addPart(out, 'jaw', 0.10 * bw); }
    else if (bMood === 'sad') { addPart(out, 'browUp', 0.12 * bw); addPart(out, 'mouthPress', 0.08 * bw); }
    else if (bMood === 'angry') { addPart(out, 'browDown', 0.42 * bw); addPart(out, 'mouthPress', 0.30 * bw); addPart(out, 'eyeSquint', 0.10 * bw); }
    else if (bMood === 'surprised') { addPart(out, 'eyeWide', 0.55 * bw); addPart(out, 'browUp', 0.45 * bw); addPart(out, 'jaw', 0.16 * bw); }
    else if (bMood === 'shy') { addPart(out, 'smile', 0.18 * bw); addPart(out, 'cheek', 0.22 * bw); addPart(out, 'browTilt', 0.20 * bw); addPart(out, 'eyeSquint', 0.10 * bw); }
    else if (bMood === 'sleepy') { addPart(out, 'relaxed', 0.40 * bw); }
    else if (bMood === 'curious') { addPart(out, 'browUp', 0.30 * bw); addPart(out, 'browTilt', 0.10 * bw); addPart(out, 'eyeWide', 0.18 * bw); addPart(out, 'smile', 0.08 * bw); }
    else if (bMood === 'uncertain') { addPart(out, 'browDown', 0.14 * bw); addPart(out, 'browUp', 0.10 * bw); addPart(out, 'mouthPress', 0.10 * bw); }
    else if (bMood === 'thinking') { addPart(out, 'browDown', 0.06 * bw); addPart(out, 'browTilt', 0.12 * bw); addPart(out, 'mouthPress', 0.12 * bw); }
    else if (bMood === 'focused') { addPart(out, 'browDown', 0.20 * bw); addPart(out, 'eyeSquint', 0.08 * bw); addPart(out, 'mouthPress', 0.18 * bw); }
    else if (bMood === 'amused') { addPart(out, 'smile', 0.32 * bw); addPart(out, 'cheek', 0.26 * bw); addPart(out, 'eyeSquint', 0.10 * bw); addPart(out, 'browUp', 0.04 * bw); }
  }
  addPart(out, 'smile', 0.50 * h);
  addPart(out, 'cheek', 0.25 * h);
  addPart(out, 'eyeSquint', 0.12 * h);
  addPart(out, 'smile', 0.15 * r);
  addPart(out, 'relaxed', 0.25 * r);
  addPart(out, 'eyeWide', 0.60 * s);
  addPart(out, 'browUp', 0.40 * s);
  addPart(out, 'jaw', 0.12 * s);
  return out;
}

const STANDARD_FACE_NAMES = ['happy', 'relaxed', 'surprised', 'angry', 'sad'];
const FACE_FALLBACK = {
  curious: { surprised: 0.16, relaxed: 0.06 },
  uncertain: { sad: 0.18, relaxed: 0.05 },
  focused: { angry: 0.12 },
  amused: { happy: 0.18, relaxed: 0.55 },
};
const partOf = (values, name) => Math.max(0, Math.min(1, values[name] || 0));

/** The expression name a model actually has for `name` (some VRM0 exporters capitalize it), or null. */
function resolveExpression(available, name) {
  if (available.includes(name)) return name;
  const cap = name[0].toUpperCase() + name.slice(1);
  return available.includes(cap) ? cap : null;
}

/** Set one expression weight into `out`, keeping the strongest ask (several layers may want the same shape). */
function putExpression(out, available, name, weight) {
  const actual = resolveExpression(available, name);
  if (actual) out[actual] = Math.max(out[actual] || 0, Math.max(0, Math.min(1, weight || 0)));
}

/** Resolve her face on an imported avatar. With a face map, moods and the broad expressions drive its shapes (and
 *  a custom mood expression of the model's own wins over that mood's mapping); without one, the restrained standard
 *  VRM presets are mixed, resetting every frame. The layered parts (faceTargets) are added on top of both: a smile
 *  is MouthSmile + CheekSquint + EyeSquint on a face map, and happy + relaxed on a VRM0. `out` can be reused so the
 *  per-frame path makes no object; every key is cleared first so nothing sticks. */
export function vrmCharacterExpressions(values, available, out = {}, blink = 0) {
  const b = Math.max(0, Math.min(1, +blink || 0));
  const lidYield = 1 - 0.88 * b;
  for (const key in out) out[key] = 0;
  if (hasArkitFace(available)) {
    for (let i = 0; i < ARKIT_NAMES.length; i++) if (available.includes(ARKIT_NAMES[i])) out[ARKIT_NAMES[i]] = 0;
    for (const name in ARKIT_BROAD) {
      if (!(values[name] > 0)) continue;
      for (const shape in ARKIT_BROAD[name]) putExpression(out, available, shape, values[name] * ARKIT_BROAD[name][shape]);
    }
    for (let i = 0; i < CHARACTER_MOODS.length; i++) {
      const mood = CHARACTER_MOODS[i];
      if (resolveExpression(available, mood)) { putExpression(out, available, mood, values[mood] || 0); continue; }
      for (const shape in ARKIT_MOODS[mood]) putExpression(out, available, shape, (values[mood] || 0) * ARKIT_MOODS[mood][shape]);
    }
    // the layered parts: a real smile reaches the eyes
    putExpression(out, available, 'MouthSmileLeft', 0.55 * partOf(values, 'smile') + 0.20 * partOf(values, 'cheek') + 0.12 * partOf(values, 'relaxed'));
    putExpression(out, available, 'MouthSmileRight', 0.55 * partOf(values, 'smile') + 0.20 * partOf(values, 'cheek') + 0.12 * partOf(values, 'relaxed'));
    putExpression(out, available, 'CheekSquintLeft', 0.45 * partOf(values, 'cheek'));
    putExpression(out, available, 'CheekSquintRight', 0.45 * partOf(values, 'cheek'));
    putExpression(out, available, 'EyeSquintLeft', 0.30 * partOf(values, 'eyeSquint'));
    putExpression(out, available, 'EyeSquintRight', 0.30 * partOf(values, 'eyeSquint'));
    putExpression(out, available, 'BrowInnerUp', 0.45 * partOf(values, 'browUp'));
    const tilt = partOf(values, 'browTilt');
    putExpression(out, available, 'BrowOuterUpLeft', 0.30 * partOf(values, 'browUp') + 0.30 * Math.max(0, tilt));
    putExpression(out, available, 'BrowOuterUpRight', 0.30 * partOf(values, 'browUp') + 0.30 * Math.max(0, -tilt));
    putExpression(out, available, 'BrowDownLeft', 0.40 * partOf(values, 'browDown'));
    putExpression(out, available, 'BrowDownRight', 0.40 * partOf(values, 'browDown'));
    putExpression(out, available, 'EyeWideLeft', 0.50 * partOf(values, 'eyeWide'));
    putExpression(out, available, 'EyeWideRight', 0.50 * partOf(values, 'eyeWide'));
    putExpression(out, available, 'MouthPressLeft', 0.35 * partOf(values, 'mouthPress'));
    putExpression(out, available, 'MouthPressRight', 0.35 * partOf(values, 'mouthPress'));
    putExpression(out, available, 'JawOpen', 0.10 * partOf(values, 'jaw'));
    if (b > 0) {
      for (const eyeShape of ['EyeSquintLeft', 'EyeSquintRight', 'EyeWideLeft', 'EyeWideRight']) {
        if (out[eyeShape] > 0) out[eyeShape] *= lidYield;
      }
    }
    return out;
  }
  for (let i = 0; i < STANDARD_FACE_NAMES.length; i++) {
    const name = STANDARD_FACE_NAMES[i];
    putExpression(out, available, name, values[name]);
  }
  for (let i = 0; i < CHARACTER_MOODS.length; i++) {
    const mood = CHARACTER_MOODS[i];
    if (resolveExpression(available, mood)) { putExpression(out, available, mood, values[mood] || 0); continue; }
    const fallback = FACE_FALLBACK[mood];
    for (const name in fallback) putExpression(out, available, name, (values[mood] || 0) * fallback[name]);
  }
  // VRM0 has no brow, cheek or squint shapes: a smile is the mouth plus a little relaxed, a brow lift is a small
  // surprised. Eye squint is deliberately not sent to blink: blink belongs to the eyelid system.
  // Joy on this model closes the eyes; Fun (relaxed) is the open-eyed smile, so a smile rides mostly on it and
  // only a little on happy (a big closed-eye grin is left to laughter and the wave).
  putExpression(out, available, 'happy', 0.16 * partOf(values, 'smile') + 0.04 * partOf(values, 'relaxed'));
  putExpression(out, available, 'relaxed', 0.48 * partOf(values, 'smile') + 0.22 * partOf(values, 'relaxed'));
  putExpression(out, available, 'surprised', 0.20 * partOf(values, 'browUp') + 0.25 * partOf(values, 'eyeWide'));
  putExpression(out, available, 'angry', 0.22 * partOf(values, 'browDown'));
  if (b > 0) {
    for (const preset of ['happy', 'Happy']) if (out[preset] > 0) out[preset] *= 1 - 0.92 * b;
    for (const preset of ['surprised', 'Surprised']) if (out[preset] > 0) out[preset] *= 1 - 0.55 * b;
    for (const preset of ['sad', 'Sad']) if (out[preset] > 0) out[preset] *= 1 - 0.25 * b;
  }
  return out;
}

/** Clamps raw blink weight against active standard-preset or ARKit eyelid closure so eyelids never clip past 1.0. */
export function clampPresetBlink(rawBlink, faceOut = {}) {
  const b = Math.max(0, Math.min(1, +rawBlink || 0));
  if (b <= 0) return 0;
  const happy = Math.max(faceOut.happy || 0, faceOut.Happy || 0);
  const sad = 0.30 * Math.max(faceOut.sad || 0, faceOut.Sad || 0);
  const squint = 0.35 * Math.max(faceOut.EyeSquintLeft || 0, faceOut.EyeSquintRight || 0);
  const headroom = Math.max(0.12, 1 - Math.min(0.88, happy + sad + squint));
  return Math.min(headroom, b * headroom);
}

/** The chin pose travels much farther than a conversational beat. Give the arm
 * time to arrive and to lower again, while her attention can change promptly. */
export function poseTransitionTime(state, previous, bone) {
  return (state === 'thinking' || previous === 'thinking') && /Shoulder|Arm|Hand/.test(bone) ? 0.75 : 0.3;
}

/** A small routine, advanced only on completion of the current movement.
 * No future action is queued outside this state, so cancellation discards it all. */
export function windowRoutineStep(phase, elapsed, { walking = false, gesturing = false, seated = false,
  restFor = 12, sitDown = false } = {}) {
  if (phase === 'notice' && elapsed >= 0.85) return { phase: 'approach', action: 'walk' };
  if (phase === 'approach' && !walking) return { phase: 'touch' };
  if (phase === 'touch' && elapsed >= WINDOW_VISIT.duration) return { phase: 'settle' };
  if (phase === 'settle' && elapsed >= 0.8) return { phase: 'reflect', action: 'glance' };
  if (phase === 'reflect' && !gesturing && elapsed > 0) return { phase: 'rest', action: sitDown ? 'sit' : null };
  if (phase === 'rest' && elapsed >= Math.max(8, restFor)) return seated ? { phase: 'rise', action: 'stand' } : { phase: 'done', action: 'depart' };
  if (phase === 'rise' && !seated) return { phase: 'done', action: 'depart' };
  return null;
}

/** Eyes find the destination before her feet move. Fade out before the walk's
 * own head-leading turn takes over. */
export function destinationNotice(elapsed, direction) {
  const weight = smooth(elapsed / 0.25) * (1 - smooth((elapsed - 0.55) / 0.3));
  return { weight, x: Math.sign(direction) * 0.7, y: 0.12 };
}

// She reaches forward with her elbow low, pointing from her wrist toward the pointer.
export function pointerReach(shoulder, side) {
  return { forward: 0.2, pole: [shoulder[0] + (side === 'left' ? 0.12 : -0.12), shoulder[1] - 0.35, shoulder[2] + 0.12] };
}

export function pointerDirection(wrist, pointer) {
  const direction = pointer.map((x, i) => x - wrist[i]);
  const length = Math.hypot(...direction);
  return length > 1e-6 ? direction.map(x => x / length) : [0, 0, 1];
}

// ── mood-driven movement tempo & chained idle micro-routines ──

const MOOD_DYNAMICS = {
  excited:   { idleTempo: 1.24, followScale: 0.76, headHzScale: 1.26, blinkSlowScale: 0.84, happyEyesBoost: 0.24 },
  happy:     { idleTempo: 1.12, followScale: 0.88, headHzScale: 1.12, blinkSlowScale: 0.92, happyEyesBoost: 0.16 },
  amused:    { idleTempo: 1.10, followScale: 0.90, headHzScale: 1.10, blinkSlowScale: 0.94, happyEyesBoost: 0.18 },
  curious:   { idleTempo: 1.06, followScale: 0.85, headHzScale: 1.18, blinkSlowScale: 0.90, happyEyesBoost: 0.05 },
  surprised: { idleTempo: 1.15, followScale: 0.72, headHzScale: 1.28, blinkSlowScale: 0.80, happyEyesBoost: 0 },
  angry:     { idleTempo: 1.10, followScale: 0.82, headHzScale: 1.14, blinkSlowScale: 0.88, happyEyesBoost: 0 },
  thinking:  { idleTempo: 0.90, followScale: 1.08, headHzScale: 0.90, blinkSlowScale: 1.05, happyEyesBoost: 0 },
  focused:   { idleTempo: 0.88, followScale: 1.06, headHzScale: 0.92, blinkSlowScale: 1.04, happyEyesBoost: 0 },
  uncertain: { idleTempo: 0.94, followScale: 1.06, headHzScale: 0.95, blinkSlowScale: 1.02, happyEyesBoost: 0 },
  shy:       { idleTempo: 0.92, followScale: 1.12, headHzScale: 0.88, blinkSlowScale: 1.08, happyEyesBoost: 0 },
  sad:       { idleTempo: 0.80, followScale: 1.26, headHzScale: 0.80, blinkSlowScale: 1.22, happyEyesBoost: 0 },
  sleepy:    { idleTempo: 0.76, followScale: 1.32, headHzScale: 0.76, blinkSlowScale: 1.28, happyEyesBoost: 0 },
};

/** Mood-driven movement texture multipliers so emotions shape Aria's tempo, follow-through softness, head speed,
 *  blink cadence, and happy-eye sparkle — not just static pose angles. Writes into `out` when given. */
export function moodDynamics(mood = null, strength = 0, tired = 0, out = null) {
  const dst = out || { idleTempo: 1, followScale: 1, headHzScale: 1, blinkSlowScale: 1, happyEyesBoost: 0 };
  const w = Math.max(0, Math.min(1, Number(strength) || 0));
  const tr = Math.max(0, Math.min(1, Number(tired) || 0));
  const spec = MOOD_DYNAMICS[mood] || null;
  const lerp = (to) => 1 + (to - 1) * w;
  dst.idleTempo = Math.max(0.68, (spec ? lerp(spec.idleTempo) : 1) * (1 - 0.14 * tr));
  dst.followScale = Math.min(1.42, (spec ? lerp(spec.followScale) : 1) * (1 + 0.12 * tr));
  dst.headHzScale = Math.max(0.70, (spec ? lerp(spec.headHzScale) : 1) * (1 - 0.12 * tr));
  dst.blinkSlowScale = Math.min(1.36, (spec ? lerp(spec.blinkSlowScale) : 1) * (1 + 0.08 * tr));
  dst.happyEyesBoost = (spec ? spec.happyEyesBoost * w : 0) * (1 - 0.5 * tr);
  return dst;
}

const FOLLOW_UP_CHAINS = {                         // (only the idle moves she actually does, see logic.mjs IDLE)
  lookAround: { standing: ['daydream', 'tailGlance', 'quietGlance', 'smile'], chance: 0.52, delay: [0.75, 1.55] },
  stroll: { standing: ['hairPlay', 'tuckHair', 'tailGlance', 'daydream'], chance: 0.45, delay: [0.95, 1.75] },
  tuckHair: { standing: ['smile', 'quietGlance'], perched: ['smile', 'quietGlance'], chance: 0.44, delay: [0.90, 1.50] },
  perch: { perched: ['quietGlance', 'smile'], chance: 0.58, delay: [1.80, 3.00] },
};

/** Plans an optional natural second beat right after an autonomous `finishedName` completes so Aria flows through
 *  short connected moments instead of snapping back to static idle after every clip. Returns `{ delay, act }`
 *  or `null` (`ctx.nearProp` favors `pushBook` after walking near a study prop). */
export function planIdleFollowUp(finishedName, { perched = false, canCross = false, tired = 0, settledCalm = 0, nearProp = false } = {}, r1 = 0.5, r2 = 0.5) {
  const rule = FOLLOW_UP_CHAINS[finishedName];
  if (!rule) return null;
  if (finishedName === 'stroll' && !perched && nearProp && r1 < 0.72) {
    return { delay: 0.45 + 0.35 * r2, act: { gesture: 'pushBook', side: r2 < 0.5 ? -1 : 1 } };
  }
  const pool = perched ? (rule.perched || []) : (rule.standing || []);
  let choices = pool;
  if (finishedName === 'perch' && perched && canCross) choices = ['crossAnkles', ...pool];
  if (!choices.length) return null;
  const tiredFactor = finishedName === 'yawn' ? (1 + 0.25 * tired) : (1 - 0.30 * tired);
  const calmFactor = 1 + 0.22 * Math.max(0, Math.min(1, settledCalm));
  const chance = Math.min(0.85, rule.chance * tiredFactor * calmFactor);
  if (r1 >= chance) return null;
  const idx = Math.min(choices.length - 1, Math.floor(Math.max(0, Math.min(0.999999, r2)) * choices.length));
  const [dLo, dHi] = rule.delay;
  return {
    delay: dLo + (dHi - dLo) * ((r2 * 7) - Math.floor(r2 * 7)),
    act: { gesture: choices[idx], side: ((r1 * 13) % 1) < 0.5 ? -1 : 1 },
  };
}

/** Fast pointer breeze near her head/upper body: produces a clear eye dart, hair/ear-tuft gust, quick blink,
 *  and light torso/head recoil without starting a heavy 2 s brace. Checks the full motion segment `(prev -> cur)`
 *  so even very fast flicks that cross her box between pointer samples still trigger. Passing `xUnits === undefined`
 *  advances only the envelope decay while preserving the last pointer sample `(x, y, t)`. */
export function cursorBreezeStep(prev, xUnits, yUnits, moving, t, dt = 1 / 60, headX = 0, headY = 0.82) {
  const s = prev ? { ...prev } : { x: null, y: null, t: 0, until: -99, cooldownUntil: -99, dir: 1, weight: 0 };
  let justTriggered = false;
  if (xUnits === undefined && yUnits === undefined) {
    // Per-frame envelope decay inside render loop; keep (s.x, s.y, s.t) intact for the next pointer event.
  } else if (Number.isFinite(xUnits) && Number.isFinite(yUnits)) {
    // Floor elapsed time to ~40 ms so IPC-batched pointer updates arriving within one render tick cannot
    // divide a gentle hover step by ~8 ms and hallucinate a high-speed flick.
    const stepDt = Math.max(1 / 25, s.x == null ? dt : t - s.t);
    if (moving && s.x != null && stepDt < 0.35 && t >= s.cooldownUntil) {
      const dx = xUnits - s.x, dy = yUnits - s.y;
      const len2 = dx * dx + dy * dy;
      const dist = Math.hypot(dx, dy);
      const vx = dx / stepDt, vy = dy / stepDt;
      const speed = dist / stepDt;
      // Closest point along pointer segment to her head (`headX`, `headY`) in box-relative metres
      const u = len2 > 1e-8 ? Math.max(0, Math.min(1, ((headX - s.x) * dx + (headY - s.y) * dy) / len2)) : 0;
      const nearDist = Math.hypot(s.x + u * dx - headX, s.y + u * dy - headY);
      if (dist >= 0.09 && nearDist <= 0.28 && speed >= 2.2) {
        s.dir = Math.abs(vx) > 0.2 ? Math.sign(vx) : (xUnits >= 0 ? 1 : -1);
        s.until = t + 0.58;
        s.cooldownUntil = t + 1.80;
        justTriggered = true;
      }
    }
    s.x = xUnits; s.y = yUnits; s.t = t;
  } else {
    s.x = s.y = null;
  }
  const rem = Math.max(0, s.until - t);
  const w = rem > 0 ? smooth(Math.min(1, (0.58 - rem) / 0.09)) * smooth(rem / 0.40) : 0;
  s.weight = w;
  s.breezeX = s.dir * 0.30 * w;
  s.lookX = s.dir * 0.52 * w;
  s.leanZ = -s.dir * 0.055 * w;
  s.headYaw = s.dir * 0.11 * w;
  s.headTilt = -s.dir * 0.075 * w;
  s.headPitch = -0.045 * w;
  s.shoulderHitch = 0.032 * w;
  s.surprised = 0.18 * w;
  s.justTriggered = justTriggered;
  return s;
}

/** Tracks seen desktop window IDs and returns the horizontal side (`-1` or `1`, or `0` if none / first seed)
 *  when a brand-new window edge appears beside Aria so her eyes flick toward it immediately. */
export function trackWindowEdges(knownIds, seatsList = [], hideoutsList = []) {
  const incoming = [];
  for (const s of seatsList || []) if (Number.isFinite(s?.id) && s.id > -900) incoming.push([s.id, s.x || 0]);
  for (const h of hideoutsList || []) if (Number.isFinite(h?.id) && h.id > -900) incoming.push([h.id, h.x || 0]);
  if (!incoming.length) return 0;
  const seeded = knownIds.size > 0;
  let newDir = 0;
  for (const [id, x] of incoming) {
    if (!knownIds.has(id)) {
      knownIds.add(id);
      if (seeded && newDir === 0 && Math.abs(x) > 15) newDir = x >= 0 ? 1 : -1;
    }
  }
  return newDir;
}

/** Balance-recovery wobble while Aria is perched on a desktop window that slides/resizes under her (`dx`, `dy` px)
 *  or momentarily looks lost (`lost: true`) before she hops down. Decays smoothly each render tick when `jolt` is null. */
export function seatBalanceStep(prev, jolt = null, t = 0, _dt = 1 / 60) {
  const s = prev ? { ...prev } : {
    start: -99, until: -99, amp: 0, dir: 1, vert: 0, lost: false,
    leanZ: 0, leanX: 0, armOut: 0, headYaw: 0, headPitch: 0, lookY: 0, surprised: 0, weight: 0, justTriggered: false,
  };
  let justTriggered = false;
  if (jolt && typeof jolt === 'object') {
    const dx = Number(jolt.dx) || 0;
    const dy = Number(jolt.dy) || 0;
    const lost = !!jolt.lost;
    const mag = Math.hypot(dx, dy);
    if (lost || mag >= 6) {
      const strength = lost ? 0.85 : Math.max(0.26, Math.min(1, mag / 65));
      s.start = t;
      s.until = t + (lost ? 0.92 : 0.72);
      s.amp = strength;
      s.lost = lost;
      // Moving the window right (dx > 0) tips her upper body left (-1) first by inertia
      s.dir = Math.abs(dx) >= 4 ? -Math.sign(dx) : (s.dir >= 0 ? -1 : 1);
      s.vert = Math.max(-1, Math.min(1, dy / 45));
      justTriggered = true;
    }
  }
  const rem = Math.max(0, s.until - t);
  if (rem > 0) {
    const dur = Math.max(0.1, s.until - s.start);
    const age = Math.max(0, t - s.start);
    const env = smooth(age / 0.08) * smooth(rem / (dur * 0.45));
    const sway = Math.cos(age * (s.lost ? 13.5 : 9.8)) * Math.exp(-age * 2.6);
    const w = s.amp * env;
    s.weight = w;
    s.leanZ = s.dir * 0.14 * w * sway;
    s.leanX = (0.065 * s.amp + 0.08 * s.vert) * env;
    s.armOut = 0.24 * w;
    s.headYaw = -s.dir * 0.12 * w * sway;
    s.headPitch = 0.14 * w;
    s.lookY = -0.42 * w;
    s.surprised = (s.lost || s.amp >= 0.6) ? 0.26 * w : 0;
  } else {
    s.weight = s.leanZ = s.leanX = s.armOut = s.headYaw = s.headPitch = s.lookY = s.surprised = 0;
  }
  s.justTriggered = justTriggered;
  return s;
}

// ── subtle micro-expression & safe-blink controller ──────────────────────────

const MICRO_BLINK_LEN = 0.20;

/** Persistent zero-allocation state for randomized natural/double blinks, subtle 0.10–0.18 living base mood,
 *  and brief brow/eye micro-reactions on turns, jumps, and speech. */
export function createMicroExpressions(seed = 0.37) {
  return {
    seed: (+seed > 0 && +seed < 1) ? +seed : 0.37,
    stepCount: 1,
    blinkAt: 2.6,
    lastBlink: -9,
    strength: 0.96,
    wasDouble: false,
    prevState: 'idle',
    onsetUntil: -9,
    turnPulse: 0,
    turnDir: 1,
    landPulse: 0,
    prevAir: 0,
    prevTalk: 0,
    talkFlux: 0,
    baseMood: 0.14,
    blinkPair: [0, 0],
    parts: {
      smile: 0, relaxed: 0, browUp: 0, browDown: 0, browTilt: 0,
      eyeWide: 0, eyeSquint: 0, cheek: 0, mouthPress: 0, jaw: 0,
    },
  };
}

/** Triggers an immediate or short-delayed reflex blink (gaze jump, click, startle, landing) while respecting
 *  a minimum refractory gap so blinks never machine-gun or chain into triple-blinks. */
export function triggerMicroBlink(state, t, strength = 0.82, delay = 0, minGap = 0.36) {
  if (!state) return false;
  const now = +t || 0;
  if (now - state.lastBlink < minGap || state.blinkAt <= now + 0.06) return false;
  state.blinkAt = now + Math.max(0, +delay || 0);
  state.strength = Math.max(0.45, Math.min(1, +strength || 0.82));
  state.wasDouble = true;
  return true;
}

function nextMicroRand(state, override) {
  if (override != null && Number.isFinite(+override)) return Math.max(0, Math.min(0.999999, +override));
  const n = state.stepCount++;
  const v = Math.sin(n * 127.1 + state.seed * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Advances the micro-expression controller one frame (pure, zero allocations):
 *  1. Randomized natural blinks (2.35–5.55 s) with ~15% genuine two-beat double-blinks (never triple-blinking).
 *  2. Subtle 0.10–0.18 calm base mood (`baseMood`) that yields cleanly to strong conflicting emotions.
 *  3. Brief brow/eye micro-reactions during walking/head/state turns, 3-phase jumps (prep -> air -> land), and speech. */
export function microExpressionStep(state, ctx = {}, dt = 1 / 60, rand = null) {
  const d = Math.max(0, Math.min(0.1, +dt || 0));
  const t = +ctx.t || 0;
  const slow = Math.max(0.6, +ctx.blinkSlow || 1);
  if (ctx.holdOpenUntil != null && ctx.holdOpenUntil > state.blinkAt) {
    state.blinkAt = ctx.holdOpenUntil;
    state.strength = 0.95;
    state.wasDouble = false;
  }
  if (t >= state.blinkAt + MICRO_BLINK_LEN * slow) {
    state.lastBlink = state.blinkAt;
    const u1 = nextMicroRand(state, rand);
    const u2 = nextMicroRand(state, null);
    const u3 = nextMicroRand(state, null);
    if (!state.wasDouble && u1 > 0.85) {
      state.blinkAt = t + (0.11 + 0.035 * u2) * slow;
      state.strength = 0.78 + 0.10 * u3;
      state.wasDouble = true;
    } else {
      const span = 2.35 + (0.62 * u2 + 0.38 * u2 * u2) * 3.20;
      state.blinkAt = t + span * (1 + 0.25 * (slow - 1));
      state.strength = 0.91 + 0.09 * u3;
      state.wasDouble = false;
    }
  }
  blinkWeights(t, state.blinkAt, slow, state.strength, state.blinkPair);

  const p = state.parts;
  for (let i = 0; i < FACE_PARTS.length; i++) p[FACE_PARTS[i]] = 0;

  // 1. Subtle 0.10–0.18 living base mood when awake, yielding smoothly to strong conflicting emotions
  const tired = Math.max(0, Math.min(1, +ctx.tired || 0));
  if (ctx.asleep) {
    state.baseMood = 0;
  } else {
    const wave = 0.5 + 0.5 * (0.62 * Math.sin(t * 0.37 + 0.8) + 0.38 * Math.cos(t * 0.21 + 2.1));
    const rawBase = 0.105 + 0.070 * wave;                   // 0.105 … 0.175
    const conflict = Math.min(1, Math.max(+ctx.angry || 0, +ctx.sad || 0, +ctx.surprised || 0, +ctx.shock || 0, +ctx.effort || 0) * 1.25);
    state.baseMood = rawBase * (1 - 0.85 * conflict);
    p.relaxed += state.baseMood;
    p.smile += 0.34 * state.baseMood * (1 - 0.55 * tired);
    p.cheek += 0.24 * state.baseMood * (1 - 0.50 * tired);
    p.browUp += 0.16 * state.baseMood * (1 - 0.65 * tired);
  }

  // 2. Turn micro-reactions: walking turns, brisk head turns, and attentive state handoffs
  const curState = ctx.state || 'idle';
  const stateChanged = curState !== state.prevState;
  let turnWant = 0;
  if (ctx.turnDir) {
    const u = Math.max(0, Math.min(1, +ctx.turnU || 0));
    turnWant = u < 0.75 ? Math.sin(Math.PI * (u / 0.75)) : 0;
    state.turnDir = ctx.turnDir >= 0 ? 1 : -1;
  }
  const yawSpeed = Math.abs(+ctx.headYawV || 0);
  if (yawSpeed > 1.05) {
    const headTurnW = Math.min(0.85, (yawSpeed - 1.05) / 1.8);
    if (headTurnW > turnWant) {
      turnWant = headTurnW;
      state.turnDir = (+ctx.headYawV || 0) >= 0 ? 1 : -1;
    }
  }
  if (stateChanged && (curState === 'listening' || (state.prevState === 'speaking' && curState === 'idle'))) {
    turnWant = Math.max(turnWant, 0.72);
  }
  const kTurn = 1 - Math.exp(-d / (turnWant > state.turnPulse ? 0.06 : 0.22));
  state.turnPulse += (turnWant - state.turnPulse) * kTurn;
  if (state.turnPulse > 0.005 && !ctx.asleep) {
    p.browUp += 0.16 * state.turnPulse;
    p.browTilt += 0.10 * state.turnDir * state.turnPulse;
    p.eyeWide += 0.10 * state.turnPulse;
  }

  // 3. Jump micro-reactions: prep crouch gather -> bright airborne lift -> landing squint settle
  const prep = Math.max(0, Math.min(1, +ctx.jumpPrep || 0));
  const air = Math.max(0, Math.min(1, +ctx.jumpAir || 0));
  const landCrouch = Math.max(0, Math.min(1, +ctx.jumpLand || 0));
  if (state.prevAir > 0.15 && air <= 0.02) {
    state.landPulse = 1;
    if ((+ctx.jumpDy || 0) < -0.14) triggerMicroBlink(state, t, 0.68, 0.01, 0.28);
  }
  state.prevAir = air;
  state.landPulse = Math.max(0, state.landPulse - d / 0.26);
  if (!ctx.asleep) {
    if (prep > 0.01) {
      p.browDown += 0.14 * prep;
      p.eyeSquint += 0.12 * prep;
      p.mouthPress += 0.09 * prep;
    }
    if (air > 0.01) {
      p.browUp += 0.26 * air;
      p.eyeWide += 0.28 * air;
      p.smile += 0.12 * air;
    }
    const landW = Math.max(landCrouch, state.landPulse);
    if (landW > 0.01) {
      p.eyeSquint += 0.22 * landW;
      p.relaxed += 0.14 * state.landPulse;
    }
  }

  // 4. Speech micro-reactions: onset brow/eye intake + live voice-envelope syllable cadence
  if (curState === 'speaking' && state.prevState !== 'speaking') {
    state.onsetUntil = t + 0.34;
    if (state.prevState === 'thinking') triggerMicroBlink(state, t, 0.72, 0.03, 0.30);
  }
  const onsetRem = Math.max(0, state.onsetUntil - t);
  const onset = onsetRem > 0 ? Math.sin(Math.PI * (1 - onsetRem / 0.34)) : 0;
  const talk = Math.max(0, Math.min(1, +ctx.talk || 0));
  const fluxWant = curState === 'speaking'
    ? Math.min(1, Math.abs(talk - state.prevTalk) / Math.max(d, 1 / 120) * 0.20 + 0.36 * talk)
    : 0;
  state.prevTalk = talk;
  state.talkFlux += (fluxWant - state.talkFlux) * (1 - Math.exp(-d / (fluxWant > state.talkFlux ? 0.07 : 0.20)));
  if (curState === 'speaking' && !ctx.asleep) {
    const cadence = Math.max(onset, 0.65 * state.talkFlux, Math.max(0, Math.min(1, +ctx.speechBeat || 0)) * 0.55);
    p.browUp += 0.15 * onset + 0.11 * state.talkFlux;
    p.browTilt += (Math.sin(t * 1.9 + 0.6) >= 0 ? 1 : -1) * 0.07 * cadence;
    p.eyeWide += 0.08 * onset + 0.04 * state.talkFlux;
    p.cheek += 0.06 * state.talkFlux;
    p.eyeSquint += 0.04 * state.talkFlux;
  }

  state.prevState = curState;
  return state;
}

const microHash = n => { const v = Math.sin(n * 91.345 + 47.853) * 43758.5453; return v - Math.floor(v); };

/** Gentle proximity micro-awareness when the mouse pointer calmly enters near Aria after being away (`> 1.8 s`):
 *  produces a warm 0.80 s curious head tilt, tiny chest/head lift, and soft brow/smile perk (7 s cooldown).
 *  Passing `xUnits === undefined` advances envelope decay inside the render loop without clearing pointer history. */
export function hoverNoticeStep(prev, xUnits, yUnits, t, _dt = 1 / 60, headX = 0, headY = 0.82) {
  const s = prev || {   // updated in place: it runs every frame
    away: true, awaySince: -10, start: -99, until: -99, cooldownUntil: -99, dir: 1,
    weight: 0, headPitch: 0, headTilt: 0, chestPitch: 0, browUp: 0, eyeWide: 0, smile: 0, justTriggered: false,
  };
  let justTriggered = false;
  if (xUnits === undefined && yUnits === undefined) {
    // Render-tick decay only; preserve s.away / s.awaySince
  } else if (Number.isFinite(xUnits) && Number.isFinite(yUnits)) {
    const d = Math.hypot(xUnits - headX, (yUnits - (headY - 0.12)) * 0.65);
    if (d > 0.42) {
      if (!s.away) { s.away = true; s.awaySince = t; }
    } else if (d <= 0.25) {
      if (s.away && (t - s.awaySince >= 1.8) && t >= s.cooldownUntil) {
        s.start = t;
        s.until = t + 0.80;
        s.cooldownUntil = t + 7.0;
        s.dir = xUnits >= headX ? 1 : -1;
        justTriggered = true;
      }
      s.away = false;
    }
  } else if (!s.away) {
    s.away = true;
    s.awaySince = t;
  }
  const rem = Math.max(0, s.until - t);
  if (rem > 0) {
    const age = Math.max(0, t - s.start);
    const w = smooth(age / 0.16) * smooth(rem / 0.48);
    s.weight = w;
    s.chestPitch = -0.016 * w;
    s.headPitch = -0.022 * w;
    s.headTilt = -s.dir * 0.050 * w;
    s.browUp = 0.14 * w;
    s.eyeWide = 0.08 * w;
    s.smile = 0.12 * w;
  } else {
    s.weight = s.chestPitch = s.headPitch = s.headTilt = s.browUp = s.eyeWide = s.smile = 0;
  }
  s.justTriggered = justTriggered;
  return s;
}

/** Subtle deeper breath & staggered clavicle release every ~21 s during quiet idle company (`idleFor >= 10 s`).
 *  Writes additive upper-body angles only (zero arm/hand offsets so floor-sit and perched IK stay 100% locked). */
export function quietMicroBreath(t, idleFor = 0, { asleep = false, busy = false, tired = 0 } = {}, out = null) {
  const dst = out || {
    bones: { spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], leftShoulder: [0, 0, 0], rightShoulder: [0, 0, 0] },
    relaxed: 0, mouthPress: 0, weight: 0,
  };
  for (const k in dst.bones) { const b = dst.bones[k]; b[0] = b[1] = b[2] = 0; }
  dst.relaxed = 0; dst.mouthPress = 0; dst.weight = 0;
  if (asleep || busy || idleFor < 10) return dst;
  const period = 21.0, slot = Math.floor(t / period), local = t - slot * period;
  const onset = 3.5 + 11.0 * microHash(slot * 4.3 + 2.7);
  const age = local - onset;
  if (age <= 0 || age >= 3.1) return dst;
  const gate = smooth((idleFor - 10) / 4.0) * (1 + 0.25 * Math.max(0, Math.min(1, +tired || 0)));
  const inhAt = late => {
    const a = age - late;
    return a > 0 && a < 1.15 ? Math.sin(Math.PI * smooth(a / 1.15)) : 0;
  };
  const exhAt = late => {
    const a = age - late;
    return a > 0.95 && a < 3.1 ? smooth((a - 0.95) / 0.65) * (1 - smooth((a - 1.85) / 1.25)) : 0;
  };
  const inh = inhAt(0), exh = exhAt(0);
  const inhL = inhAt(0.07), exhL = exhAt(0.07);
  const inhR = inhAt(0.14), exhR = exhAt(0.14);
  const inhH = inhAt(0.15), exhH = exhAt(0.15);
  const side = microHash(slot * 6.1 + 0.9) < 0.5 ? -1 : 1;
  dst.bones.spine[0] = (-0.010 * inh + 0.009 * exh) * gate;
  dst.bones.chest[0] = (-0.024 * inh + 0.018 * exh) * gate;
  dst.bones.leftShoulder[2] = (0.022 * inhL - 0.024 * exhL) * gate;
  dst.bones.rightShoulder[2] = (-0.020 * inhR + 0.022 * exhR) * gate;
  dst.bones.neck[0] = (-0.008 * inhH + 0.010 * exhH) * gate;
  dst.bones.head[0] = (-0.014 * inhH + 0.018 * exhH) * gate;
  dst.bones.head[2] = 0.016 * side * exhH * gate;
  dst.relaxed = 0.14 * exh * gate;
  dst.mouthPress = 0.06 * inh * gate;
  dst.weight = Math.max(inh, exh) * gate;
  return dst;
}

/** Live attentive micro-tracking while you are actively speaking (`listenState.talking === true`), before the
 *  post-utterance pause nod (`listenNod`) fires. Zero when silent or not listening. */
export function listenContour(listenState, level = 0, t = 0, out = null) {
  const dst = out || { headPitch: 0, headTilt: 0, browUp: 0, eyeWide: 0, weight: 0 };
  if (!listenState?.talking) {
    dst.headPitch = dst.headTilt = dst.browUp = dst.eyeWide = dst.weight = 0;
    return dst;
  }
  const lvl = Math.min(1, Math.max(0, ((+level || 0) - LISTEN.off) / 0.08));
  const boutW = smooth(Math.min(1, (listenState.bout || 0) / 0.45));
  const w = lvl * boutW;
  const side = (listenState.count % 2) ? -1 : 1;
  dst.weight = w;
  dst.headPitch = 0.024 * w * (0.70 + 0.30 * Math.sin(t * 3.4));
  dst.headTilt = 0.022 * side * boutW;
  dst.browUp = 0.10 * w;
  dst.eyeWide = 0.05 * w;
  return dst;
}
