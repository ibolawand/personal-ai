// Her hair and clothes, as springs. The VRM carries a few stiff chains (hair 0.70-0.85, gravity off on almost all of
// them), so left alone her hair holds the shape it was modelled in. These are the overrides applied once at load
// (vrmrig.mjs): softness, real gravity, drag, how much the air moves each group, and a small deterministic difference
// per chain so the strands do not sway in lockstep. Names and measured chain geometry choose the group; no indexes.
export const SPRING_TABLE = {
  //                stiffness  gravity  drag   air
  bangs:  { stiffness: 0.58, gravity: 0.28, drag: 0.48, sway: 0.20 },   // crisp & well-damped: frames her eyes cleanly
  side:   { stiffness: 0.44, gravity: 0.38, drag: 0.36, sway: 0.55 },   // short side locks, firmer root & lively tip
  tail:   { stiffness: 0.36, gravity: 0.52, drag: 0.32, sway: 0.96 },   // long free hair: whip-like tip lag and settle
  braid:  { stiffness: 0.38, gravity: 0.44, drag: 0.33, sway: 0.75 },   // the heavy low braids
  back:   { stiffness: 0.39, gravity: 0.45, drag: 0.33, sway: 0.62 },   // the back hair between the braids
  top:    { stiffness: 0.64, gravity: 0.15, drag: 0.44, sway: 0.15 },   // the short tufts above her head (ear fur)
  // one linked 8-joint braid: a heavy, floppy rope. Low stiffness so it doesn't hold its modelled shape (stiff, it
  // stuck up into the air when she bent forward), strong gravity so it always falls down, high drag so it settles.
  braidRope: { stiffness: 0.18, gravity: 1.1, drag: 0.55, sway: 0.06 },
  foxTail: { stiffness: 0.32, gravity: 0.38, drag: 0.30, sway: 1.20 },   // the one big fox tail: slow, soft, heavy
  hood:   { stiffness: 0.64, gravity: 0.15, drag: 0.52, sway: 0.12 },   // heavy, mostly still, a small lag
  hoodString: { stiffness: 0.20, gravity: 0.85, drag: 0.34, sway: 0.50 },   // light cords: real gravity, swing and settle
  bust:   { stiffness: 0.38, gravity: 0.12, drag: 0.60, sway: 0.05 },   // subtle, never exaggerated
  skirt:  { stiffness: 0.40, gravity: 0.32, drag: 0.26, sway: 0.55 },   // softer than the file's 0.5, and it hangs
  coat:   { stiffness: 0.46, gravity: 0.28, drag: 0.24, sway: 0.42 },   // the long jacket hem
};
export const SPRING_VARIATION = 0.10;          // ±10% per chain, always the same chain the same amount
export const SPRING_COLLIDER_GROW = 1.12;      // softer hair swings further: a little more room around the face/body
export const HAIR_TIP_GRAVITY = 0.20;          // gravity grows down a chain (a heavier tip swings and settles)
export const HAIR_TIP_SOFTNESS = 0.30;         // stiffness falls this much from root to tip
export const BRAID_TIP_SOFTNESS = 0.40;        // the 8-joint rope is much softer at the tip than at the nape
export const MAX_SPRING_STEP = 1 / 60;         // never integrate a spring bone over a long frame step (prevents explosions)
export const MAX_SPRING_DT = 1 / 20;           // cap total simulated time per frame after a pause or hitch

const WORLD_SPACE_GROUPS = new Set(['side', 'tail', 'braid', 'back', 'foxTail', 'hoodString', 'skirt', 'coat']);
export const MAX_VERLET_SPEED = 2.0;           // m/s aerodynamic velocity cap per substep (prevents free-fall/landing whips > 5 cm)

/** Whether this spring group should simulate in world space (detached from the VRM root center) so walking, jumping
 *  and 180-degree turns impart real inertia, lag and follow-through. Bangs, top tufts, hood, bust and the linked
 *  braidRope stay root-local so bangs never cover her eyes and braid segments never separate. */
export function worldSpaceGroup(group) {
  return WORLD_SPACE_GROUPS.has(group);
}

/** Clamp a Verlet step displacement [dx, dy, dz] to aerodynamic terminal speed for `step` seconds, returning a scale
 *  factor in (0, 1] (1 when already within the limit). Keeps normal motion untouched while preventing whips > 5 cm. */
export function verletVelocityScale(dx, dy, dz, step, maxSpeed = MAX_VERLET_SPEED) {
  const len = Math.hypot(dx || 0, dy || 0, dz || 0);
  const limit = Math.max(1e-4, (+maxSpeed || MAX_VERLET_SPEED) * Math.max(1 / 240, +step || MAX_SPRING_STEP));
  return len > limit ? limit / len : 1;
}

/** Split a frame's `dt` into small sub-steps (each <= `maxStep`) so frame hitches never explode the Verlet springs. */
export function springSubsteps(dt, maxStep = MAX_SPRING_STEP) {
  const total = Math.max(0, Math.min(MAX_SPRING_DT, +dt || 0));
  if (total <= 1e-7) return { steps: 0, step: 0 };
  const cap = Math.max(1 / 240, +maxStep || MAX_SPRING_STEP);
  const steps = Math.max(1, Math.ceil(total / cap - 1e-6));
  return { steps, step: total / steps };
}

/** Frame-rate-independent Verlet parameters for three-vrm's per-step dragForce: calibrated at 60 Hz, scaled smoothly
 *  so 144 Hz monitors match 60 Hz feel instead of over-damping by 2.4x. At step = 1/60 returns exact identity. */
export function springRateScale(drag60, step) {
  const d = Math.max(0.01, Math.min(0.98, +drag60 || 0.3));
  const ratio = Math.max(0.05, Math.min(2, (+step || MAX_SPRING_STEP) * 60));
  const drag = 1 - Math.pow(1 - d, ratio);
  return { drag, forceScale: drag / d };
}

/** True when the character root jumped far enough in a single frame to count as a teleport rather than real motion. */
export function isTeleport(dx, dy, dz, dyaw = 0) {
  return Math.hypot(dx || 0, dy || 0, dz || 0) > 0.14 || Math.abs(dyaw || 0) > 0.75;
}

/** Which profile a hair chain gets, from where it hangs and how long it is (world units, after the model scale). */
export function hairGroup({ front = false, length = 0 }) {
  if (front && length < 0.13) return 'bangs';
  if (length > 0.10) return 'tail';
  return 'side';
}

/** The richer groups of a many-chain model (the new 41-chain hair): bangs in front, braids low at the back, back
 *  hair, the short top/ear tufts, and side locks, all by where the chain starts and how long it is. */
export function hairGroupRich({ name = '', joints = 0, front = false, back = false, height = 0, length = 0 } = {}) {
  if (/braid/i.test(name) || joints >= 7) return 'braidRope';   // the linked 8-joint rope (name, else geometry)
  if (height > 0.06) return 'top';
  if (front && length < 0.13) return 'bangs';
  if (height < -0.05) return back ? 'back' : 'side';
  if (back) return 'back';
  if (length > 0.10) return 'tail';
  return 'side';
}

/** The named accessories on a VRoid outfit, before the hair geometry groups. */
export function springGroup(name = '') {
  const n = String(name);
  if (/foxtail/i.test(n)) return 'foxTail';
  if (/hoodstring/i.test(n)) return 'hoodString';
  if (/hood/i.test(n)) return 'hood';
  if (/bust/i.test(n)) return 'bust';
  if (/coat/i.test(n)) return 'coat';
  if (/skirt/i.test(n)) return 'skirt';
  return null;                                        // hair and anything else goes by its geometry
}

/** A stable number in 0…1 from a name, for variation and phases (the same chain always gets the same value). */
export function chainHash(name) {
  let h = 2166136261;
  for (let i = 0; i < String(name).length; i++) h = Math.imul(h ^ String(name).charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

/** The multiplier for one chain: 1 ± SPRING_VARIATION, deterministic per chain name. */
export function chainVariation(name) {
  return 1 + (chainHash(name) * 2 - 1) * SPRING_VARIATION;
}

const FLOWING_HAIR = new Set(['side', 'tail', 'back', 'braid']);

/** The stiffness at position `down` (0 at the root, 1 at the tip) along a chain. Flowing hair uses an exponential
 *  root-to-tip falloff (firmer crown root holding silhouette volume, supple whip-like tip), bangs stay crisp down to
 *  their ends so her eyes stay clear, and the braid rope softens strongly toward its tassel. */
export function hairJointStiffness(group, down, name = '') {
  const p = springProfile(group, name);
  const t = Math.max(0, Math.min(1, down));
  if (group === 'braidRope') {
    return p.stiffness * (1 - BRAID_TIP_SOFTNESS * (1 - Math.pow(1 - t, 1.35)));
  }
  if (group === 'bangs' || group === 'top') {
    return p.stiffness * (1 - 0.20 * t * t);
  }
  if (FLOWING_HAIR.has(group)) {
    return p.stiffness * (0.52 + 0.60 * Math.pow(1 - t, 1.6));
  }
  return p.stiffness * (1 - HAIR_TIP_SOFTNESS * t);
}

/** Drag at position `down` (0 at root, 1 at tip): bangs/hood/bust stay steadily damped while flowing hair & cords
 *  taper drag toward the tip (`1.05x -> 0.78x`) so strand ends trail into S-waves and settle softly. */
export function hairJointDrag(group, down, name = '') {
  const p = springProfile(group, name);
  const t = Math.max(0, Math.min(1, down));
  if (FLOWING_HAIR.has(group) || group === 'hoodString') {
    return p.drag * (0.78 + 0.27 * Math.pow(1 - t, 1.25));
  }
  return p.drag;
}

/** The profile for a group with this chain's variation folded in. */
export function springProfile(group, name) {
  const p = SPRING_TABLE[group] || SPRING_TABLE.side;
  const v = chainVariation(name);
  return {
    stiffness: p.stiffness * v,
    gravity: p.gravity * v,
    drag: p.drag,
    sway: p.sway * v,
  };
}
