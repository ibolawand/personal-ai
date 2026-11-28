// The dress skirts are spring simulations. Standing, that is right; sitting on the floor with her legs out, the
// thigh/hip colliders throw the front panels up and the floor throws the back up. As she sits (the sitting weight w)
// every skirt/coat joint blends from the spring pose toward this computed drape, and back on standing. All points are
// in her own frame: x her left, y up, z forward, with the floor at y = 0.
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const len = a => Math.hypot(a[0], a[1], a[2]);

/** 0 while standing, 1 fully seated. */
export function drapeWeight(w) {
  return Math.max(0, Math.min(1, +w || 0));
}

/** The physical value at w = 0, the posed drape at w = 1. */
export function drapeMix(w, physics, posed) {
  const t = drapeWeight(w);
  return physics + (posed - physics) * t;
}

/** A point at t (0…1) along a polyline, by arc length. */
export function samplePath(points, t) {
  const at = Math.max(0, Math.min(1, +t || 0));
  const seg = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = len(sub(points[i], points[i - 1]));
    seg.push(d); total += d;
  }
  if (total < 1e-9) return points[0].slice();
  let left = at * total;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) return lerp(points[i], points[i + 1], seg[i] ? Math.min(1, left / seg[i]) : 0);
    left -= seg[i];
  }
  return points[points.length - 1].slice();
}

/** The drape path for a chain, from where it leaves her body to its hem. `group` is front, side or back; `root` is
 *  the chain's root, `thigh`/`knee` the chosen thigh's upper and lower leg joints, `hips` her pelvis. */
export function drapePath({ group, root, hips, thigh, knee, floor = 0 }) {
  if (group === 'front') {
    // Down the front of the body, then along the TOP of the thigh to the knee, then a little past it.
    const thighTop = add(thigh, [0, 0.060, 0]);
    const kneeTop = add(knee, [0, 0.060, 0]);
    const past = add(kneeTop, [0, -0.030, 0.060]);
    past[1] = Math.max(floor + 0.020, past[1]);
    return [root.slice(), lerp(root, thighTop, 0.55), thighTop, kneeTop, past];
  }
  const side = Math.sign(root[0] - hips[0]) || 1;
  if (group === 'side') {
    // Off the hip, down the side, and a little way out across the floor.
    const hip = [hips[0] + side * 0.10, hips[1] - 0.02, hips[2]];
    const end = [hips[0] + side * 0.24, floor + 0.020, hips[2] + 0.02];
    return [root.slice(), hip, end];
  }
  // Back: off her lower back and spread on the floor behind her, just above it.
  const back = [hips[0] + (root[0] - hips[0]) * 0.8, hips[1] - 0.06, hips[2] - 0.10];
  const end = [hips[0] + (root[0] - hips[0]) * 1.15, floor + 0.020, hips[2] - 0.24];
  return [root.slice(), back, end];
}

/** Which drape a chain gets, from its root in her frame. */
export function drapeGroup({ root, hips, name = '' }) {
  // The bone names say which panel this is even where the root sits inside the waist; geometry is the fallback.
  if (/front/i.test(name)) return 'front';
  if (/back/i.test(name)) return 'back';
  if (/side/i.test(name)) return 'side';
  if (root[2] > hips[2] + 0.015) return 'front';
  if (Math.abs(root[0] - hips[0]) > 0.070) return 'side';
  if (root[2] < hips[2] - 0.015) return 'back';
  return 'side';
}

/** The top of the middle of a thigh: where a seated hand rests. */
export function thighTop({ thigh, knee }) {
  const mid = lerp(thigh, knee, 0.5);
  return [mid[0], mid[1] + 0.065, mid[2]];
}

/** `value` moved toward `target` at `rate` per second (no overshoot): the edge drape settling in as she lands on a
 *  window's edge and lifting off as she hops down, instead of snapping. */
export function easeToward(value, target, dt, rate = 2.5) {
  const step = rate * Math.max(0, +dt || 0);
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}

// How cloth is done in games (Unreal's anim drive + max distance, MagicaCloth's "clamp"): the springs keep simulating,
// and each frame the result is pulled part of the way toward the cloth's posed shape, never left further than a limit
// from it. Sitting, her skirt sways and settles with her, but always ends up lying on her legs.
export const SKIRT_DRIVE = 0.65;                  // how much of the way to the posed shape, fully seated
export const SKIRT_MAX_ANGLE = 0.35;              // radians (~20°): the most physics may turn a joint away from it

/** How far (0…1) to turn a skirt joint from its physical rotation toward its posed one, `angle` (radians) apart,
 *  with the sitting weight `w`: the anim drive, or more if that would leave it past the limit. Standing (w = 0) it is
 *  0: all physics. */
export function skirtDrive(angle, w) {
  const seated = drapeWeight(w);
  if (seated <= 0 || !(angle > 1e-6)) return 0;
  const limit = SKIRT_MAX_ANGLE + (1 - seated) * Math.PI;    // the limit only tightens as she sits down
  return Math.min(1, Math.max(seated * SKIRT_DRIVE, 1 - limit / angle));
}

// Floor plane collider height for tail & skirt: tracks her actual standing floor (`stageY`) plus a small cushion so
// three-vrm's collision-then-length-reprojection never lets a resting tail or hem dip below y = stageY. When perched
// on a window edge, drops smoothly out of the way and rises at a capped speed on hop-down so it never slams or
// teleports the tail or skirt upward.
export const FLOOR_MARGIN = 0.018;
export const FLOOR_PERCH_DROP = 0.95;
export const FLOOR_RISE_RATE = 1.1;            // m/s max upward speed (~1.8 cm/frame at 60 fps)
export const FLOOR_DROP_RATE = 3.5;            // m/s max downward speed when perching

/** World Y for the floor collider this frame, moving smoothly from `currentY` toward the floor at `stageY`. */
export function floorColliderY(currentY, stageY = 0, perchedW = 0, dt = 1 / 60) {
  const base = Number.isFinite(+stageY) ? +stageY : 0;
  const p = drapeWeight(perchedW);
  const s = p * p * (3 - 2 * p);
  const target = base + FLOOR_MARGIN - FLOOR_PERCH_DROP * s;
  if (currentY == null || !Number.isFinite(currentY)) return target;
  const rate = target > currentY ? FLOOR_RISE_RATE : FLOOR_DROP_RATE;
  return easeToward(currentY, target, dt, rate);
}
